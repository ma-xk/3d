import { sample } from './sample.js';
import { Viewer } from './viewer.js';
import { smallHole } from './engine/small.js';
import { PROCESSES } from './engine/printer.js';

const $ = (id) => document.getElementById(id);
const n = (x) => x.toLocaleString('en-US');
const MM = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, um: 0.001 };
const length = (x) => (x >= 100 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toPrecision(2));
const VASE = 'broken vase.stl';
const viewer = new Viewer($('view'));
let worker = null;
let job = 0;
let scan = null; // { name, size, unit, told }
let link = null;
let busy = false;
let again = false;
let example = false; // the vase is on show, but nobody has asked for it yet
let vase = true; // nothing but the vase has been opened
let result = null; // the last finished repair
let picks = []; // holes someone chose for themselves
let drops = []; // loose pieces someone took out, each by a point on it
let scale = 1; // on top of the unit, when someone typed a real length
let sizing = false; // they said the size is wrong
let teaching = false; // they are measuring to set the size
let sent = null; // what the repair now running was asked for, as far as it moves points
let shown = null; // and the one on screen
let floor = null; // which way is up, if we found the floor
let now = null; // the choices on screen, for undo
let past = [];
let future = [];
let thin = false; // the model is painted by thickness
let found = null; // and what that showed
let hot = false; // the model is painted by how far it is from the scan
let warm = null; // and what that showed
let picking = false; // they are selecting part of it
let edits = []; // parts they deleted or smoothed, by their number in `parts`
const parts = []; // the places those cover, kept out of the undo history because they are big
let open_ = false; // the model is cut open to look inside
let kept = 50; // where the divider was before that
let adding = false; // the next file is another scan of the same thing
let sources = []; // the files the scans came from, for saving a project: { id, name, file, beside }
let ids = 0;
let match = null; // lining one up by hand: which scan, and the spots clicked on it and on the rest
let every = false; // list every hole, not just the widest

function start() {
  if (worker) return; // one engine for the whole visit, so this works offline
  worker = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => receive(data);
  worker.onerror = (e) => { e.preventDefault(); worker = null; fail('This page could not start its engine. Try a current version of Chrome, Edge, Firefox or Safari.'); };
}

/** Opens a scan: `files` holds one, or several of the same object to combine. With
 * `keep`, they join the scans already here, whose numbers it lists. */
function open(name, files, now = true, keep = null) {
  start();
  if (name === VASE) document.querySelector('[name=holes][value=all]').checked = true; // show the whole job
  else if (vase) { $('choices').reset(); kit(); remembered(); }
  vase = name === VASE;
  job++;
  clear(name);
  progress('Reading the file', 0.02);
  for (const f of files) sources.push({ id: f.id = String(++ids), name: f.name, file: f.file, beside: f.beside.map(([n, , file]) => [n, file]) });
  worker.postMessage({ job, files: files.map(({ id, name, bytes, file, beside }) => ({ id, name, bytes, file: bytes ? null : file, beside: beside.map(([n, b]) => [n, b]) })), keep }, files.filter((f) => f.bytes).map((f) => f.bytes.buffer));
  if (now) reveal();
}

/** Forgets everything about the scan that was here. */
function clear(name) {
  busy = false;
  again = false;
  scan = result = floor = null;
  picks = [];
  drops = [];
  edits = [];
  parts.length = 0;
  scale = 1;
  sizing = false;
  shown = null;
  only('');
  slit(false);
  unmatch();
  past = [];
  future = [];
  every = false;
  $('down').value = '';
  $('cut').value = 0;
  $('slide').value = 0;
  $('pockets').value = '';
  for (const id of ['floornote', 'stlnote', 'objnote', 'keepnote', 'tint', 'tip']) $(id).hidden = true;
  $('floor').disabled = false;
  for (const d of document.querySelectorAll('#choices details')) d.open = false;
  for (const id of ['ground', 'tools']) $(id).hidden = true;
  viewer.plane = null;
  viewer.setHoles([]);
  steps();
  $('name').textContent = name;
  for (const id of ['trouble', 'result', 'choices', 'report', 'tags', 'line', 'split', 'key']) $(id).hidden = true;
  viewer.set('before', null);
  viewer.set('after', null);
}

/** The tool takes over from the home page. The browser's Back button undoes it. */
function reveal() {
  example = false;
  if (history.state !== 'tool') history.pushState('tool', '');
  show(true);
  if (!$('result').hidden) $('report').hidden = false;
}

function show(tool) {
  document.body.classList.toggle('fresh', !tool);
  $('landing').hidden = tool;
  $('tool').hidden = !tool;
  $('report').hidden = true;
  $('demo').hidden = !tool && !vase;
  viewer.still = !tool;
  (tool ? $('tool') : $('window')).append($('stage')); // one 3D view, wherever it's needed
  if (tool) scrollTo(0, 0);
  place();
}

function progress(text, done) {
  $('busy').hidden = done >= 1;
  $('doing').textContent = text;
  $('bar').value = done;
}

function fail(message) {
  if (match) unmatch();
  busy = false;
  $('busy').hidden = true;
  $('trouble').hidden = false;
  $('trouble').textContent = message;
}

function receive(data) {
  if (data.job !== job) return;
  if (data.error) { if (data.unexpected) console.error(data.unexpected); fail(data.error); } else if (data.opened) { if (match) clear($('name').textContent); opened(data.opened); }
  else if (data.cleaned) cleaned(data.cleaned);
  else if (data.obj) save(new Blob([data.obj], { type: 'model/obj' }), 'color', 'obj');
  else if (data.stl) save(new Blob([data.stl], { type: 'model/stl' }), 'clean', 'stl');
  else if (data.beside) facing(data.beside);
  else if (data.unpinned) { progress('', 1); match.busy = false; pinned(data.unpinned); }
  else if (data.unpacked) { progress('', 1); $('keepnote').textContent = data.unpacked; } else if (data.packed) { progress('', 1); save(new Blob([data.packed], { type: 'application/octet-stream' }), 'project', 'scanmender'); $('keepnote').textContent = 'Saved with your scans and every choice you made. Open that file here to carry on.'; }
  else if (data.walls) painted(data.walls);
  else if (data.heat) heated(data.heat);
  else if (data.edit) edited(data.edit);
  else if (data.floor !== undefined) foundFloor(data.floor);
  else progress(data.progress, data.done);
}

function opened(o) {
  scan = o;
  if (o.project) sources = o.project.sources;
  sources = o.ids.map((id) => sources.find((f) => f.id === id));
  $('unit').value = o.unit;
  $('unit').disabled = false;
  $('choices').hidden = false;
  sizes();
  viewer.home();
  scanned();
  $('colorbox').hidden = !o.images;
  if (o.images) viewer.setPictures(o.images).catch(() => {});
  tint(Boolean(o.images));
  viewer.set('before', o.picture);
  $('key').hidden = false;
  if (!vase) $('span').value = small();
  if (o.project) resume(o.project);
  now = look();
  run();
}

/** Puts back the choices of a saved project, as far as they make sense. */
function resume({ name, choices: c, parts: saved }) {
  $('name').textContent = name;
  $('choices').reset();
  $('unit').value = scan.unit;
  $('span').value = small();
  const three = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
  const list = (x, ok) => (Array.isArray(x) ? x.filter(ok) : []);
  const s = look();
  if (['small', 'all', 'none'].includes(c.rule)) s.rule = c.rule;
  s.floor = three(c.floor) ? c.floor : null;
  $('down').querySelector('[value=floor]').hidden = !s.floor;
  for (const id of RULES) {
    if (typeof c[id] !== 'string') continue;
    if ($(id).options ? [...$(id).options].some((o) => o.value === c[id] && !o.hidden) : Number.isFinite(+c[id])) s[id] = c[id];
  }
  for (const id of TICKS) if (typeof c[id] === 'boolean') s[id] = c[id];
  s.picks = list(c.picks, (p) => three(p?.center) && p.span > 0).map(({ center, span, close }) => ({ center, span, close: Boolean(close) }));
  s.drops = list(c.drops, three);
  parts.push(...saved);
  s.edits = saved.map((_, i) => i);
  s.scale = c.scale > 0 && Number.isFinite(c.scale) ? c.scale : 1;
  s.note = typeof c.note === 'string' ? c.note : '';
  put(s);
  if (PROCESSES[s.process]) $('least').value = PROCESSES[s.process].thin;
  suited();
  sizes();
}

/** Saves the scans and every choice as one file on this device. */
async function keep() {
  $('keep').disabled = true;
  $('keepnote').hidden = false;
  $('keepnote').textContent = 'Saving…';
  const mine = job;
  let bad = '';
  try {
    const load = async (name, f) => { bad = name; return new Uint8Array(await f.arrayBuffer()); };
    const files = [];
    for (const [i, s] of sources.entries()) { if (scan.light[i]) { files.push({ id: s.id }); continue; } const beside = []; for (const [n, f] of s.beside) beside.push([n, await load(n, f)]); files.push({ id: s.id, name: s.name, bytes: await load(s.name, s.file), beside }); }
    if (mine === job) worker.postMessage({ job, pack: { name: $('name').textContent, files, choices: look(), parts: edits.map((i) => parts[i]) } }, files.filter((f) => f.bytes).map((f) => f.bytes.buffer));
  } catch { $('keepnote').textContent = `We couldn’t read ${bad} again. If it was moved or changed after you opened it, open it again first.`; }
  $('keep').disabled = false;
}

/** The list of scans this one is made of. */
function scanned() {
  const all = scan.scans;
  const in_ = all.filter((s) => s.used).length;
  const first = all.findIndex((s) => s.used);
  $('scancount').textContent = all.length < 2 ? 'one' : in_ < 2 ? 'not together yet' : `${in_} combined`;
  $('scanhelp').textContent = all.length < 2 ? 'Scanned the same object twice, say standing up and then on its side? Add the other one and we’ll fit them together.' : in_ < 2 ? 'Press Line up, then click the same few spots on both scans.' : 'Before shows each scan in its own color, where we matched it. If one is in the wrong place, press Line up and click a few matching spots.';
  if (all.length > 1) $('scanbox').open = true;
  fill($('scans'), all.length < 2 ? [] : all.map((s, i) => {
    const li = item('li');
    const name = item('span', `${s.name}${!s.used ? ': didn’t fit' : s.hand ? ': lined up by hand' : s.sure ? '' : ': check this one'}`);
    name.className = 'who';
    const dot = item('i');
    dot.style.background = s.used ? `rgb(${s.tint})` : 'none';
    name.prepend(dot);
    li.append(name);
    if (all.length > 1 && i !== first) {
      const by = item('button', 'Line up');
      by.type = 'button';
      by.className = 'link';
      by.setAttribute('aria-label', `Line up ${s.name} by hand`);
      by.onclick = () => lineUp(i);
      li.append(by);
    }
    if (all.length > 2 || !s.used) {
      const out = item('button', 'Leave out');
      out.type = 'button';
      out.className = 'link';
      out.setAttribute('aria-label', `Leave out ${s.name}`);
      out.onclick = () => open($('name').textContent, [], true, all.map((_, k) => k).filter((k) => k !== i));
      li.append(out);
    }
    return li;
  }));
  const odd = all.filter((s) => s.used && !s.sure);
  $('scandoubt').hidden = !odd.length && !scan.trouble;
  if (scan.trouble) $('scanbox').open = true;
  $('scandoubt').textContent = scan.trouble ? `${scan.trouble} For now this is ${in_ > 1 ? 'what you had before' : `only ${all[first].name}`}.` : 'We’re not certain where the marked scan goes. It may fit in more than one way, as round or even shapes do, or not match closely. Look at Before to see whether it’s right, and line it up by hand if it isn’t.';
}

/** Millimeters for each of the file's own units, as chosen now. */
const per = () => MM[$('unit').value] * scale;

/** A small hole, for something this big. */
const small = () => smallHole(scan.size.map((x) => x * per()));

function sizes(size) {
  const mm = size || scan.size.map((x) => x * per());
  const typed = scale !== 1;
  $('resize').hidden = sizing || typed;
  $('units').hidden = $('teach').hidden = !sizing || typed;
  $('untrue').hidden = !typed;
  $('size').textContent = `${mm.map(length).join(' × ')} mm`;
  const long = Math.max(...mm);
  const odd = long > 1000 ? `That’s ${long >= 10000 ? (long / 1000).toFixed(0) : (long / 1000).toFixed(1)} meters long, far too big for most printers.` : long < 3 ? 'That’s too small to print.' : '';
  $('unitnote').textContent = odd ? `${odd} ${typed ? '' : 'Scanning apps often get this wrong.'}`.trim() : typed ? 'Resized to match the length you typed.' : scan.told ? ($('unit').value === scan.unit ? 'The file says so itself.' : 'You changed this from what the file says.') : 'The file doesn’t say what its units are, so check that this looks right.';
}

// Undo keeps every set of choices. The repair always starts from the scan, so going back is exact.
const RULES = ['unit', 'span', 'target', 'down', 'cut', 'smooth', 'scanner', 'crack', 'thickto', 'wall', 'drains', 'drainwide', 'pockets', 'process', 'roomx', 'roomy', 'roomz'];
const TICKS = ['specks', 'bed', 'fewer', 'round', 'thicken', 'hollow', 'rebuild', 'color', 'spikes', 'inner', 'slim', 'trim', 'ripples'];
// Where to start for each kind of scanner, going by what they usually get wrong.
const SCANNERS = {
  '': { name: 'not set', smooth: '', ripples: false, trim: false, slim: false, crack: 0 },
  photos: { name: 'photos', smooth: 'auto', ripples: false, trim: true, slim: true, crack: 0, why: 'Photos leave lumpy noise, torn edges and very uneven triangles.' },
  stripes: { name: 'structured light', smooth: 'light', ripples: true, trim: true, slim: false, crack: 0, why: 'Projected patterns can leave fine, even waves, and ragged edges where the light didn’t reach.' },
  laser: { name: 'laser', smooth: 'auto', ripples: false, trim: true, slim: false, crack: 0.05, why: 'Passes of a laser leave thin seams, and noise that is worse in some places.' },
  lidar: { name: 'LiDAR', smooth: 'strong', ripples: false, trim: true, slim: true, crack: 1, why: 'LiDAR is noisy and coarse, so it needs the most smoothing.' },
};
const ANY = $('scannernote').textContent;
/** Says what the kind of scanner stands for. */
function kit() {
  const s = SCANNERS[$('scanner').value];
  $('scannedwith').textContent = s.name;
  $('scannernote').textContent = s.why ? `${s.why} So we set smoothing to ${s.smooth === 'auto' ? 'as much as each spot needs' : s.smooth}${s.ripples ? ', look for ripples' : ''}${s.crack ? `, join cracks up to ${s.crack} mm` : ''}${s.slim ? ', tidy thin triangles' : ''} and trim ragged edges. That’s only a place to start. You can change any of it below.` : ANY;
}
function look() {
  return { rule: document.querySelector('[name=holes]:checked').value, picks, drops, edits, floor, scale, note: $('floornote').hidden ? '' : $('floornote').textContent, ...Object.fromEntries([...RULES.map((id) => [id, $(id).value]), ...TICKS.map((id) => [id, $(id).checked])]) };
}

function put(s) {
  document.querySelector(`[name=holes][value=${s.rule}]`).checked = true;
  $('down').querySelector('[value=floor]').hidden = !s.floor;
  for (const id of RULES) $(id).value = s[id];
  for (const id of TICKS) $(id).checked = s[id];
  ({ picks, drops, edits, floor, scale } = s);
  kit();
  suited();
  $('floornote').hidden = !s.note;
  $('floornote').textContent = s.note;
  slide();
}

/** Something was chosen: remember how things were, and repair again. */
function changed() {
  const next = look();
  if (JSON.stringify(next) === JSON.stringify(now)) return;
  past.push(now);
  future = [];
  now = next;
  steps();
  run();
}

function go(from, to) {
  if (!from.length || !scan) return;
  to.push(now);
  now = from.pop();
  put(now);
  steps();
  run();
}

function steps() {
  $('history').hidden = !past.length && !future.length;
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
}

const up = () => ($('down').value === 'floor' ? floor : $('down').value ? $('down').value.split(',').map(Number) : null);
const tall = () => (result ? result.before.size[2] : 0);
function slide() { $('slide').value = tall() ? Math.round((1000 * $('cut').value) / tall()) : 0; }

function foundFloor(f) {
  $('floor').disabled = false;
  $('floornote').hidden = false;
  if (!f) { $('floornote').textContent = 'We couldn’t find a floor reaching out around the object. Set the cut yourself below.'; now = look(); return; }
  floor = f.up;
  picks = [];
  drops = [];
  $('floornote').textContent = 'Found it. If some of it is still there, raise the cut a little.';
  $('down').querySelector('[value=floor]').hidden = false;
  $('down').value = 'floor';
  $('cut').value = +f.cut.toPrecision(3);
  changed();
}

function toggle(i) {
  const h = result.holes[i];
  if (!h) return;
  const pick = { center: h.center, span: h.span, close: h.open };
  picks = [...picks.filter((p) => p !== h.pick), pick];
  h.pick = pick;
  h.open = !h.open; // show it at once; the repair catches up
  h.wait = true;
  list();
  changed();
}

function run() {
  if (!scan) return;
  if (busy) { again = true; return; }
  busy = true;
  const holes = document.querySelector('[name=holes]:checked').value;
  $('trouble').hidden = true;
  $('result').classList.add('old');
  sent = { per: per(), up: up(), bed: $('bed').checked, cut: +$('cut').value / per() };
  worker.postMessage({ job, options: {
    unit: $('unit').value,
    scale,
    holes: holes === 'all' ? Infinity : holes === 'none' ? 0 : Math.max(0, +$('span').value || 0),
    specks: $('specks').checked ? 0.01 : 0,
    bed: $('bed').checked,
    up: up(),
    cut: Math.max(0, +$('cut').value || 0),
    picks,
    drops,
    edits: edits.map((i) => parts[i]),
    round: $('round').checked,
    smooth: $('smooth').value,
    ripples: $('ripples').checked,
    trim: $('trim').checked,
    weld: Math.max(0.001, +$('crack').value || 0),
    spikes: $('spikes').checked,
    inner: $('inner').checked,
    thin: $('slim').checked,
    rebuild: $('rebuild').checked,
    color: $('color').checked,
    thicken: $('thicken').checked ? Math.max(0.1, +$('thickto').value || 0) : 0,
    hollow: $('hollow').checked ? Math.max(0.3, +$('wall').value || 0) : 0,
    pockets: $('pockets').value,
    process: $('process').value,
    plate: plate(),
    drains: +$('drains').value,
    drainWide: Math.max(1, +$('drainwide').value || 0),
    target: $('fewer').checked ? Math.max(100, Math.round(+$('target').value) || 0) : 0,
  } });
}

function cleaned(r) {
  busy = false;
  if (again) { again = false; run(); return; }
  result = r;
  legend();
  $('busy').hidden = true;
  $('result').hidden = false;
  $('result').classList.remove('old');
  sizes(r.after.size);
  $('verdict').textContent = r.ready ? 'Ready for your slicer' : r.after.closed ? 'Closed, but check it first' : 'Not ready yet';
  $('verdict').className = r.ready ? 'good' : 'bad';
  if (link) URL.revokeObjectURL(link);
  link = URL.createObjectURL(new Blob([r.bytes], { type: 'model/3mf' }));
  $('stlnote').hidden = $('objnote').hidden = true;
  $('obj').hidden = !r.colored;
  $('tint').hidden = !r.colored;
  $('download').href = link;
  $('download').download = `${$('name').textContent.replace(/\.\w+$/, '')} (clean).3mf`;
  $('download').textContent = `${r.ready ? 'Download' : 'Download it anyway'} (${(r.bytes.length / 1e6).toFixed(1)} MB)`;
  const left = [...r.left];
  if (r.invented >= 0.02) left.unshift(`We made up ${(100 * r.invented).toFixed(0)}% of the surface to close the holes. ${r.painted ? (r.colored ? 'It’s the blue part when Color is off.' : 'It’s the blue part.') : ''}`.trim());
  fill($('left'), left.map((t) => item('li', t)));
  $('closeall').hidden = !r.after.holes.length || document.querySelector('[name=holes]:checked').value === 'all';
  const ground = scan.ground && !floor && !(+$('cut').value > 0);
  $('ground').hidden = !ground;
  const wrap = r.after.closed && !r.checks.at(-1).ok && !$('rebuild').checked; // closed, but it cuts through itself
  $('renew').hidden = !wrap;
  spaces(r);
  $('closeall').className = ground ? 'plain' : 'main'; // whatever helps most stands out, and the download steps back
  $('download').className = $('closeall').hidden && !ground && !wrap && $('trapped').hidden ? 'main' : 'plain';

  $('shrink').hidden = !r.room || Boolean(r.room.how) || r.room.by < 0.1;
  $('shrink').textContent = r.room ? `Shrink it to ${+(100 * r.room.by).toFixed(1)}% so it fits` : '';
  viewer.set('before', r.pictures[0]);
  viewer.set('after', r.pictures[1]);
  const still = shown && String(shown.up) === String(sent.up) && shown.bed === sent.bed && Math.abs(shown.cut - sent.cut) <= 0.002 * sent.cut;
  viewer.ruler = still ? viewer.ruler.map((p) => p.map((x) => (x * sent.per) / shown.per)) : []; // it stays on the same two points
  shown = sent;
  stretch();
  viewer.plane = null;
  slide();
  holes();
  loose();
  $('tools').hidden = false;
  $('smoothness').textContent = [{ auto: 'automatic' }[$('smooth').value] || $('smooth').value, $('ripples').checked && 'ripples'].filter(Boolean).join(', ') || 'off';
  const even = r.steps.filter((s) => s.title === 'Smoothing' || s.title === 'Ripples');
  $('smoothed').hidden = !even.length;
  $('smoothed').textContent = even.map((s) => s.text).join(' ');
  const walls = r.steps.filter((s) => s.title === 'Thin walls' || s.title === 'Hollow');
  $('walled').textContent = [$('thicken').checked && 'thickened', $('hollow').checked && (walls.some((s) => s.title === 'Hollow' && s.changed) ? 'hollow' : 'solid')].filter(Boolean).join(', ') || 'as they are';
  $('wallnote').hidden = !walls.length;
  $('wallnote').textContent = walls.map((s) => s.text).join(' ');
  if (thin) measureWalls();
  if (hot) measureHeat();
  for (const id of ['tags', 'key']) $(id).hidden = false;
  for (const id of ['line', 'split']) $(id).hidden = picking;
  $('report').hidden = example;
  place();

  fill($('checks'), r.checks.map((c) => { const li = item('li', c.text); const b = item('b', c.ok ? 'Yes' : 'No'); b.className = c.ok ? 'good' : 'bad'; li.append(b); return li; }));
  fill($('steps'), r.steps.flatMap((s) => { const dd = item('dd', s.text); if (s.changed) dd.className = 'did'; return [item('dt', s.title), dd]; }));
  fill($('notes'), r.notes.map((t) => item('li', t)));
  table(r.before, r.after);
}

function table(a, b) {
  const body = item('tbody');
  for (const [name, was, is, state] of rows(a, b)) {
    const tr = item('tr');
    const th = item('th', name);
    th.scope = 'row';
    const now = item('td', is);
    now.className = state;
    tr.append(th, item('td', was), now);
    body.append(tr);
  }
  const head = item('thead');
  const top = item('tr');
  top.append(item('th', ''), item('th', 'Before'), item('th', 'After'));
  head.append(top);
  fill($('table'), [head, body]);
}

function rows(a, b) {
  return [
    ['Triangles', (m) => n(m.triangles)],
    ['Pieces', (m) => n(m.shells - m.cavities)],
    ['Holes', (m) => n(m.holes.length), (m) => m.holes.length],
    ['Tangled edges and points', (m) => n(m.crowdedEdges + m.pinchedVertices), (m) => m.crowdedEdges + m.pinchedVertices],
    ['Broken or repeated triangles', (m) => n(m.slivers + m.repeats), (m) => m.slivers + m.repeats],
    ['Triangles cutting through others', (m) => (m.crossings === null ? 'Unknown' : n(m.crossings)), (m) => m.crossings],
    ['Outside faces out', (m) => (m.facing === 'outward' ? 'Yes' : 'No'), (m) => (m.facing === 'outward' ? 0 : 1)],
    ['Size in mm', (m) => m.size.map(length).join(' × ')],
    ['Volume', (m) => (m.volume === null ? 'Unknown until closed' : `${n(+(m.volume / 1000).toPrecision(3))} cm³`)],
  ].map(([name, show, bad]) => [name, show(a), show(b), !bad ? '' : bad(b) ? 'still' : bad(a) ? 'fixed' : '']);
}

/** Sealed spaces inside, and what can be done about them. */
function spaces(r) {
  const some = r.pockets.length;
  $('trapped').hidden = !some || $('process').value === 'filament' || $('pockets').value !== '';
  $('trappedwhy').textContent = `What should happen to the sealed space${some === 1 ? '' : 's'}?`;
  $('fillin').textContent = some === 1 ? 'Fill it in' : 'Fill them in';
  $('pocketbox').hidden = !r.sealed;
  $('pocketcount').textContent = some === r.sealed ? n(r.sealed) : some ? `${n(some)} left` : $('pockets').value === 'fill' ? 'filled in' : 'drained';
  $('pocketnote').textContent = $('pockets').value === 'fill' ? r.sealed === 1 ? 'It was made solid.' : 'They were made solid.' : 'Drain holes use the number and width under Walls.';
}
/** Cuts the picture open through the middle of the largest one. */
function showSpace() {
  only('');
  slit(true);
  const { way } = viewer.slit;
  const mid = viewer.size.reduce((s, x, k) => s + (viewer.low[k] + x / 2) * way[k], 0);
  const half = viewer.size.reduce((s, x, k) => s + Math.abs(x * way[k]) / 2, 0);
  viewer.slit.deep = Math.min(1, Math.max(0, (1 - (result.pockets[0].at.reduce((s, x, k) => s + x * way[k], 0) - mid) / half) / 2));
  $('deep').value = 1000 * viewer.slit.deep;
  viewer.draw();
  if ($('stage').getBoundingClientRect().top < 0) scrollTo(0, 0);
}

/** What their printer has room for, if they said. */
const plate = () => { const p = ['roomx', 'roomy', 'roomz'].map((id) => +$(id).value); return p.every((x) => x > 0) ? p : null; };
/** Says what is set for their printer. */
function suited() {
  const p = PROCESSES[$('process').value];
  $('printer').textContent = [$('process').value, plate()?.join(' × ')].filter(Boolean).join(', ') || 'not set';
  $('processnote').hidden = !p;
  if (p) $('processnote').textContent = `Common starting points for ${$('process').value}: walls under ${p.thin} mm count as thin, thin ones are made ${p.thickto} mm, and a hollow model gets ${p.wall} mm walls${p.drains ? ` and ${p.drains} drain holes, ${p.drainwide} mm across` : ' and no drain holes'}. Change them under Walls if your printer’s guide says otherwise.`;
}
/** Sets the numbers under Walls to suit a way of printing. */
function suit() {
  const p = PROCESSES[$('process').value];
  if (p) { for (const id of ['thickto', 'wall', 'drains', 'drainwide']) $(id).value = p[id]; $('least').value = p.thin; }
}
/** Their printer is the same next time. It's kept in this browser and nowhere else. */
function remember() { try { localStorage.setItem('printer', JSON.stringify(['process', 'roomx', 'roomy', 'roomz'].map((id) => $(id).value))); } catch { /* private windows may not allow it */ } }
function remembered() {
  try { JSON.parse(localStorage.getItem('printer'))?.forEach((x, i) => { $(['process', 'roomx', 'roomy', 'roomz'][i]).value = x; }); } catch { /* nothing was kept */ }
  suit();
  suited();
}

/** The list of holes, widest first. */
function holes() {
  const r = result;
  const near = (a, b) => Math.hypot(...a.center.map((x, k) => x - b.center[k])) / b.span + Math.abs(1 - a.span / b.span) < 0.25;
  for (const h of r.holes) { h.open = r.after.holes.some((o) => near(o, h)); h.pick = picks.find((p) => near(p, h)); }
  viewer.setHoles(r.holes.slice(0, 500));
  $('tip').hidden = true;
  list();
}

function list() {
  const r = result;
  const show = every ? r.holes.slice(0, 500) : r.holes.slice(0, 5);
  fill($('holes'), show.map((h, i) => {
    const li = item('li');
    li.className = h.open ? 'open' : '';
    const see = item('button', `${length(h.span)} mm, ${h.open ? (h.close && !h.wait ? 'couldn’t be closed' : 'open') : 'closed'}`);
    see.className = 'see';
    see.title = 'Show it';
    see.onclick = () => { viewer.face(i); light(i); };
    const act = item('button', h.open ? 'Close it' : 'Leave open');
    act.className = 'link';
    act.onclick = () => toggle(i);
    act.setAttribute('aria-label', `${act.textContent}: the ${length(h.span)} mm hole`);
    see.type = act.type = 'button';
    li.onmouseenter = () => light(i);
    li.onmouseleave = () => light(-1);
    li.append(see, act);
    return li;
  }));
  $('holehelp').hidden = !r.holes.length;
  const open = r.holes.filter((h) => h.open).length;
  $('holecount').textContent = !r.holes.length ? 'none' : open ? `${n(open)} open` : `${n(r.holes.length)} closed`;
  $('more').hidden = r.holes.length <= 5;
  $('more').textContent = every ? 'Show fewer' : `Show all ${n(r.holes.length)}`;
}

/** The loose pieces, largest first. The largest one is the model itself. */
function loose() {
  const all = result.pieces;
  $('piecebox').hidden = all.length < 2;
  $('piececount').textContent = n(all.length - 1);
  fill($('pieces'), all.slice(1, 60).map((p, i) => {
    const li = item('li');
    const see = item('button', `${length(p.span)} mm long`);
    see.className = 'see';
    const act = item('button', 'Remove');
    act.className = 'link';
    act.setAttribute('aria-label', `Remove the ${length(p.span)} mm piece`);
    see.type = act.type = 'button';
    see.onclick = () => viewer.mark(i + 1);
    act.onclick = () => drop([i + 1]);
    li.onmouseenter = () => viewer.mark(i + 1);
    li.onmouseleave = () => viewer.mark(-1);
    li.append(see, act);
    return li;
  }));
}

function drop(which) {
  drops = [...drops, ...which.map((i) => result.pieces[i].at)];
  viewer.mark(-1);
  changed();
}

/** One tool at a time: closes the others. */
function only(tool) {
  if (tool !== 'measure') tape(false);
  if (tool !== 'walls') paint(false);
  if (tool !== 'heat') heat(false);
  if (tool !== 'select') select(false);
}

/** Shows only the repaired model while a tool works on it, then both again. */
function whole(on) {
  if (on) { kept = $('split').value; $('split').value = 0; } else $('split').value = kept;
  place();
}

/** Paints the repaired model by how far it is from the scan. */
function heat(on) {
  if (on === hot) return;
  if (on) only('heat');
  hot = on;
  warm = null;
  whole(on);
  if (on) measureHeat(); else viewer.setHeat(null);
  $('heat').setAttribute('aria-pressed', on);
  $('heat').textContent = on ? 'Done' : 'Compare';
  $('span2').hidden = $('keyheat').hidden = $('keynone').hidden = true;
  $('tip').hidden = true;
  legend();
  stretch();
}
function measureHeat() {
  warm = null;
  worker.postMessage({ job, heat: true });
  stretch();
}
function heated(w) {
  progress('', 1);
  if (!hot) return;
  warm = w;
  $('span2').hidden = $('keyheat').hidden = false;
  $('keynone').hidden = w.seen > 0.9999;
  const most = Math.max(w.most, 0.002 * Math.max(...result.after.size));
  const ten = 10 ** Math.floor(Math.log10(most));
  $('full').value = +([1, 2, 5, 10].find((x) => x * ten >= most * 0.999) * ten).toPrecision(2);
  glow();
}
/** Brown stands out from the scan, teal is sunk into it, and gray has no scan under it. */
const HEAT = [[1, 102, 94], [90, 180, 172], [246, 241, 232], [216, 160, 80], [140, 70, 5]];
function glow() {
  const full = Math.max(1e-6, +$('full').value || 1);
  const rgb = new Uint8Array(3 * warm.off.length);
  for (let i = 0; i < warm.off.length; i++) {
    const x = warm.off[i];
    if (Number.isNaN(x)) { rgb.fill(150, 3 * i, 3 * i + 3); continue; }
    const s = 2 + 2 * Math.min(1, Math.max(-1, x / full));
    const a = Math.min(3, Math.floor(s));
    for (let k = 0; k < 3; k++) rgb[3 * i + k] = HEAT[a][k] + (s - a) * (HEAT[a + 1][k] - HEAT[a][k]);
  }
  viewer.setHeat({ rgb, off: warm.off });
  $('keylow').textContent = `${length(full)} mm inside`;
  $('keyhigh').textContent = `${length(full)} mm outside`;
  stretch();
}
/** What the comparison says, in words. */
function gap(w) {
  if (!w.seen) return 'There is no scan under any of it';
  if (w.top < 1e-5) return 'Every part that was scanned is exactly where it was';
  const share = w.still > 0.9999 ? 99.9 : 100 * w.still;
  return share >= 50 ? `${share.toFixed(share > 99 ? 1 : 0)}% is exactly where the scan had it. The most it’s off is ${length(w.top)} mm` : `Half of it is within ${length(w.typical)} mm of the scan, and 98% within ${length(w.most)} mm`;
}

/** Selecting part of the model, with a brush or by drawing around it. */
function select(on) {
  if (on === picking) return;
  if (on) only('select');
  picking = on;
  whole(on);
  for (const id of ['line', 'split']) $(id).hidden = on || !result;
  viewer.pen = on ? 'brush' : '';
  pen(viewer.pen);
  if (!on) viewer.choose(null);
  $('select').setAttribute('aria-pressed', on);
  $('select').textContent = on ? 'Done' : 'Select';
  $('picking').hidden = !on;
  $('tip').hidden = true;
  $('view').classList.toggle('selecting', on);
  stretch();
}
function pen(kind) {
  viewer.pen = kind;
  for (const b of document.querySelectorAll('[data-pen]')) b.setAttribute('aria-pressed', b.dataset.pen === kind);
  $('widebox').hidden = kind !== 'brush';
  $('deepbox').hidden = kind !== 'lasso';
  $('less').parentElement.hidden = kind === 'turn';
  $('view').classList.toggle('drawing', kind === 'brush' || kind === 'lasso');
  $('pen').toggleAttribute('hidden', true);
  stretch();
}
let chosen = 0;
viewer.onpick = (count) => {
  chosen = count;
  for (const id of ['evenout', 'takeout', 'remake', 'part', 'unpick']) $(id).disabled = !count;
  if (picking) stretch();
};
viewer.onpen = (at, path) => {
  $('pen').toggleAttribute('hidden', !at);
  if (!at) return;
  const [loop, ring] = $('pen').children;
  const brush = viewer.pen === 'brush';
  ring.setAttribute('r', brush ? viewer.wide / 2 : 3);
  ring.setAttribute('cx', at[0]);
  ring.setAttribute('cy', at[1]);
  loop.setAttribute('d', !brush && path ? `M${path.map((p) => p.map((x) => x.toFixed(1)).join(' ')).join('L')}Z` : '');
};
const act = (kind) => { if (viewer.chosen) worker.postMessage({ job, edit: { kind, chosen: viewer.chosen } }); };
function edited(e) {
  if (!e.spots.length) { $('reading').textContent = 'That part is surface we made, so there’s no scan to delete. You can leave the hole open instead.'; return; }
  parts.push(e);
  edits = [...edits, parts.length - 1];
  viewer.choose(null);
  changed();
}

/** Paints the repaired model by how thick its walls are. */
function paint(on) {
  if (on === thin) return;
  if (on) only('walls');
  thin = on;
  found = null;
  whole(on);
  if (on) measureWalls(); else viewer.setWalls(null);
  $('walls').setAttribute('aria-pressed', on);
  $('walls').textContent = on ? 'Done' : 'Wall thickness';
  $('limit').hidden = !on;
  $('tip').hidden = true;
  legend();
  $('keythin').hidden = $('keynearly').hidden = !on;
  stretch();
}

/** Shows the scan's own colors, or gray with the new surface in blue. */
function tint(on) {
  viewer.color = on;
  $('tint').setAttribute('aria-pressed', on);
  legend();
  viewer.draw();
}
const legend = () => { $('keynew').hidden = thin || hot || (viewer.color && (!result || result.colored)); };

/** Cuts the picture open, facing whoever is looking, to show what's inside. */
function slit(on) {
  if (on === open_) return;
  open_ = on;
  if (on) { tape(false); viewer.slit = { way: viewer.facing(), deep: 0.5 }; $('deep').value = 500; } else viewer.slit = null;
  $('inside').setAttribute('aria-pressed', on);
  $('inside').textContent = on ? 'Close it up' : 'See inside';
  $('depth').hidden = !on;
  for (const id of ['limit', 'span2', 'picking']) $(id).classList.toggle('up', on);
  $('tip').hidden = true;
  viewer.draw();
}

function measureWalls() {
  found = null;
  worker.postMessage({ job, thin: least() });
  stretch();
}
const least = () => Math.max(0.05, +$('least').value || 1);

function painted(w) {
  progress('', 1);
  if (!thin || w.least !== least()) return;
  found = w;
  viewer.setWalls(w);
  $('keythin').textContent = `Under ${+w.least} mm`;
  $('keynearly').textContent = `Up to ${+(2 * w.least).toPrecision(3)} mm`;
  stretch();
}

/** What the thickness picture says, in words. */
function verdict(w) {
  const share = 100 * w.thin;
  return `${share === 0 ? 'Nothing' : `${share < 0.1 ? 'Under 0.1' : share.toFixed(share < 10 ? 1 : 0)}% of the surface`} is thinner than ${+w.least} mm`;
}

/** Lining a scan up by hand: the same few spots, clicked on it and on the others. */
const pair = []; // a view for each half, made the first time they're needed
function lineUp(which) {
  only('');
  slit(false);
  if (!pair.length) {
    for (const [i, id] of ['viewone', 'viewrest'].entries()) {
      const view = new Viewer($(id));
      view.ontap = (_, x, y) => pin(i, view.hit(x, y));
      view.onpaint = pins;
      pair.push(view);
    }
  }
  match = { which, spots: [[], []], order: [], busy: true };
  $('match').hidden = false;
  $('stage').classList.add('matching');
  $('panel').inert = true;
  $('matchone').textContent = scan.scans[which].name;
  const rest = scan.scans.filter((s, i) => s.used && i !== which);
  $('matchrest').textContent = rest.length === 1 ? rest[0].name : 'The other scans';
  pinned();
  $('matchsay').textContent = 'Getting the scans ready…';
  worker.postMessage({ job, beside: which });
  if ($('stage').getBoundingClientRect().top < 0) scrollTo(0, 0);
}
function facing({ which, two }) {
  if (match?.which !== which) return;
  match.busy = false;
  two.forEach((m, i) => { pair[i].set('before', m); pair[i].faceOut(); });
  pinned();
}
function pin(side, hit) {
  if (!match || match.busy || !hit) return;
  const [mine, other] = [match.spots[side], match.spots[1 - side]];
  if (mine.length > other.length) mine.pop(); else match.order.push(side); // clicked again before its partner, so they moved it
  const { v, f } = pair[side].sides.before;
  const [a, b, c] = [0, 1, 2].map((k) => { const i = 3 * f[3 * hit.t + k]; return [v[i], v[i + 1], v[i + 2]]; });
  const [p, q] = [b.map((x, k) => x - a[k]), c.map((x, k) => x - a[k])];
  mine.push({ p: hit.point, n: [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]] });
  pinned();
}
/** Says what to do next. */
function pinned(trouble = '') {
  const [a, b] = match.spots.map((s) => s.length);
  const brief = (x) => (x.length > 26 ? `${x.slice(0, 24)}…` : x); // a longer message would push the pictures about
  const [one, rest] = [brief($('matchone').textContent), $('matchrest').textContent === 'The other scans' ? 'the other scans' : brief($('matchrest').textContent)];
  $('matchsay').className = trouble ? 'bad' : '';
  $('matchsay').textContent = trouble || (a > b ? `Now click the same spot on ${rest}` : b > a ? `Now click the same spot on ${one}` : a < 3 ? (a ? `${a} of 3. Click another spot on either one, away from the first${a > 1 ? ' two' : ''}` : 'Click a spot you can find on both, like a corner or chip. Drag to turn them') : `${a} matching spots. Line it up, or add more to be surer`);
  $('matched').disabled = match.busy || a !== b || a < 3;
  $('unpin').disabled = match.busy || !(a + b);
  $('unmatch').disabled = false;
  pins();
}
/** Puts the numbers where the spots are now. */
function pins() {
  if (!match) return;
  match.spots.forEach((spots, i) => {
    const view = pair[i];
    const box = $(['viewone', 'viewrest'][i]).parentElement.querySelector('.pins');
    if (!spots.length || !view.size) { fill(box, []); return; }
    const { eye } = view.camera(view.canvas.clientWidth / view.canvas.clientHeight);
    fill(box, spots.map(({ p, n: way }, k) => {
      const dot = item('span', k + 1);
      const [x, y] = view.spot(p);
      dot.style.left = `${x}px`;
      dot.style.top = `${y}px`;
      dot.classList.toggle('behind', way.reduce((s, z, j) => s + z * (eye[j] - p[j]), 0) < 0);
      dot.classList.toggle('open', k >= match.spots[1 - i].length);
      return dot;
    }));
  });
}
function unmatch() {
  match = null;
  $('match').hidden = true;
  $('stage').classList.remove('matching');
  $('panel').inert = false;
  for (const view of pair) view.set('before', null);
}

/** Measuring: two clicks on the model, and the straight distance between them. */
function tape(on, teach = false) {
  if (on) { only('measure'); slit(false); }
  teaching = teach;
  ask(false);
  viewer.measuring = on;
  viewer.ruler = [];
  $('measure').setAttribute('aria-pressed', on);
  $('measure').textContent = on ? 'Done measuring' : 'Measure';
  $('view').classList.toggle('measuring', on);
  $('tip').hidden = true;
  stretch();
}

function stretch() {
  const points = viewer.ruler;
  $('reading').hidden = !viewer.measuring && !thin && !hot && !picking;
  $('stage').classList.toggle('using', !$('reading').hidden); // on a phone, the other tools step aside
  $('stage').classList.toggle('roomy', picking);
  $('reading').textContent = picking ? chosenWords() : hot ? (warm ? gap(warm) : 'Comparing…') : thin ? (found ? verdict(found) : 'Measuring the walls…') : points.length < 2 ? (teaching ? (points.length ? 'Now click the other end' : 'Click one end of a part you know') : points.length ? 'Now click a second point' : 'Click a point on the model') : `${span(points)} mm`;
  $('real').hidden = points.length < 2;
  $('tape').toggleAttribute('hidden', !points.length);
  if (!points.length) return;
  const at = points.map((p) => viewer.spot(p));
  const [line, a, b] = $('tape').children;
  [a, b].forEach((c, i) => { const p = at[i] || at[0]; c.setAttribute('cx', p[0]); c.setAttribute('cy', p[1]); });
  const [p, q] = [at[0], at[1] || at[0]];
  for (const [k, x] of [['x1', p[0]], ['y1', p[1]], ['x2', q[0]], ['y2', q[1]]]) line.setAttribute(k, x);
}
const chosenWords = () => (chosen ? `${n(chosen)} ${chosen === 1 ? 'triangle' : 'triangles'} selected` : viewer.pen === 'lasso' ? 'Draw around a part of the model' : viewer.pen === 'turn' ? 'Drag to turn it' : 'Brush over a part of the model');
const reach = ([a, b]) => Math.hypot(...a.map((x, k) => x - b[k]));
const span = (points) => { const d = reach(points); return d >= 1000 ? n(Math.round(d)) : d >= 10 ? d.toFixed(1) : d.toFixed(2); };

/** Asks for the real length of what was just measured. */
function ask(on) {
  $('known').hidden = on;
  $('truth').hidden = !on;
  $('true').value = '';
  if (on) $('true').focus({ preventScroll: true });
}

/** A new size. Whatever was chosen stays where it was on the model. */
function resize(unit, times) {
  const was = MM[now.unit] * now.scale;
  $('unit').value = unit;
  scale = Math.abs(times - 1) < 1e-9 ? 1 : times;
  const by = per() / was;
  picks = picks.map((p) => ({ ...p, center: p.center.map((x) => x * by), span: p.span * by }));
  drops = drops.map((p) => p.map((x) => x * by));
  for (const id of ['span', 'cut']) $(id).value = +(by * $(id).value).toPrecision(4);
  sizes();
  changed();
}

function light(i) { if (viewer.lit !== i) { viewer.lit = i; viewer.draw(); } }

function save(blob, kind, ending) {
  const a = item('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${$('name').textContent.replace(/\.\w+$/, '')} (${kind}).${ending}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

async function pdf() {
  const r = result;
  $('pdf').disabled = true;
  try {
    const { report } = await import('./report.js');
    const logo = await new Promise((done, no) => {
      const i = document.querySelector('header img');
      const c = item('canvas');
      [c.width, c.height] = [1170, 222];
      const g = c.getContext('2d');
      g.fillStyle = '#201d1a';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(i, 0, 0, c.width, c.height);
      c.toBlob(async (b) => (b ? done({ bytes: new Uint8Array(await b.arrayBuffer()), w: c.width, h: c.height }) : no(new Error('no picture'))), 'image/jpeg', 0.95);
    });
    const [before, after] = [await viewer.shot('before', 1000, 730), await viewer.shot('after', 1000, 730)];
    const share = (x) => `${(100 * x).toFixed(x < 0.1 ? 1 : 0)}%`;
    const surface = r.painted ? [[$('smooth').value ? 'Scanned, then smoothed' : 'Scanned', share(1 - r.invented - r.base)], ['Made to close holes', share(r.invented)], ...(r.base ? [['Flat base', share(r.base)]] : [])] : [['', `The ${r.rebuilt ? 'surface was rebuilt' : 'triangles were reduced'}, so no triangle is exactly as it was scanned.`]];
    const blob = await report({
      name: $('name').textContent, date: new Date().toLocaleDateString('en-US', { dateStyle: 'long' }), ready: r.ready, painted: r.painted, size: $('size').textContent, logo, before, after, surface,
      rows: rows(r.before, r.after), checks: r.checks, steps: r.steps.filter((s) => s.changed).map((s) => [s.title, s.text]), fits: Boolean(r.room), left: [...r.left, ...(found ? [`${verdict(found)}.`] : []), ...r.notes],
    });
    save(blob, 'report', 'pdf');
  } catch (e) { console.error(e); fail('The report could not be made in this browser.'); }
  $('pdf').disabled = false;
}

function item(tag, text) { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; return e; }
function fill(e, children) { e.replaceChildren(...children); }

function place() {
  const at = +$('split').value / 100;
  viewer.split = at;
  $('line').style.left = `${22 + at * ($('stage').clientWidth - 44)}px`;
  viewer.split = (22 + at * ($('stage').clientWidth - 44)) / $('stage').clientWidth;
  $('tagbefore').hidden = at < 0.08;
  $('tagafter').hidden = at > 0.92;
  viewer.draw();
}

const vaseFile = () => { const bytes = sample(); return [{ name: VASE, file: new Blob([bytes]), bytes, beside: [] }]; };
/** One scan, or an OBJ with the pictures that belong to it. */
const take = async (list) => {
  const files = [...list];
  let mains = files.filter((f) => /\.(stl|obj|ply|glb|3mf|zip|xyz|pts|asc)$/i.test(f.name)).slice(0, 12);
  if (!mains.length) mains = files.filter((f) => /\.(txt|csv)$/i.test(f.name)).slice(0, 12); // point clouds too, unless they came along with a scan
  const project = files.find((f) => /\.scanmender$/i.test(f.name));
  if (project) mains = [project];
  if (!mains.length) mains = files.slice(0, 1);
  if (!mains.length) return;
  const load = async (f) => new Uint8Array(await f.arrayBuffer()); // but the engine reads a very big STL itself, a piece at a time
  const beside = files.filter((f) => !mains.includes(f) && /\.(mtl|png|jpe?g|webp)$/i.test(f.name));
  const more = adding;
  adding = false;
  if (more && scan && project) { $('trouble').hidden = false; $('trouble').textContent = 'That’s a saved project, not a scan. To open it, press Open another scan or project.'; return; }
  let got;
  try {
    got = await Promise.all(mains.map(async (f) => ({ name: f.name, file: f, bytes: /\.stl$/i.test(f.name) && f.size > 1e8 ? null : await load(f), beside: await Promise.all(beside.map(async (b) => [b.name, await load(b), b])) })));
  } catch {
    if (!scan) { clear(mains[0].name); reveal(); }
    fail(mains.some((f) => f.size > 1e9) ? 'This browser couldn’t read a file that big. Reduce the number of triangles in your scanning program, or save it as a binary STL, which we can read a piece at a time.' : 'We couldn’t read that file. If it was moved or changed just now, choose it again.');
    return;
  }
  if (more && scan) open($('name').textContent, got, true, scan.scans.map((_, i) => i));
  else open(mains[0].name, got);
};
for (const b of [...document.querySelectorAll('.pick'), $('another')]) b.onclick = () => { adding = false; $('file').value = ''; $('file').click(); };
$('file').onchange = () => take($('file').files);
for (const b of document.querySelectorAll('.sample')) b.onclick = () => (example || (vase && scan) ? reveal() : open(VASE, vaseFile()));
$('split').oninput = place;
$('home').onclick = () => viewer.home();
$('addscan').onclick = () => { adding = true; $('file').value = ''; $('file').click(); };
$('closeall').onclick = () => { document.querySelector('[name=holes][value=all]').checked = true; picks = []; changed(); };
$('rewrap').onclick = () => { $('rebuild').checked = true; changed(); };
$('offground').onclick = () => { $('floorbox').open = true; $('floor').click(); };
$('resize').onclick = () => { sizing = true; sizes(result?.after.size); $('unit').focus(); };
$('teach').onclick = () => { tape(true, true); if ($('stage').getBoundingClientRect().top < 0) scrollTo(0, 0); };
$('untrue').onclick = () => resize($('unit').value, 1);
$('known').onclick = () => ask(true);
$('real').onsubmit = (e) => {
  e.preventDefault();
  const real = +$('true').value * MM[$('trueunit').value];
  const had = viewer.ruler.length === 2 && reach(viewer.ruler);
  if (!(real > 0) || !(had > 0)) { $('true').focus(); return; }
  teaching = false;
  ask(false);
  resize($('unit').value, (shown.per * real) / had / MM[$('unit').value]);
};
$('fillin').onclick = () => { $('pockets').value = 'fill'; changed(); };
$('letout').onclick = () => { $('pockets').value = 'drain'; changed(); };
$('showit').onclick = showSpace;
$('shrink').onclick = () => resize($('unit').value, scale * result.room.by);
$('keep').onclick = keep;
$('unmatch').onclick = unmatch;
$('unpin').onclick = () => { match.spots[match.order.pop()].pop(); pinned(); };
$('matched').onclick = () => {
  match.busy = true;
  pinned();
  $('matchsay').textContent = 'Lining it up…';
  $('unmatch').disabled = true; // it's too late to stop, and it only takes a moment
  worker.postMessage({ job, pins: { which: match.which, pairs: match.spots[1].map((s, i) => [s.p, match.spots[0][i].p]) } });
};
$('mainonly').onclick = () => drop(result.pieces.map((_, i) => i).slice(1));
$('measure').onclick = () => tape(!viewer.measuring);
$('walls').onclick = () => paint(!thin);
$('heat').onclick = () => heat(!hot);
$('full').onchange = () => { if (warm) glow(); };
$('select').onclick = () => select(!picking);
for (const b of document.querySelectorAll('[data-pen]')) b.onclick = () => pen(b.dataset.pen);
$('wide').oninput = () => { viewer.wide = +$('wide').value; viewer.onpen([$('stage').clientWidth / 2, $('stage').clientHeight / 2]); };
$('wide').onchange = () => viewer.onpen(null);
$('less').onchange = () => { viewer.less = $('less').checked; };
$('through').onchange = () => { viewer.deep = $('through').checked; };
$('evenout').onclick = () => act('smooth');
$('takeout').onclick = () => act('delete');
$('remake').onclick = () => act('rebuild');
$('part').onclick = () => act('part');
$('unpick').onclick = () => viewer.choose(null);
$('tint').onclick = () => tint(!viewer.color);
$('inside').onclick = () => slit(!open_);
$('deep').oninput = () => { viewer.slit.deep = +$('deep').value / 1000; viewer.draw(); };
for (const id of ['limit', 'depth', 'span2', 'picking']) $(id).onsubmit = (e) => e.preventDefault();
$('least').onchange = () => { $('least').value = least(); measureWalls(); };
$('span').onfocus = () => { document.querySelector('[name=holes][value=small]').checked = true; };
$('choices').onchange = (e) => {
  if (e.target.name === 'holes' || e.target.id === 'down') picks = [];
  if (e.target.id === 'down') drops = []; // a new rule for every hole, or a new position
  if (e.target.id === 'down') $('cut').value = 0;
  if (e.target.id === 'unit') { // keep what was chosen where it was on the model
    resize($('unit').value, 1);
    return;
  }
  if (e.target.id === 'process') suit();
  if (e.target.id === 'scanner') { const s = SCANNERS[$('scanner').value]; $('smooth').value = s.smooth; $('crack').value = s.crack; for (const id of ['ripples', 'trim', 'slim']) $(id).checked = s[id]; }
  kit();
  if (['process', 'roomx', 'roomy', 'roomz'].includes(e.target.id)) { suited(); remember(); }
  if (e.target.id === 'slide') sliding();
  sizes();
  changed();
};
function sliding() {
  if (!tall()) return;
  $('cut').value = +(($('slide').value * tall()) / 1000).toPrecision(3);
  viewer.plane = { z: result.before.low[2] + +$('cut').value, low: result.before.low, size: result.before.size };
  viewer.draw();
}
$('slide').oninput = sliding;
$('floor').onclick = () => { $('floor').disabled = true; $('floornote').hidden = false; $('floornote').textContent = 'Looking…'; worker.postMessage({ job, floor: true, unit: $('unit').value, scale }); };
$('undo').onclick = () => go(past, future);
$('redo').onclick = () => go(future, past);
$('more').onclick = () => { every = !every; list(); };
$('stl').onclick = () => { $('stlnote').hidden = false; worker.postMessage({ job, stl: true }); };
$('obj').onclick = () => { $('objnote').hidden = false; worker.postMessage({ job, obj: true }); };
$('pdf').onclick = pdf;
viewer.ontap = (i, x, y) => {
  $('tip').hidden = true;
  if (i >= 0) { toggle(i); return; }
  if (!result || picking) return;
  if (hot) { far(viewer.hit(x, y), x, y); return; }
  if (thin) { deep(viewer.hit(x, y), x, y); return; }
  const hit = viewer.measuring || result.pieces.length > 1 ? viewer.hit(x, y) : null;
  if (!hit) return;
  if (viewer.measuring) { viewer.ruler = viewer.ruler.length === 1 ? [viewer.ruler[0], hit.point] : [hit.point]; stretch(); if (viewer.ruler.length === 2) ask(teaching); } else if (hit.piece > 0) drop([hit.piece]);
};
viewer.onpaint = stretch;
viewer.onpoint = (i, x, y) => {
  light(i);
  if (picking) return;
  if (hot) { if (x === undefined) $('tip').hidden = true; else if (result?.after.triangles < 1e6) far(viewer.hit(x, y), x, y); return; }
  if (thin) { if (x === undefined) $('tip').hidden = true; else if (result?.after.triangles < 1e6) deep(viewer.hit(x, y), x, y); return; }
  const h = i >= 0 && result?.holes[i];
  const many = !h && !viewer.measuring && x !== undefined && result?.pieces.length > 1 && result.after.triangles < 1e6; // pointing has to feel instant
  const piece = many ? viewer.hit(x, y)?.piece ?? -1 : -1;
  viewer.mark(piece > 0 ? piece : -1);
  $('view').classList.toggle('onhole', Boolean(h) || piece > 0);
  $('tip').hidden = !h && !(piece > 0);
  if ($('tip').hidden) return;
  $('tip').textContent = h ? `${length(h.span)} mm hole. Click to ${h.open ? 'close it' : 'leave it open'}.` : `Loose piece, ${length(result.pieces[piece].span)} mm long. Click to remove it.`;
  tipAt(x, y);
};
function tipAt(x, y) {
  const half = $('tip').offsetWidth / 2 + 8;
  $('tip').style.left = `${Math.min($('stage').clientWidth - half, Math.max(half, x))}px`;
  $('tip').style.top = `${Math.max(50, y)}px`;
}
/** How thick it is at one spot. */
function deep(hit, x, y) {
  $('tip').hidden = !hit || hit.wall === null;
  if ($('tip').hidden) return;
  $('tip').textContent = hit.wall < Infinity ? `${hit.wall.toFixed(hit.wall < 10 ? 2 : 1)} mm thick` : 'No thin wall here';
  tipAt(x, y);
}
/** How far one spot is from the scan. */
function far(hit, x, y) {
  $('tip').hidden = !hit || hit.off === null;
  if ($('tip').hidden) return;
  const d = Math.abs(hit.off);
  $('tip').textContent = Number.isNaN(hit.off) ? 'No scan here to compare with' : d < 1e-5 ? 'Exactly where the scan had it' : `${d < 0.01 ? 'Under 0.01' : d.toFixed(d < 10 ? 2 : 1)} mm ${hit.off > 0 ? 'outside' : 'inside'} the scan`;
  tipAt(x, y);
}
addEventListener('keydown', (e) => {
  if (match) { if (e.key === 'Escape' && !match.busy) unmatch(); return; }
  if (e.key === 'Escape') { if (picking && chosen) viewer.choose(null); else { only(''); slit(false); } }
  if (picking && chosen && (e.key === 'Delete' || e.key === 'Backspace') && !e.target.matches?.('input[type=number]')) { e.preventDefault(); act('delete'); }
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z' && !$('tool').hidden && !e.target.matches?.('input[type=number]')) { e.preventDefault(); if (e.shiftKey) go(future, past); else go(past, future); }
});
addEventListener('load', () => setTimeout(() => import('./report.js').catch(() => {}), 1500)); // so that it's here if the internet isn't
$('choices').onsubmit = (e) => e.preventDefault();
addEventListener('resize', place);
// when the buttons or the legend wrap onto more rows, what sits next to them moves out of the way
const wraps = new ResizeObserver(() => {
  for (const [name, box] of [['--over', 'tools'], ['--under', 'key']])
    $('stage').style.setProperty(name, Math.max(0, $(box).offsetHeight - Math.min(...[...$(box).children].map((e) => e.offsetHeight || 99))) + 'px');
});
wraps.observe($('tools')); wraps.observe($('key'));

let over = 0;
addEventListener('dragenter', (e) => { e.preventDefault(); over++; $('drop').hidden = false; });
addEventListener('dragleave', () => { if (!--over) $('drop').hidden = true; });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); over = 0; $('drop').hidden = true; take(e.dataTransfer.files); });

// The home page: the head you can drag across, and the vase, mended once it's nearly in view.
$('compare').oninput = () => $('bust').style.setProperty('--cut', `${$('compare').value}%`);
addEventListener('popstate', () => {
  if (history.state !== 'tool') show(false);
  else if ($('name').textContent) reveal();
});
if (history.state === 'tool') history.replaceState(null, ''); // a reload starts over
show(false);
start();
new IntersectionObserver((seen, watch) => {
  if (!seen.some((x) => x.isIntersecting)) return;
  watch.disconnect();
  if (scan || busy || $('name').textContent) return;
  example = true;
  open(VASE, vaseFile(), false);
}, { rootMargin: '500px' }).observe($('demo'));

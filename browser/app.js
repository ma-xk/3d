import { sample } from './sample.js';
import { Viewer } from './viewer.js';
import { smallHole } from './engine/small.js';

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
let open_ = false; // the model is cut open to look inside
let kept = 50; // where the divider was before that
let every = false; // list every hole, not just the widest

function start() {
  if (worker) return; // one engine for the whole visit, so this works offline
  worker = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => receive(data);
  worker.onerror = (e) => { e.preventDefault(); worker = null; fail('This page could not start its engine. Try a current version of Chrome, Edge, Firefox or Safari.'); };
}

function open(name, bytes, now = true, beside = []) {
  start();
  if (name === VASE) document.querySelector('[name=holes][value=all]').checked = true; // show the whole job
  else if (vase) $('choices').reset();
  vase = name === VASE;
  job++;
  busy = false;
  again = false;
  scan = result = floor = null;
  picks = [];
  drops = [];
  scale = 1;
  sizing = false;
  shown = null;
  tape(false);
  paint(false);
  slit(false);
  past = [];
  future = [];
  every = false;
  $('down').value = '';
  $('cut').value = 0;
  $('slide').value = 0;
  for (const id of ['floornote', 'stlnote', 'objnote', 'tint', 'tip']) $(id).hidden = true;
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
  progress('Reading the file', 0.02);
  worker.postMessage({ job, name, bytes, beside }, [bytes.buffer]);
  if (now) reveal();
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
  busy = false;
  $('busy').hidden = true;
  $('trouble').hidden = false;
  $('trouble').textContent = message;
}

function receive(data) {
  if (data.job !== job) return;
  if (data.error) { if (data.unexpected) console.error(data.unexpected); fail(data.error); } else if (data.opened) opened(data.opened);
  else if (data.cleaned) cleaned(data.cleaned);
  else if (data.obj) save(new Blob([data.obj], { type: 'model/obj' }), 'color', 'obj');
  else if (data.stl) save(new Blob([data.stl], { type: 'model/stl' }), 'clean', 'stl');
  else if (data.walls) painted(data.walls);
  else if (data.floor !== undefined) foundFloor(data.floor);
  else progress(data.progress, data.done);
}

function opened(o) {
  scan = o;
  $('unit').value = o.unit;
  $('unit').disabled = false;
  $('choices').hidden = false;
  sizes();
  viewer.home();
  $('colorbox').hidden = !o.images;
  if (o.images) viewer.setPictures(o.images).catch(() => {});
  tint(Boolean(o.images));
  viewer.set('before', o.picture);
  $('key').hidden = false;
  if (!vase) $('span').value = small();
  now = look();
  run();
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
const RULES = ['unit', 'span', 'target', 'down', 'cut', 'smooth', 'thickto', 'wall', 'drains', 'drainwide'];
const TICKS = ['specks', 'bed', 'fewer', 'round', 'thicken', 'hollow', 'rebuild', 'color'];
function look() {
  return { rule: document.querySelector('[name=holes]:checked').value, picks, drops, floor, scale, note: $('floornote').hidden ? '' : $('floornote').textContent, ...Object.fromEntries([...RULES.map((id) => [id, $(id).value]), ...TICKS.map((id) => [id, $(id).checked])]) };
}

function put(s) {
  document.querySelector(`[name=holes][value=${s.rule}]`).checked = true;
  $('down').querySelector('[value=floor]').hidden = !s.floor;
  for (const id of RULES) $(id).value = s[id];
  for (const id of TICKS) $(id).checked = s[id];
  ({ picks, drops, floor, scale } = s);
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
    round: $('round').checked,
    smooth: $('smooth').value,
    rebuild: $('rebuild').checked,
    color: $('color').checked,
    thicken: $('thicken').checked ? Math.max(0.1, +$('thickto').value || 0) : 0,
    hollow: $('hollow').checked ? Math.max(0.3, +$('wall').value || 0) : 0,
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
  $('closeall').className = ground ? 'plain' : 'main'; // whatever helps most stands out, and the download steps back
  $('download').className = $('closeall').hidden && !ground && !wrap ? 'main' : 'plain';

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
  $('smoothness').textContent = $('smooth').value || 'off';
  const even = $('smooth').value && r.steps.find((s) => s.title === 'Smoothing');
  $('smoothed').hidden = !even;
  $('smoothed').textContent = even ? even.text : '';
  const walls = r.steps.filter((s) => s.title === 'Thin walls' || s.title === 'Hollow');
  $('walled').textContent = [$('thicken').checked && 'thickened', $('hollow').checked && (walls.some((s) => s.title === 'Hollow' && s.changed) ? 'hollow' : 'solid')].filter(Boolean).join(', ') || 'as they are';
  $('wallnote').hidden = !walls.length;
  $('wallnote').textContent = walls.map((s) => s.text).join(' ');
  if (thin) measureWalls();
  for (const id of ['tags', 'line', 'split', 'key']) $(id).hidden = false;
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

/** Paints the repaired model by how thick its walls are. */
function paint(on) {
  if (on === thin) return;
  thin = on;
  found = null;
  if (on) { tape(false); kept = $('split').value; $('split').value = 0; measureWalls(); } else { $('split').value = kept; viewer.setWalls(null); }
  $('walls').setAttribute('aria-pressed', on);
  $('walls').textContent = on ? 'Done' : 'Wall thickness';
  $('limit').hidden = !on;
  $('tip').hidden = true;
  legend();
  $('keythin').hidden = $('keynearly').hidden = !on;
  stretch();
  place();
}

/** Shows the scan's own colors, or gray with the new surface in blue. */
function tint(on) {
  viewer.color = on;
  $('tint').setAttribute('aria-pressed', on);
  legend();
  viewer.draw();
}
const legend = () => { $('keynew').hidden = thin || (viewer.color && (!result || result.colored)); };

/** Cuts the picture open, facing whoever is looking, to show what's inside. */
function slit(on) {
  if (on === open_) return;
  open_ = on;
  if (on) { tape(false); viewer.slit = { way: viewer.facing(), deep: 0.5 }; $('deep').value = 500; } else viewer.slit = null;
  $('inside').setAttribute('aria-pressed', on);
  $('inside').textContent = on ? 'Close it up' : 'See inside';
  $('depth').hidden = !on;
  $('limit').classList.toggle('up', on);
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

/** Measuring: two clicks on the model, and the straight distance between them. */
function tape(on, teach = false) {
  if (on) { paint(false); slit(false); }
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
  $('reading').hidden = !viewer.measuring && !thin;
  $('reading').textContent = thin ? (found ? verdict(found) : 'Measuring the walls…') : points.length < 2 ? (teaching ? (points.length ? 'Now click the other end' : 'Click one end of a part you know') : points.length ? 'Now click a second point' : 'Click a point on the model') : `${span(points)} mm`;
  $('real').hidden = points.length < 2;
  $('tape').toggleAttribute('hidden', !points.length);
  if (!points.length) return;
  const at = points.map((p) => viewer.spot(p));
  const [line, a, b] = $('tape').children;
  [a, b].forEach((c, i) => { const p = at[i] || at[0]; c.setAttribute('cx', p[0]); c.setAttribute('cy', p[1]); });
  const [p, q] = [at[0], at[1] || at[0]];
  for (const [k, x] of [['x1', p[0]], ['y1', p[1]], ['x2', q[0]], ['y2', q[1]]]) line.setAttribute(k, x);
}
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
      rows: rows(r.before, r.after), checks: r.checks, steps: r.steps.filter((s) => s.changed).map((s) => [s.title, s.text]), left: [...r.left, ...(found ? [`${verdict(found)}.`] : []), ...r.notes],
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

/** One scan, or an OBJ with the pictures that belong to it. */
const take = async (list) => {
  const files = [...list];
  const main = files.find((f) => /\.(stl|obj|ply|glb|3mf|zip)$/i.test(f.name)) || files[0];
  if (!main) return;
  const load = async (f) => new Uint8Array(await f.arrayBuffer());
  const beside = files.filter((f) => f !== main && /\.(mtl|png|jpe?g|webp)$/i.test(f.name));
  open(main.name, await load(main), true, await Promise.all(beside.map(async (f) => [f.name, await load(f)])));
};
for (const b of [...document.querySelectorAll('.pick'), $('another')]) b.onclick = () => { $('file').value = ''; $('file').click(); };
$('file').onchange = () => take($('file').files);
for (const b of document.querySelectorAll('.sample')) b.onclick = () => (example || (vase && scan) ? reveal() : open(VASE, sample()));
$('split').oninput = place;
$('home').onclick = () => viewer.home();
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
$('mainonly').onclick = () => drop(result.pieces.map((_, i) => i).slice(1));
$('measure').onclick = () => tape(!viewer.measuring);
$('walls').onclick = () => paint(!thin);
$('tint').onclick = () => tint(!viewer.color);
$('inside').onclick = () => slit(!open_);
$('deep').oninput = () => { viewer.slit.deep = +$('deep').value / 1000; viewer.draw(); };
for (const id of ['limit', 'depth']) $(id).onsubmit = (e) => e.preventDefault();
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
  if (!result) return;
  if (thin) { deep(viewer.hit(x, y), x, y); return; }
  const hit = viewer.measuring || result.pieces.length > 1 ? viewer.hit(x, y) : null;
  if (!hit) return;
  if (viewer.measuring) { viewer.ruler = viewer.ruler.length === 1 ? [viewer.ruler[0], hit.point] : [hit.point]; stretch(); if (viewer.ruler.length === 2) ask(teaching); } else if (hit.piece > 0) drop([hit.piece]);
};
viewer.onpaint = stretch;
viewer.onpoint = (i, x, y) => {
  light(i);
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
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (viewer.measuring) tape(false); paint(false); slit(false); }
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z' && !$('tool').hidden && !e.target.matches?.('input[type=number]')) { e.preventDefault(); if (e.shiftKey) go(future, past); else go(past, future); }
});
addEventListener('load', () => setTimeout(() => import('./report.js').catch(() => {}), 1500)); // so that it's here if the internet isn't
$('choices').onsubmit = (e) => e.preventDefault();
addEventListener('resize', place);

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
  open(VASE, sample(), false);
}, { rootMargin: '500px' }).observe($('demo'));

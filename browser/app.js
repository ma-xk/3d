import { sample } from './sample.js';
import { Viewer } from './viewer.js';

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
let floor = null; // which way is up, if we found the floor
let now = null; // the choices on screen, for undo
let past = [];
let future = [];
let every = false; // list every hole, not just the widest

function start() {
  if (worker) return; // one engine for the whole visit, so this works offline
  worker = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => receive(data);
  worker.onerror = (e) => { e.preventDefault(); worker = null; fail('This page could not start its engine. Try a current version of Chrome, Edge, Firefox or Safari.'); };
}

function open(name, bytes, now = true) {
  start();
  if (name === VASE) document.querySelector('[name=holes][value=all]').checked = true; // show the whole job
  else if (vase) $('choices').reset();
  vase = name === VASE;
  job++;
  busy = false;
  again = false;
  scan = result = floor = null;
  picks = [];
  past = [];
  future = [];
  every = false;
  $('down').value = '';
  $('cut').value = 0;
  $('slide').value = 0;
  for (const id of ['floornote', 'stlnote', 'tip']) $(id).hidden = true;
  $('floor').disabled = false;
  viewer.plane = null;
  viewer.setHoles([]);
  steps();
  $('name').textContent = name;
  for (const id of ['trouble', 'result', 'choices', 'report', 'tags', 'line', 'split', 'key']) $(id).hidden = true;
  viewer.set('before', null);
  viewer.set('after', null);
  progress('Reading the file', 0.02);
  worker.postMessage({ job, name, bytes }, [bytes.buffer]);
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
  else if (data.stl) save(new Blob([data.stl], { type: 'model/stl' }), 'clean', 'stl');
  else if (data.floor !== undefined) foundFloor(data.floor);
  else progress(data.progress, data.done);
}

function opened(o) {
  scan = o;
  $('unit').value = o.unit;
  $('unit').disabled = false;
  $('unitnote').textContent = o.told ? 'The file says so itself.' : o.unit === 'mm' ? 'The file doesn’t say, so check that this looks right.' : 'The file doesn’t say. This is our best guess, so check it.';
  $('choices').hidden = false;
  sizes();
  viewer.home();
  viewer.set('before', o.picture);
  $('key').hidden = false;
  now = look();
  run();
}

function sizes(size) {
  const mm = size || scan.size.map((x) => x * MM[$('unit').value]);
  $('size').textContent = `${mm.map(length).join(' × ')} mm`;
}

// Undo keeps every set of choices. The repair always starts from the scan, so going back is exact.
const RULES = ['unit', 'span', 'target', 'down', 'cut'];
const TICKS = ['specks', 'bed', 'fewer'];
function look() {
  return { rule: document.querySelector('[name=holes]:checked').value, picks, floor, note: $('floornote').hidden ? '' : $('floornote').textContent, ...Object.fromEntries([...RULES.map((id) => [id, $(id).value]), ...TICKS.map((id) => [id, $(id).checked])]) };
}

function put(s) {
  document.querySelector(`[name=holes][value=${s.rule}]`).checked = true;
  $('down').querySelector('[value=floor]').hidden = !s.floor;
  for (const id of RULES) $(id).value = s[id];
  for (const id of TICKS) $(id).checked = s[id];
  ({ picks, floor } = s);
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
  worker.postMessage({ job, options: {
    unit: $('unit').value,
    holes: holes === 'all' ? Infinity : holes === 'none' ? 0 : Math.max(0, +$('span').value || 0),
    specks: $('specks').checked ? 0.01 : 0,
    bed: $('bed').checked,
    up: up(),
    cut: Math.max(0, +$('cut').value || 0),
    picks,
    target: $('fewer').checked ? Math.max(100, Math.round(+$('target').value) || 0) : 0,
  } });
}

function cleaned(r) {
  busy = false;
  if (again) { again = false; run(); return; }
  result = r;
  $('busy').hidden = true;
  $('result').hidden = false;
  $('result').classList.remove('old');
  sizes(r.after.size);
  $('verdict').textContent = r.ready ? 'Ready for your slicer' : 'Not ready yet';
  $('verdict').className = r.ready ? 'good' : 'bad';
  if (link) URL.revokeObjectURL(link);
  link = URL.createObjectURL(new Blob([r.bytes], { type: 'model/3mf' }));
  $('stlnote').hidden = true;
  $('download').href = link;
  $('download').download = `${$('name').textContent.replace(/\.\w+$/, '')} (clean).3mf`;
  $('download').textContent = `${r.ready ? 'Download' : 'Download it anyway'} (${(r.bytes.length / 1e6).toFixed(1)} MB)`;
  const left = [...r.left];
  if (r.invented >= 0.02) left.unshift(`We made up ${(100 * r.invented).toFixed(0)}% of the surface to close the holes. ${r.painted ? 'It’s the blue part.' : ''}`.trim());
  fill($('left'), left.map((t) => item('li', t)));
  $('closeall').hidden = !r.after.holes.length || document.querySelector('[name=holes]:checked').value === 'all';
  $('closeall').className = 'main'; // closing them is the way forward, so the download steps back
  $('download').className = $('closeall').hidden ? 'main' : 'plain';

  viewer.set('before', r.pictures[0]);
  viewer.set('after', r.pictures[1]);
  viewer.plane = null;
  slide();
  holes();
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
  $('more').hidden = r.holes.length <= 5;
  $('more').textContent = every ? 'Show fewer' : `Show all ${n(r.holes.length)}`;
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
    const surface = r.painted ? [['Scanned', share(1 - r.invented - r.base)], ['Made to close holes', share(r.invented)], ...(r.base ? [['Flat base', share(r.base)]] : [])] : [['', 'The triangles were reduced, so none of them is exactly as it was scanned.']];
    const blob = await report({
      name: $('name').textContent, date: new Date().toLocaleDateString('en-US', { dateStyle: 'long' }), ready: r.ready, painted: r.painted, size: $('size').textContent, logo, before, after, surface,
      rows: rows(r.before, r.after), checks: r.checks, steps: r.steps.filter((s) => s.changed).map((s) => [s.title, s.text]), left: [...r.left, ...r.notes],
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

const take = async (file) => { if (file) open(file.name, new Uint8Array(await file.arrayBuffer())); };
for (const b of [...document.querySelectorAll('.pick'), $('another')]) b.onclick = () => { $('file').value = ''; $('file').click(); };
$('file').onchange = () => take($('file').files[0]);
for (const b of document.querySelectorAll('.sample')) b.onclick = () => (example || (vase && scan) ? reveal() : open(VASE, sample()));
$('split').oninput = place;
$('home').onclick = () => viewer.home();
$('closeall').onclick = () => { document.querySelector('[name=holes][value=all]').checked = true; picks = []; changed(); };
$('span').onfocus = () => { document.querySelector('[name=holes][value=small]').checked = true; };
$('choices').onchange = (e) => {
  if (e.target.name === 'holes' || e.target.id === 'down') picks = []; // a new rule for every hole, or a new position
  if (e.target.id === 'down') $('cut').value = 0;
  if (e.target.id === 'unit') { // keep what was chosen where it was on the model
    const by = MM[$('unit').value] / MM[now.unit];
    picks = picks.map((p) => ({ ...p, center: p.center.map((x) => x * by), span: p.span * by }));
    $('cut').value = +(by * $('cut').value).toPrecision(4);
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
$('floor').onclick = () => { $('floor').disabled = true; $('floornote').hidden = false; $('floornote').textContent = 'Looking…'; worker.postMessage({ job, floor: true, unit: $('unit').value }); };
$('undo').onclick = () => go(past, future);
$('redo').onclick = () => go(future, past);
$('more').onclick = () => { every = !every; list(); };
$('stl').onclick = () => { $('stlnote').hidden = false; worker.postMessage({ job, stl: true }); };
$('pdf').onclick = pdf;
viewer.ontap = (i) => { $('tip').hidden = true; toggle(i); };
viewer.onpoint = (i, x, y) => {
  light(i);
  const h = i >= 0 && result?.holes[i];
  $('view').classList.toggle('onhole', Boolean(h));
  $('tip').hidden = !h;
  if (!h) return;
  $('tip').textContent = `${length(h.span)} mm hole. Click to ${h.open ? 'close it' : 'leave it open'}.`;
  const half = $('tip').offsetWidth / 2 + 8;
  $('tip').style.left = `${Math.min($('stage').clientWidth - half, Math.max(half, x))}px`;
  $('tip').style.top = `${Math.max(50, y)}px`;
};
addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z' && !$('tool').hidden && !e.target.matches?.('input[type=number]')) { e.preventDefault(); if (e.shiftKey) go(future, past); else go(past, future); }
});
addEventListener('load', () => setTimeout(() => import('./report.js').catch(() => {}), 1500)); // so that it's here if the internet isn't
$('choices').onsubmit = (e) => e.preventDefault();
addEventListener('resize', place);

let over = 0;
addEventListener('dragenter', (e) => { e.preventDefault(); over++; $('drop').hidden = false; });
addEventListener('dragleave', () => { if (!--over) $('drop').hidden = true; });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); over = 0; $('drop').hidden = true; take(e.dataTransfer.files[0]); });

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

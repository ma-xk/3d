import { sample } from './sample.js';
import { Viewer } from './viewer.js';

const $ = (id) => document.getElementById(id);
const n = (x) => x.toLocaleString('en-US');
const MM = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, um: 0.001 };
const length = (x) => (x >= 100 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toPrecision(2));
const viewer = new Viewer($('view'));
let worker = null;
let job = 0;
let scan = null; // { name, size, unit, told }
let link = null;
let busy = false;
let again = false;
let example = false; // the vase is on show, but nobody has asked for it yet

function start() {
  if (worker) return; // one engine for the whole visit, so this works offline
  worker = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => receive(data);
  worker.onerror = (e) => { e.preventDefault(); worker = null; fail('This page could not start its engine. Try a current version of Chrome, Edge, Firefox or Safari.'); };
}

function open(name, bytes, show = true) {
  start();
  job++;
  busy = false;
  again = false;
  scan = null;
  if (show) reveal();
  $('name').textContent = name;
  for (const id of ['trouble', 'result', 'choices', 'report', 'tags', 'line', 'split', 'key']) $(id).hidden = true;
  viewer.set('before', null);
  viewer.set('after', null);
  progress('Reading the file', 0.02);
  worker.postMessage({ job, name, bytes }, [bytes.buffer]);
}

function reveal() {
  example = false;
  document.body.classList.remove('fresh');
  $('start').hidden = true;
  $('work').hidden = false;
  if (!$('result').hidden) $('report').hidden = false;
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
  run();
}

function sizes(size) {
  const mm = size || scan.size.map((x) => x * MM[$('unit').value]);
  $('size').textContent = `${mm.map(length).join(' × ')} mm`;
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
    target: $('fewer').checked ? Math.max(100, Math.round(+$('target').value) || 0) : 0,
  } });
}

function cleaned(r) {
  busy = false;
  if (again) { again = false; run(); return; }
  $('busy').hidden = true;
  $('result').hidden = false;
  $('result').classList.remove('old');
  sizes(r.after.size);
  $('verdict').textContent = r.ready ? 'Ready for your slicer' : 'Not ready yet';
  $('verdict').className = r.ready ? 'good' : 'bad';
  if (link) URL.revokeObjectURL(link);
  link = URL.createObjectURL(new Blob([r.bytes], { type: 'model/3mf' }));
  $('download').href = link;
  $('download').download = `${$('name').textContent.replace(/\.\w+$/, '')} (clean).3mf`;
  $('download').textContent = `${r.ready ? 'Download' : 'Download it anyway'} (${(r.bytes.length / 1e6).toFixed(1)} MB)`;
  const left = [...r.left];
  if (r.invented >= 0.02) left.push(`We made up ${(100 * r.invented).toFixed(0)}% of the surface to close the holes. ${r.painted ? 'It’s the blue part.' : ''}`.trim());
  fill($('left'), left.map((t) => item('li', t)));
  $('closeall').hidden = !r.after.holes.length || document.querySelector('[name=holes]:checked').value === 'all';
  $('closeall').className = 'main'; // closing them is the way forward, so the download steps back
  $('download').className = $('closeall').hidden ? 'main' : 'plain';

  viewer.set('before', r.pictures[0]);
  viewer.set('after', r.pictures[1]);
  for (const id of ['tags', 'line', 'split', 'key']) $(id).hidden = false;
  $('report').hidden = example;
  place();

  fill($('checks'), r.checks.map((c) => { const li = item('li', c.text); const b = item('b', c.ok ? 'Yes' : 'No'); b.className = c.ok ? 'good' : 'bad'; li.append(b); return li; }));
  fill($('steps'), r.steps.flatMap((s) => { const dd = item('dd', s.text); if (s.changed) dd.className = 'did'; return [item('dt', s.title), dd]; }));
  fill($('notes'), r.notes.map((t) => item('li', t)));
  table(r.before, r.after);
}

function table(a, b) {
  const rows = [
    ['Triangles', (m) => n(m.triangles)],
    ['Pieces', (m) => n(m.shells - m.cavities)],
    ['Holes', (m) => n(m.holes.length), (m) => m.holes.length],
    ['Tangled edges and points', (m) => n(m.crowdedEdges + m.pinchedVertices), (m) => m.crowdedEdges + m.pinchedVertices],
    ['Broken or repeated triangles', (m) => n(m.slivers + m.repeats), (m) => m.slivers + m.repeats],
    ['Triangles cutting through others', (m) => (m.crossings === null ? 'Unknown' : n(m.crossings)), (m) => m.crossings],
    ['Outside faces out', (m) => (m.facing === 'outward' ? 'Yes' : 'No'), (m) => (m.facing === 'outward' ? 0 : 1)],
    ['Size in mm', (m) => m.size.map(length).join(' × ')],
    ['Volume', (m) => (m.volume === null ? 'Unknown until closed' : `${n(+(m.volume / 1000).toPrecision(3))} cm³`)],
  ];
  const head = item('thead');
  const top = item('tr');
  top.append(item('th', ''), item('th', 'Before'), item('th', 'After'));
  head.append(top);
  const body = item('tbody');
  for (const [name, show, bad] of rows) {
    const tr = item('tr');
    const th = item('th', name);
    th.scope = 'row';
    const now = item('td', show(b));
    if (bad) now.className = bad(b) ? 'still' : bad(a) ? 'fixed' : '';
    tr.append(th, item('td', show(a)), now);
    body.append(tr);
  }
  fill($('table'), [head, body]);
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
$('choose').onclick = $('another').onclick = () => { $('file').value = ''; $('file').click(); };
$('file').onchange = () => take($('file').files[0]);
$('sample').onclick = () => (example ? reveal() : open('broken vase.stl', sample()));
$('split').oninput = place;
$('home').onclick = () => viewer.home();
$('closeall').onclick = () => { document.querySelector('[name=holes][value=all]').checked = true; run(); };
$('span').onfocus = () => { document.querySelector('[name=holes][value=small]').checked = true; };
$('choices').onchange = () => { sizes(); run(); };
$('choices').onsubmit = (e) => e.preventDefault();
addEventListener('resize', place);

let over = 0;
addEventListener('dragenter', (e) => { e.preventDefault(); over++; $('drop').hidden = false; });
addEventListener('dragleave', () => { if (!--over) $('drop').hidden = true; });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); over = 0; $('drop').hidden = true; take(e.dataTransfer.files[0]); });
document.body.classList.add('fresh');
start();
if (matchMedia('(min-width: 861px)').matches) { example = true; open('broken vase.stl', sample(), false); }

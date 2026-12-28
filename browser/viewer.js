// Draws the scan before and after with the same camera, split by a divider.
const VERTEX = `#version 300 es
uniform mat4 view; in vec3 at, ink; in vec2 on; out vec3 where, own; out vec2 spot;
void main() { gl_Position = view * vec4(at, 1.0); where = at; own = ink; spot = on; }`;
const SOLID = `#version 300 es
precision highp float; uniform vec4 slit; uniform vec3 color, eye; uniform float flat_, alpha; uniform int kind; uniform sampler2D picture; in vec3 where, own; in vec2 spot; out vec4 ink;
void main() {
  if (dot(where, slit.xyz) > slit.w) discard;
  if (flat_ > 0.5) { ink = vec4(color, alpha); return; }
  vec3 n = normalize(cross(dFdx(where), dFdy(where))), e = normalize(eye - where);
  float lit = abs(dot(n, e));
  vec3 face = kind == 2 ? texture(picture, spot).rgb : kind == 1 ? own : color; // colors were lit when they were scanned
  ink = vec4(gl_FrontFacing ? face * (kind > 0 ? 0.72 + 0.32 * lit : 0.34 + 0.72 * lit) : vec3(0.93, 0.55, 0.16) * (0.34 + 0.72 * lit), 1.0);
}`;

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { antialias: true, stencil: true });
    if (!this.gl) return;
    const gl = this.gl;
    const program = gl.createProgram();
    for (const [type, code] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, SOLID]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, code);
      gl.compileShader(s);
      gl.attachShader(program, s);
    }
    ['at', 'ink', 'on'].forEach((n, i) => gl.bindAttribLocation(program, i, n));
    gl.linkProgram(program);
    gl.useProgram(program);
    this.at = Object.fromEntries(['view', 'color', 'eye', 'flat_', 'alpha', 'slit', 'kind'].map((n) => [n, gl.getUniformLocation(program, n)]));
    gl.enable(gl.DEPTH_TEST);
    this.sides = { before: null, after: null };
    this.pictures = []; // what the scan's colors are on
    this.color = false; // show them
    this.holes = null; // every hole there was, open or closed
    this.lit = -1; // the hole that is pointed at
    this.plane = null; // where a cut would go
    this.ontap = this.onpoint = this.onpaint = () => {};
    this.ruler = []; // the points being measured
    this.measuring = false;
    this.marked = null; // a loose piece that is pointed at
    this.walls = null; // how thick the repaired model is, when that's what is shown
    this.slit = null; // the picture cut open: which way the cut faces, and how far in it is
    this.split = 0.5;
    this.still = false; // on the home page the wheel scrolls the page instead of zooming
    this.turn = [-0.6, 0.35];
    this.zoom = 1;
    this.shift = [0, 0];
    this.listen();
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  /** The pictures that came with a scan, still packed. */
  async setPictures(images) {
    const { gl } = this;
    if (!gl) return;
    this.pictures.forEach((t) => gl.deleteTexture(t));
    const mine = this.pictures = images.map(() => null);
    const most = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    await Promise.all(images.map(async ({ bytes, type }, i) => {
      let bitmap = await createImageBitmap(new Blob([bytes], { type }));
      const by = most / Math.max(bitmap.width, bitmap.height);
      if (by < 1) bitmap = await createImageBitmap(bitmap, { resizeWidth: Math.round(bitmap.width * by), resizeHeight: Math.round(bitmap.height * by), resizeQuality: 'high' });
      if (this.pictures !== mine) return; // another scan was opened meanwhile
      mine[i] = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, mine[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      bitmap.close();
    }));
    this.draw();
  }

  /** The model again, with a color or a place on a picture for each point. */
  dress(skin, buffers) {
    const { gl } = this;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const load = (kind, data) => { const b = gl.createBuffer(); buffers.push(b); gl.bindBuffer(kind, b); gl.bufferData(kind, data, gl.STATIC_DRAW); };
    const each = (i, data, n, type) => { load(gl.ARRAY_BUFFER, data); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, type, type === gl.UNSIGNED_BYTE, 0, 0); };
    each(0, skin.v, 3, gl.FLOAT);
    each(1, skin.rgb, 3, gl.UNSIGNED_BYTE);
    if (skin.uv) each(2, skin.uv, 2, gl.FLOAT);
    load(gl.ELEMENT_ARRAY_BUFFER, skin.f);
    return { vao, parts: skin.parts };
  }

  /** f lists the original triangles first; from `made` on, they are new surface. */
  set(side, mesh) {
    const gl = this.gl;
    if (!gl) return;
    if (this.sides[side]) { gl.deleteVertexArray(this.sides[side].solid.vao); gl.deleteVertexArray(this.sides[side].rims.vao); if (this.sides[side].skin) gl.deleteVertexArray(this.sides[side].skin.vao); this.sides[side].buffers.forEach((b) => gl.deleteBuffer(b)); }
    this.sides[side] = null;
    if (mesh) {
      const buffers = [];
      const load = (points, faces) => {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        const make = (kind, data) => { const b = gl.createBuffer(); buffers.push(b); gl.bindBuffer(kind, b); gl.bufferData(kind, data, gl.STATIC_DRAW); };
        make(gl.ARRAY_BUFFER, points);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
        if (faces) make(gl.ELEMENT_ARRAY_BUFFER, faces);
        return { vao, n: faces ? faces.length : points.length / 3 };
      };
      this.sides[side] = { solid: load(mesh.v, mesh.f), rims: load(mesh.rims), skin: mesh.skin ? this.dress(mesh.skin, buffers) : null, made: mesh.made * 3, whole: mesh.whole, buffers, v: mesh.v, f: mesh.f, of: mesh.of };
      if (side === 'after') { this.mark(-1); this.setWalls(null); }
      this.low = mesh.low;
      this.size = mesh.size;
    }
    this.draw();
  }

  /** Paints the repaired side by thickness instead: its triangles sorted into
   * thin, nearly thin and the rest, starting at from[0], from[1] and from[2]. */
  setWalls(walls) {
    const { gl } = this;
    const side = this.sides.after;
    if (this.walls) { gl.deleteVertexArray(this.walls.vao); gl.deleteBuffer(this.walls.buffer); }
    this.walls = null;
    if (walls && gl && side) {
      const [vao, buffer] = [gl.createVertexArray(), gl.createBuffer()];
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, side.buffers[0]);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, walls.f, gl.STATIC_DRAW);
      this.walls = { vao, buffer, from: walls.from, wall: walls.wall };
    }
    this.draw();
  }

  /** Holes as fans of triangles, so that they can be lit up and clicked. */
  setHoles(holes) {
    const gl = this.gl;
    if (!gl) return;
    if (this.holes) { gl.deleteVertexArray(this.holes.vao); gl.deleteBuffer(this.holes.buffer); }
    this.holes = null;
    this.lit = -1;
    if (holes.length) {
      const at = [];
      const spans = [];
      for (const { ring } of holes) {
        const n = ring.length / 3;
        const mid = [0, 1, 2].map((k) => { let s = 0; for (let i = k; i < ring.length; i += 3) s += ring[i]; return s / n; });
        spans.push([at.length / 3, 3 * n]);
        for (let i = 0; i < n; i++) { const a = 3 * i; const b = 3 * ((i + 1) % n); at.push(...mid, ring[a], ring[a + 1], ring[a + 2], ring[b], ring[b + 1], ring[b + 2]); }
      }
      const vao = gl.createVertexArray();
      const buffer = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(at), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      this.holes = { vao, buffer, spans, list: holes };
    }
    this.draw();
  }

  /** The hole at this point of the canvas, or the nearest within `reach` pixels. */
  holeAt(x, y, reach) {
    const { gl, canvas, holes } = this;
    const side = this.sides.after;
    if (!gl || !holes || !side) return -1;
    const ratio = canvas.width / canvas.clientWidth;
    const r = Math.round(reach * ratio);
    const n = 2 * r + 1;
    const [px, py] = [Math.round(x * ratio), Math.round(canvas.height - y * ratio)];
    if (!this.net || this.net.n !== n) {
      if (this.net) { gl.deleteFramebuffer(this.net.frame); gl.deleteRenderbuffer(this.net.ink); gl.deleteRenderbuffer(this.net.depth); }
      const [frame, ink, depth] = [gl.createFramebuffer(), gl.createRenderbuffer(), gl.createRenderbuffer()];
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      for (const [b, kind, place] of [[ink, gl.RGBA8, gl.COLOR_ATTACHMENT0], [depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) { gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorage(gl.RENDERBUFFER, kind, n, n); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, place, gl.RENDERBUFFER, b); }
      this.net = { n, frame, ink, depth };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.net.frame);
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(r - px, r - py, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const { eye, view } = this.camera(canvas.width / canvas.height);
    gl.uniformMatrix4fv(this.at.view, false, view);
    gl.uniform3fv(this.at.eye, eye);
    gl.uniform4fv(this.at.slit, this.slab() || [0, 0, 0, 1]);
    gl.uniform1f(this.at.flat_, 1);
    gl.uniform1f(this.at.alpha, 1);
    gl.uniform3f(this.at.color, 0, 0, 0);
    const solid = side.whole ? this.sides.before : side; // only what was scanned hides a hole
    gl.bindVertexArray(solid.solid.vao);
    gl.drawElements(gl.TRIANGLES, solid.made, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(holes.vao);
    holes.spans.forEach(([from, count], i) => { gl.uniform3f(this.at.color, ((i + 1) & 255) / 255, ((i + 1) >> 8) / 255, 0); gl.drawArrays(gl.TRIANGLES, from, count); });
    const seen = new Uint8Array(4 * n * n);
    gl.readPixels(0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, seen);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    let best = -1;
    let off = reach * reach * ratio * ratio;
    for (let i = 0; i < n * n; i++) {
      const id = seen[4 * i] + 256 * seen[4 * i + 1];
      const d = (i % n - r) ** 2 + (Math.floor(i / n) - r) ** 2;
      if (id && d <= off) { off = d; best = id - 1; }
    }
    return best;
  }

  /** What is under this point of the canvas: where on the surface, and which piece. */
  hit(x, y) {
    const [w, h] = [this.canvas.clientWidth, this.canvas.clientHeight];
    const side = this.sides[this.sides.after && x >= this.split * w ? 'after' : 'before'];
    if (!side || !this.size) return null;
    const { eye, right, up, back, f: zoom } = this.camera(w / h);
    const [a, b] = [((2 * x) / w - 1) * (w / h) / zoom, (1 - (2 * y) / h) / zoom];
    const d = [0, 1, 2].map((k) => right[k] * a + up[k] * b - back[k]);
    const { v, f } = side;
    let [near, at] = [Infinity, -1];
    const slab = this.slab();
    for (let t = 0; t < f.length; t += 3) { // Möller and Trumbore's test
      const [i, j, k] = [3 * f[t], 3 * f[t + 1], 3 * f[t + 2]];
      const ax = v[i], ay = v[i + 1], az = v[i + 2];
      const ex = v[j] - ax, ey = v[j + 1] - ay, ez = v[j + 2] - az;
      const gx = v[k] - ax, gy = v[k + 1] - ay, gz = v[k + 2] - az;
      const px = d[1] * gz - d[2] * gy, py = d[2] * gx - d[0] * gz, pz = d[0] * gy - d[1] * gx;
      const det = ex * px + ey * py + ez * pz;
      if (det === 0) continue;
      const sx = eye[0] - ax, sy = eye[1] - ay, sz = eye[2] - az;
      const p = (sx * px + sy * py + sz * pz) / det;
      if (p < 0 || p > 1) continue;
      const qx = sy * ez - sz * ey, qy = sz * ex - sx * ez, qz = sx * ey - sy * ex;
      const q = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
      if (q < 0 || p + q > 1) continue;
      const s = (gx * qx + gy * qy + gz * qz) / det;
      if (s > 0 && s < near && !(slab && eye.reduce((q1, x1, k1) => q1 + (x1 + s * d[k1]) * slab[k1], 0) > slab[3])) { near = s; at = t / 3; }
    }
    return at < 0 ? null : { point: eye.map((x, k) => x + near * d[k]), piece: side.of ? side.of[at] : -1, wall: this.walls && side === this.sides.after ? this.walls.wall[at] : null };
  }

  /** Where a point of the model is on the canvas. */
  spot(p) {
    const [w, h] = [this.canvas.clientWidth, this.canvas.clientHeight];
    const { view: m } = this.camera(w / h);
    const [x, y, , s] = [0, 1, 2, 3].map((r) => m[r] * p[0] + m[r + 4] * p[1] + m[r + 8] * p[2] + m[r + 12]);
    return [((x / s + 1) / 2) * w, ((1 - y / s) / 2) * h];
  }

  /** Lights up one loose piece, or none. */
  mark(piece) {
    const { gl } = this;
    const side = this.sides.after;
    if (this.marked?.piece === piece || (!this.marked && piece < 0)) return;
    if (this.marked) { gl.deleteVertexArray(this.marked.vao); this.marked.buffers.forEach((b) => gl.deleteBuffer(b)); }
    this.marked = null;
    if (piece >= 0 && side?.of) {
      const { v, f, of } = side;
      const at = [];
      for (let t = 0; t < of.length; t++) if (of[t] === piece) for (let k = 0; k < 3; k++) { const a = 3 * f[3 * t + k]; at.push(v[a], v[a + 1], v[a + 2]); }
      this.marked = { piece, ...this.points(new Float32Array(at)) };
    }
    this.draw();
  }

  points(data) {
    const { gl } = this;
    const [vao, b] = [gl.createVertexArray(), gl.createBuffer()];
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    return { vao, buffers: [b], n: data.length / 3 };
  }

  /** Turns to face a hole. */
  face(i) {
    const { center, facing, span } = this.holes.list[i];
    const l = Math.hypot(...facing) || 1;
    const back = facing.map((x) => x / l);
    this.turn = [Math.hypot(back[0], back[1]) > 0.02 ? Math.atan2(back[0], -back[1]) : -0.6, Math.min(1.45, Math.max(-1.45, Math.asin(back[2])))];
    const reach = Math.hypot(...this.size) / 2 || 1;
    this.zoom = Math.min(5, Math.max(1, (0.5 * reach) / span));
    const [a, b] = this.turn;
    const d = center.map((x, k) => x - this.low[k] - this.size[k] / 2);
    const along = (axis) => -d.reduce((s, x, k) => s + x * axis[k], 0) / (reach * 2.4);
    this.shift = [along([Math.cos(a), Math.sin(a), 0]), along([-Math.sin(a) * Math.sin(b), Math.cos(a) * Math.sin(b), Math.cos(b)])];
    this.draw();
  }

  /** A picture of one side, as a JPEG. */
  async shot(side, w, h) {
    const { canvas } = this;
    const keep = [this.lit, this.plane, this.ruler, this.marked, this.walls, this.slit, this.color];
    [this.lit, this.plane, this.ruler, this.marked, this.walls, this.slit, this.color] = [-1, null, [], null, null, null, false]; // a report shows what's new in blue
    this.paint([w, h], side);
    const out = new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.92)); // takes the picture now, and packs it later
    [this.lit, this.plane, this.ruler, this.marked, this.walls, this.slit, this.color] = keep;
    this.paint();
    return { bytes: new Uint8Array(await (await out).arrayBuffer()), w, h };
  }

  home() { this.turn = [-0.6, 0.35]; this.zoom = 1; this.shift = [0, 0]; this.draw(); }

  listen() {
    const c = this.canvas;
    const down = new Map();
    let apart = 0;
    let tap = null;
    let point = null;
    const spot = (e) => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); down.set(e.pointerId, [e.clientX, e.clientY]); apart = 0; tap = down.size === 1 && e.button === 0 && !e.shiftKey ? { x: e.clientX, y: e.clientY, at: e.timeStamp } : null; this.onpoint(-1); });
    for (const x of ['pointerup', 'pointercancel']) c.addEventListener(x, (e) => {
      down.delete(e.pointerId);
      apart = 0;
      if (x === 'pointerup' && tap && !this.still && e.timeStamp - tap.at < 600 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 6) { const at = spot(e); this.ontap(this.measuring || this.walls ? -1 : this.holeAt(...at, e.pointerType === 'mouse' ? 5 : 16), ...at); }
      tap = null;
    });
    c.addEventListener('pointerleave', () => { point = null; this.onpoint(-1); });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointermove', (e) => {
      const was = down.get(e.pointerId);
      if (!was) {
        if (e.pointerType !== 'mouse' || this.still) return;
        if (!point) requestAnimationFrame(() => { if (!point || down.size) { point = null; return; } const [x, y] = point; point = null; this.onpoint(this.measuring || this.walls ? -1 : this.holeAt(x, y, 5), x, y); });
        point = spot(e);
        return;
      }
      const [dx, dy] = [e.clientX - was[0], e.clientY - was[1]];
      down.set(e.pointerId, [e.clientX, e.clientY]);
      if (down.size === 2) {
        const [a, b] = [...down.values()];
        const now = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (apart) this.zoom = Math.min(40, Math.max(0.3, this.zoom * now / apart));
        apart = now;
      }
      if (down.size === 2 || e.buttons === 2 || e.shiftKey) { this.shift[0] += dx / (c.clientHeight * this.zoom * down.size); this.shift[1] -= dy / (c.clientHeight * this.zoom * down.size); } else { this.turn[0] -= dx * 0.008; this.turn[1] = Math.min(1.55, Math.max(-1.55, this.turn[1] + dy * 0.008)); }
      this.draw();
    });
    c.addEventListener('wheel', (e) => { if (this.still) return; e.preventDefault(); this.zoom = Math.min(40, Math.max(0.3, this.zoom * Math.exp(-e.deltaY * 0.0015))); this.draw(); }, { passive: false });
    c.addEventListener('keydown', (e) => {
      const move = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, 0.15], ArrowDown: [0, -0.15] }[e.key];
      if (move) { this.turn[0] += move[0]; this.turn[1] = Math.min(1.55, Math.max(-1.55, this.turn[1] + move[1])); } else if (e.key === '+' || e.key === '=') this.zoom = Math.min(40, this.zoom * 1.2);
      else if (e.key === '-') this.zoom = Math.max(0.3, this.zoom / 1.2);
      else return;
      e.preventDefault();
      this.draw();
    });
  }

  draw() {
    if (!this.gl || this.waiting) return;
    this.waiting = true;
    requestAnimationFrame(() => { this.waiting = false; this.paint(); });
  }

  paint(size, only) {
    const { gl, canvas } = this;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const [w, h] = size || [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0.914, 0.886, 0.839, 1); // --stage in style.css
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    if (!this.size || !w || !h) return;
    const { eye, view } = this.camera(w / h);
    gl.uniformMatrix4fv(this.at.view, false, view);
    gl.uniform3fv(this.at.eye, eye);
    const { before, after } = this.sides;
    const cut = only ? (only === 'before' ? w : 0) : before && after ? Math.round(w * this.split) : after ? 0 : w;
    const slab = this.slab();
    gl.enable(gl.SCISSOR_TEST);
    for (const [side, from, to] of [[before, 0, cut], [after, cut, w]]) {
      if (!side || to <= from) continue;
      gl.scissor(from, 0, to - from, h);
      gl.uniform4fv(this.at.slit, slab || [0, 0, 0, 1]);
      gl.uniform1f(this.at.flat_, 0);
      gl.uniform1f(this.at.alpha, 1);
      gl.bindVertexArray(side.solid.vao);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1, 1);
      const paint = (r, g, b, start, end) => { gl.uniform3f(this.at.color, r, g, b); gl.drawElements(gl.TRIANGLES, end - start, gl.UNSIGNED_INT, 4 * start); };
      if (this.walls && side === after) {
        const { vao, from: at } = this.walls;
        gl.bindVertexArray(vao);
        paint(0.6, 0.05, 0.42, at[0], at[1]); // --thin and --nearly in style.css
        paint(0.96, 0.78, 0.25, at[1], at[2]);
        paint(0.8, 0.785, 0.765, at[2], at[3]);
      } else if (this.color && side.skin) {
        gl.bindVertexArray(side.skin.vao);
        for (const { image, from: start, n } of side.skin.parts) {
          if (image >= 0) gl.bindTexture(gl.TEXTURE_2D, this.pictures[image] || null);
          gl.uniform1i(this.at.kind, image >= 0 ? 2 : 1);
          gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, 4 * start);
        }
        gl.uniform1i(this.at.kind, 0);
      } else {
        paint(0.8, 0.785, 0.765, 0, side.made);
        paint(0.196, 0.408, 0.961, side.made, side.solid.n);
      }
      gl.uniform1f(this.at.flat_, 1);
      gl.uniform3f(this.at.color, 0.85, 0.06, 0.2);
      gl.bindVertexArray(side.rims.vao);
      gl.drawArrays(gl.LINES, 0, side.rims.n);
      if (slab && !side.rims.n) this.cap(side, slab);
    }
    gl.uniform4fv(this.at.slit, [0, 0, 0, 1]);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    if (this.lit >= 0 && this.holes) { // through everything, so that a hole round the back shows too
      gl.disable(gl.DEPTH_TEST);
      gl.uniform3f(this.at.color, 0.125, 0.114, 0.102);
      gl.uniform1f(this.at.alpha, 0.45);
      gl.bindVertexArray(this.holes.vao);
      gl.drawArrays(gl.TRIANGLES, ...this.holes.spans[this.lit]);
      gl.enable(gl.DEPTH_TEST);
    }
    if (this.marked) {
      gl.disable(gl.DEPTH_TEST);
      gl.uniform1f(this.at.flat_, 1);
      gl.uniform3f(this.at.color, 0.77, 0.07, 0.23);
      gl.uniform1f(this.at.alpha, 0.5);
      gl.bindVertexArray(this.marked.vao);
      gl.drawArrays(gl.TRIANGLES, 0, this.marked.n);
      gl.enable(gl.DEPTH_TEST);
    }
    if (this.plane) {
      const { z, low, size: s } = this.plane;
      const pad = 0.12 * Math.max(s[0], s[1]);
      const [x0, y0, x1, y1] = [low[0] - pad, low[1] - pad, low[0] + s[0] + pad, low[1] + s[1] + pad];
      this.sheet ||= (() => { const vao = gl.createVertexArray(); const b = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); return { vao, b }; })();
      gl.bindVertexArray(this.sheet.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.sheet.b);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z]), gl.DYNAMIC_DRAW);
      gl.uniform1f(this.at.flat_, 1);
      gl.uniform3f(this.at.color, 0.125, 0.114, 0.102);
      gl.uniform1f(this.at.alpha, 0.35);
      gl.drawArrays(gl.TRIANGLE_FAN, 0, 4);
      gl.uniform1f(this.at.alpha, 1);
      gl.drawArrays(gl.LINE_LOOP, 0, 4);
    }
    gl.disable(gl.BLEND);
    if (!size) this.onpaint();
  }

  /** The way someone is looking from, level with the ground, unless they look straight down. */
  facing() {
    const [a, b] = this.turn;
    return Math.abs(b) > 1.2 ? [0, 0, Math.sign(b)] : [Math.sin(a), -Math.cos(a), 0];
  }

  /** The cut as a plane: whatever is past it isn't drawn. */
  slab() {
    if (!this.slit || !this.size) return null;
    const { way, deep } = this.slit;
    const mid = this.size.reduce((s, x, k) => s + (this.low[k] + x / 2) * way[k], 0);
    const half = this.size.reduce((s, x, k) => s + Math.abs(x * way[k]) / 2, 0);
    return [...way, mid + half * (1 - 2 * deep)];
  }

  /** Fills in the solid part where the cut goes through a closed model. Looking in
   * through the cut, each place counts the backs and fronts of the surfaces behind it. */
  cap(side, slab) {
    const { gl } = this;
    gl.enable(gl.STENCIL_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.colorMask(false, false, false, false);
    gl.depthMask(false);
    gl.stencilFunc(gl.ALWAYS, 0, 255);
    gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.INCR_WRAP);
    gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.DECR_WRAP);
    gl.bindVertexArray(side.solid.vao);
    gl.drawElements(gl.TRIANGLES, side.solid.n, gl.UNSIGNED_INT, 0);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.stencilFunc(gl.NOTEQUAL, 0, 255);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    const n = slab.slice(0, 3);
    const u = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [-n[1], n[0], 0];
    const w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    const r = Math.hypot(...this.size);
    const mid = this.size.map((x, k) => this.low[k] + x / 2);
    const off = slab[3] - mid.reduce((s, x, k) => s + x * n[k], 0);
    const at = [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([x, y]) => mid.map((m, k) => m + off * n[k] + r * (x * u[k] + y * w[k])));
    this.lid ||= this.points(new Float32Array(12));
    gl.bindVertexArray(this.lid.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lid.buffers[0]);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(at), gl.DYNAMIC_DRAW);
    gl.uniform4fv(this.at.slit, [0, 0, 0, 1]);
    gl.uniform1f(this.at.flat_, 1);
    gl.uniform1f(this.at.alpha, 1);
    gl.uniform3f(this.at.color, 0.93, 0.55, 0.16);
    gl.drawArrays(gl.TRIANGLE_FAN, 0, 4);
    gl.disable(gl.STENCIL_TEST);
    gl.clear(gl.STENCIL_BUFFER_BIT);
  }

  camera(wide) {
    const mid = this.size.map((s, k) => this.low[k] + s / 2);
    const reach = Math.hypot(...this.size) / 2 || 1;
    const far = (reach / Math.sin(0.3)) * Math.max(1, 0.95 / wide) / this.zoom;
    const [a, b] = this.turn;
    const back = [Math.sin(a) * Math.cos(b), -Math.cos(a) * Math.cos(b), Math.sin(b)];
    const right = [Math.cos(a), Math.sin(a), 0];
    const up = [-Math.sin(a) * Math.sin(b), Math.cos(a) * Math.sin(b), Math.cos(b)];
    const s = this.shift.map((x) => x * reach * 2.4);
    const at = mid.map((m, k) => m - right[k] * s[0] - up[k] * s[1]);
    const eye = at.map((m, k) => m + back[k] * far);
    const near = Math.max(far - reach * 3, far / 500);
    const end = far + reach * 3;
    const f = 1 / Math.tan(0.3);
    const row = (d) => -(d[0] * eye[0] + d[1] * eye[1] + d[2] * eye[2]);
    const p = (near + end) / (near - end);
    const q = (2 * near * end) / (near - end);
    const view = new Float32Array(16);
    for (let k = 0; k < 3; k++) { view[4 * k] = right[k] * f / wide; view[4 * k + 1] = up[k] * f; view[4 * k + 2] = back[k] * p; view[4 * k + 3] = -back[k]; }
    view.set([row(right) * f / wide, row(up) * f, row(back) * p + q, -row(back)], 12);
    return { eye, view, right, up, back, f };
  }
}

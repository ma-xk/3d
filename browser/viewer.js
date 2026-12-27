// Draws the scan before and after with the same camera, split by a divider.
const VERTEX = `#version 300 es
uniform mat4 view; in vec3 at; out vec3 where;
void main() { gl_Position = view * vec4(at, 1.0); where = at; }`;
const SOLID = `#version 300 es
precision highp float; uniform vec3 color, eye; uniform float flat_; in vec3 where; out vec4 ink;
void main() {
  if (flat_ > 0.5) { ink = vec4(color, 1.0); return; }
  vec3 n = normalize(cross(dFdx(where), dFdy(where))), e = normalize(eye - where);
  float lit = abs(dot(n, e));
  ink = vec4((gl_FrontFacing ? color : vec3(0.93, 0.55, 0.16)) * (0.34 + 0.72 * lit), 1.0);
}`;

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { antialias: true });
    if (!this.gl) return;
    const gl = this.gl;
    const program = gl.createProgram();
    for (const [type, code] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, SOLID]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, code);
      gl.compileShader(s);
      gl.attachShader(program, s);
    }
    gl.bindAttribLocation(program, 0, 'at');
    gl.linkProgram(program);
    gl.useProgram(program);
    this.at = Object.fromEntries(['view', 'color', 'eye', 'flat_'].map((n) => [n, gl.getUniformLocation(program, n)]));
    gl.enable(gl.DEPTH_TEST);
    this.sides = { before: null, after: null };
    this.split = 0.5;
    this.still = false; // on the home page the wheel scrolls the page instead of zooming
    this.turn = [-0.6, 0.35];
    this.zoom = 1;
    this.shift = [0, 0];
    this.listen();
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  /** f lists the original triangles first; from `made` on, they are new surface. */
  set(side, mesh) {
    const gl = this.gl;
    if (!gl) return;
    if (this.sides[side]) { gl.deleteVertexArray(this.sides[side].solid.vao); gl.deleteVertexArray(this.sides[side].rims.vao); this.sides[side].buffers.forEach((b) => gl.deleteBuffer(b)); }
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
      this.sides[side] = { solid: load(mesh.v, mesh.f), rims: load(mesh.rims), made: mesh.made * 3, buffers };
      this.low = mesh.low;
      this.size = mesh.size;
    }
    this.draw();
  }

  home() { this.turn = [-0.6, 0.35]; this.zoom = 1; this.shift = [0, 0]; this.draw(); }

  listen() {
    const c = this.canvas;
    const down = new Map();
    let apart = 0;
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); down.set(e.pointerId, [e.clientX, e.clientY]); apart = 0; });
    for (const x of ['pointerup', 'pointercancel']) c.addEventListener(x, (e) => { down.delete(e.pointerId); apart = 0; });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointermove', (e) => {
      const was = down.get(e.pointerId);
      if (!was) return;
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

  paint() {
    const { gl, canvas } = this;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * ratio);
    const h = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0.914, 0.886, 0.839, 1); // --stage in style.css
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!this.size || !w || !h) return;
    const { eye, view } = this.camera(w / h);
    gl.uniformMatrix4fv(this.at.view, false, view);
    gl.uniform3fv(this.at.eye, eye);
    const { before, after } = this.sides;
    const cut = before && after ? Math.round(w * this.split) : after ? 0 : w;
    gl.enable(gl.SCISSOR_TEST);
    for (const [side, from, to] of [[before, 0, cut], [after, cut, w]]) {
      if (!side || to <= from) continue;
      gl.scissor(from, 0, to - from, h);
      gl.uniform1f(this.at.flat_, 0);
      gl.bindVertexArray(side.solid.vao);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1, 1);
      gl.uniform3f(this.at.color, 0.8, 0.785, 0.765);
      gl.drawElements(gl.TRIANGLES, side.made, gl.UNSIGNED_INT, 0);
      gl.uniform3f(this.at.color, 0.196, 0.408, 0.961);
      gl.drawElements(gl.TRIANGLES, side.solid.n - side.made, gl.UNSIGNED_INT, side.made * 4);
      gl.uniform1f(this.at.flat_, 1);
      gl.uniform3f(this.at.color, 0.85, 0.06, 0.2);
      gl.bindVertexArray(side.rims.vao);
      gl.drawArrays(gl.LINES, 0, side.rims.n);
    }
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
    return { eye, view };
  }
}

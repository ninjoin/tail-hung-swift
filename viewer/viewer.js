/*
 * Tail-Hung Swift: interactive WebGL2 viewer.
 * Meshes the same parametric model as build.js in the browser and runs the same rigid-body-on-a-thread
 * physics (src/physics.js), so everything you see is computed, not animated by hand.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const GEO = window.THS_geometry, MESHER = window.THS_mesher, MP = window.THS_massprops, PHYS = window.THS_physics;
  const DEG = Math.PI / 180;
  const PLA = 1.24e-3, STEEL = 7.85e-3, TACK = 1.4e-3; // g/mm³
  const DESIGN_BALL = 7.1; // g, one Ø12 mm steel ball
  const TAP = 90; // tap impulse per gram of toy (mm/s), same as the GIF

  function fail(msg) {
    const l = $('loading');
    l.classList.add('err');
    l.style.display = 'flex';
    $('loadMsg').textContent = msg;
    l.querySelector('small').textContent = '';
    window.VIEWER_ERROR = msg;
    console.error(msg);
  }
  if (!GEO || !MESHER || !MP || !PHYS) return fail('Could not load ../src/*.js: keep the viewer folder next to src/.');
  const canvas = $('c');
  const gl = canvas.getContext('webgl2', { antialias: true, stencil: true, alpha: true, premultipliedAlpha: true });
  if (!gl) return fail('Sorry, this viewer needs WebGL 2.');

  // ------------------------------------------------------------------ small vector / matrix helpers
  const V = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    len: (a) => Math.hypot(a[0], a[1], a[2]),
    norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  };
  const mv = (R, v) => [0, 1, 2].map((i) => R[i][0] * v[0] + R[i][1] * v[1] + R[i][2] * v[2]);
  const mtv = (R, v) => [0, 1, 2].map((i) => R[0][i] * v[0] + R[1][i] * v[1] + R[2][i] * v[2]);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rotZ = (a) => [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]];

  // column-major 4x4 with the given basis columns and origin
  const basis = (o, ex, ey, ez) => new Float32Array([ex[0], ex[1], ex[2], 0, ey[0], ey[1], ey[2], 0, ez[0], ez[1], ez[2], 0, o[0], o[1], o[2], 1]);
  const at = (p, s = 1) => basis(p, [s, 0, 0], [0, s, 0], [0, 0, s]);
  /** Unit cylinder (radius 1, z 0..1) stretched from a to b with radius r. */
  function segment(a, b, r) {
    const w = V.sub(b, a), z = V.norm(w);
    const x = V.norm(V.cross(Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], z)), y = V.cross(z, x);
    return basis(a, V.mul(x, r), V.mul(y, r), w);
  }
  function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function mat4mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  }

  // ------------------------------------------------------------------ primitive meshes
  function sphereGeom(seg = 36, rings = 22) {
    const P = [], I = [];
    for (let i = 0; i <= rings; i++) {
      const th = (Math.PI * i) / rings;
      for (let j = 0; j <= seg; j++) {
        const ph = (2 * Math.PI * j) / seg;
        P.push(Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th));
      }
    }
    for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) {
      const a = i * (seg + 1) + j, b = a + seg + 1;
      I.push(a, b, a + 1, a + 1, b, b + 1);
    }
    return { positions: new Float32Array(P), normals: new Float32Array(P), indices: new Uint32Array(I) };
  }
  function cylinderGeom(seg = 28) {
    const P = [], N = [], I = [];
    for (let j = 0; j <= seg; j++) {
      const a = (2 * Math.PI * j) / seg, c = Math.cos(a), s = Math.sin(a);
      P.push(c, s, 0, c, s, 1);
      N.push(c, s, 0, c, s, 0);
    }
    for (let j = 0; j < seg; j++) { const a = 2 * j; I.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    for (const z of [0, 1]) {
      const b = P.length / 3;
      P.push(0, 0, z); N.push(0, 0, z ? 1 : -1);
      for (let j = 0; j <= seg; j++) {
        const a = (2 * Math.PI * j) / seg;
        P.push(Math.cos(a), Math.sin(a), z); N.push(0, 0, z ? 1 : -1);
      }
      for (let j = 0; j < seg; j++) z ? I.push(b, b + 1 + j, b + 2 + j) : I.push(b, b + 2 + j, b + 1 + j);
    }
    return { positions: new Float32Array(P), normals: new Float32Array(N), indices: new Uint32Array(I) };
  }
  function quadGeom(r) {
    return {
      positions: new Float32Array([-r, -r, 0, r, -r, 0, r, r, 0, -r, r, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    };
  }
  /** Smooth vertex normals: area-weighted sum of the face normals around each vertex. */
  function vertexNormals(P, I) {
    const N = new Float32Array(P.length);
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      N[a] += nx; N[a + 1] += ny; N[a + 2] += nz;
      N[b] += nx; N[b + 1] += ny; N[b + 2] += nz;
      N[c] += nx; N[c + 1] += ny; N[c + 2] += nz;
    }
    for (let i = 0; i < N.length; i += 3) {
      const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
      N[i] /= l; N[i + 1] /= l; N[i + 2] /= l;
    }
    return N;
  }

  // ------------------------------------------------------------------ shaders
  const VS = `#version 300 es
  layout(location = 0) in vec3 aPos;
  layout(location = 1) in vec3 aNrm;
  uniform mat4 uVP, uM;
  uniform vec3 uLight;
  uniform bool uFlat;            // squash onto the ground along the light: planar shadow
  out vec3 vW, vN;
  void main() {
    vec4 w = uM * vec4(aPos, 1.0);
    if (uFlat) { w.xy -= w.z * uLight.xy / uLight.z; w.z = 0.2; }
    vW = w.xyz;
    vN = mat3(uM) * aNrm;
    gl_Position = uVP * w;
  }`;
  const FS = `#version 300 es
  precision highp float;
  in vec3 vW, vN;
  uniform vec3 uEye, uLight, uColor, uCenter, uRight, uUp;
  uniform float uAlpha, uSpec, uShine, uFade, uMetal;
  uniform int uKind;             // 0 lit, 1 flat colour, 2 ground grid, 3 centre-of-mass badge, 4 x-ray glass
  out vec4 outColor;
  vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
  vec3 srgb(vec3 c) { return pow(c, vec3(1.0 / 2.2)); }
  float groundFade() { return uFade > 0.0 ? 1.0 - smoothstep(0.42, 1.0, length(vW.xy) / uFade) : 1.0; }
  void main() {
    if (uKind == 1) { outColor = vec4(uColor, uAlpha * groundFade()); return; }
    if (uKind == 2) {
      vec2 a = vW.xy / 20.0, b = vW.xy / 100.0;
      vec2 ga = abs(fract(a - 0.5) - 0.5) / fwidth(a), gb = abs(fract(b - 0.5) - 0.5) / fwidth(b);
      float la = 1.0 - min(min(ga.x, ga.y), 1.0), lb = 1.0 - min(min(gb.x, gb.y), 1.0);
      vec3 c = mix(vec3(0.93, 0.93, 0.92), vec3(0.84, 0.85, 0.86), la * 0.6);
      c = mix(c, vec3(0.75, 0.76, 0.79), lb * 0.75);
      outColor = vec4(c, groundFade());
      return;
    }
    vec3 n = normalize(vN);
    if (!gl_FrontFacing) n = -n;
    vec3 v = normalize(uEye - vW);
    vec3 base = lin(uColor);
    if (uKind == 3) {
      vec3 d = vW - uCenter;
      base = dot(d, uRight) * dot(d, uUp) > 0.0 ? vec3(0.012) : vec3(0.88);
    }
    float ndl = max(dot(n, uLight), 0.0);
    vec3 amb = mix(vec3(0.15, 0.14, 0.13), vec3(0.36, 0.39, 0.45), 0.5 + 0.5 * n.z);
    vec3 col = base * (amb + 1.1 * ndl * vec3(1.0, 0.96, 0.90));
    if (uMetal > 0.0) {
      vec3 r = reflect(-v, n);
      vec3 env = mix(vec3(0.10, 0.10, 0.11), vec3(0.85, 0.88, 0.95), smoothstep(-0.15, 0.35, r.z));
      col = mix(col, env * (0.35 + base), uMetal);
    }
    col += uSpec * pow(max(dot(n, normalize(uLight + v)), 0.0), uShine) * step(0.0, dot(n, uLight));
    col += pow(1.0 - max(dot(n, v), 0.0), 4.0) * 0.06;
    if (uKind == 4) {
      float a = 0.06 + 0.5 * pow(1.0 - abs(dot(n, v)), 2.5);
      outColor = vec4(srgb(col), a * uAlpha);
      return;
    }
    outColor = vec4(srgb(col), uAlpha);
  }`;
  function compile(vs, fs) {
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  function upload(g) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    for (const [loc, data] of [[0, g.positions], [1, g.normals]]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, g.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, count: g.indices.length };
  }

  // let the "Building the swift..." overlay paint before the (blocking) meshing starts
  requestAnimationFrame(() => setTimeout(() => {
    try { init(); } catch (e) { fail('Error: ' + e.message); throw e; }
  }, 30));

  function init() {
    // ---------------------------------------------------------------- model, mesh, mass properties
    const q = new URLSearchParams(location.search);
    const cell = clamp(parseFloat(q.get('h')) || 0.7, 0.35, 2);
    const t0 = performance.now();
    const model = GEO.makeModel(GEO.DEFAULT_PARAMS);
    const mesh = MESHER.surfaceNets(model.sdf, model.bounds, cell, {});
    const pos = mesh.positions instanceof Float32Array ? mesh.positions : new Float32Array(mesh.positions);
    const idx = mesh.indices instanceof Uint32Array ? mesh.indices : new Uint32Array(mesh.indices);
    const pla = MP.meshPart({ positions: pos, indices: idx }, PLA);
    const buildMs = performance.now() - t0;

    const beak = model.params.beak;
    const beakTip = [beak[0] + beak[3], 0, beak[2]];
    const tackAt = [beakTip[0], 0, beakTip[2] - 2]; // same spot as the build's sensitivity table
    const pod = model.pod;

    const DEFAULTS = { balls: true, ballMass: DESIGN_BALL, tack: 0, xray: false, slow: false };
    const state = { ...DEFAULTS, hold: 0, levelR: null };
    const steelRadius = (m) => Math.cbrt((3 * m) / (4 * Math.PI * STEEL));
    /** Balls of a what-if mass: a steel ball of that mass (capped at the Ø12 mm pocket size) resting in the pocket. */
    function ballSet(m) {
      const r = Math.min(steelRadius(m), model.balls[0].radius);
      return model.balls.map((b) => ({ r, c: [b.center[0], b.center[1], pod.z - (pod.pocketRadius - r)] }));
    }
    const tackRadius = (m) => Math.cbrt((3 * m) / (4 * Math.PI * TACK));
    function computeBody() {
      const parts = [pla];
      if (state.balls) {
        for (const b of ballSet(state.ballMass)) {
          const p = MP.spherePart(b.c, b.r, 1), s = state.ballMass / p.mass;
          parts.push({ ...p, mass: state.ballMass, S: p.S.map((r) => r.map((v) => v * s)) });
        }
      }
      if (state.tack > 0) parts.push(MP.spherePart(tackAt, tackRadius(state.tack), TACK));
      const all = MP.combine(parts);
      return {
        mass: all.mass, com: all.com, pivot: model.pivot,
        inertiaCom: MP.inertiaAbout(all.mass, all.com, all.S, all.com),
        inertiaPivot: MP.inertiaAbout(all.mass, all.com, all.S, model.pivot),
      };
    }
    let body = computeBody();

    // ---------------------------------------------------------------- scene and simulation
    const ANCHOR = [0, 0, 205], THREAD = 85, ARM_Z = 211, GROUND_R = 760;
    const POST = [20, -147]; // 148 mm from the thread: the wingtips sweep a circle of radius ~103 mm
    const LIGHT = V.norm([0.5, 0.14, 0.86]);
    const sim = PHYS.createSimulation(body, {
      anchor: ANCHOR, threadLength: THREAD, linearDrag: 0.5, angularDrag: 0.5,
      R0: MP.hangingPose(body.com, model.pivot).R,
    });
    const CAM0 = { az: 50, el: 24, dist: 420, target: [0, 0, 116], fov: 34 };
    const cam = { ...CAM0, target: CAM0.target.slice() };

    const prog = compile(VS, FS);
    const U = {};
    for (const n of ['uVP', 'uM', 'uLight', 'uFlat', 'uEye', 'uColor', 'uCenter', 'uRight', 'uUp', 'uAlpha', 'uSpec', 'uShine', 'uFade', 'uMetal', 'uKind']) U[n] = gl.getUniformLocation(prog, n);
    const G = {
      body: upload({ positions: pos, normals: vertexNormals(pos, idx), indices: idx }),
      sphere: upload(sphereGeom()), cyl: upload(cylinderGeom()), ground: upload(quadGeom(GROUND_R)),
    };
    // a slim steel-rod stand on a small wooden base
    const M = {
      base: basis([POST[0], POST[1], 0], [42, 0, 0], [0, 42, 0], [0, 0, 10]),
      post: segment([POST[0], POST[1], 10], [POST[0], POST[1], ARM_Z], 3),
      elbow: at([POST[0], POST[1], ARM_Z], 3),
      arm: segment([POST[0], POST[1], ARM_Z], [0, 0, ARM_Z], 3),
      tip: at([0, 0, ARM_Z], 3),
      hook: segment(ANCHOR, [0, 0, ARM_Z], 1.1),
      eye: at(ANCHOR, 1.9),
      ground: at([0, 0, 0]),
    };
    const LOOK = {
      body: { color: [0.45, 0.53, 0.69], spec: 0.32, shine: 38 },
      stand: { color: [0.58, 0.59, 0.62], spec: 0.7, shine: 70, metal: 0.45 },
      base: { color: [0.62, 0.50, 0.38], spec: 0.15, shine: 24 },
      brass: { color: [0.80, 0.64, 0.33], spec: 0.6, shine: 60, metal: 0.35 },
      thread: { color: [0.16, 0.16, 0.18], spec: 0.1, shine: 10 },
      steel: { color: [0.62, 0.63, 0.66], spec: 1.0, shine: 120, metal: 0.75 },
      tack: { color: [0.45, 0.68, 0.93], spec: 0.15, shine: 14 },
      red: { color: [0.86, 0.17, 0.12], spec: 0.3, shine: 30 },
      shadow: { kind: 1, flat: true, color: [0.11, 0.12, 0.15], alpha: 0.2, fade: GROUND_R },
    };

    function drawMesh(m, Mx, o) {
      gl.uniformMatrix4fv(U.uM, false, Mx);
      gl.uniform3fv(U.uColor, o.color || [1, 1, 1]);
      gl.uniform1f(U.uAlpha, o.alpha ?? 1);
      gl.uniform1f(U.uSpec, o.spec ?? 0.25);
      gl.uniform1f(U.uShine, o.shine ?? 40);
      gl.uniform1f(U.uMetal, o.metal ?? 0);
      gl.uniform1f(U.uFade, o.fade ?? 0);
      gl.uniform1i(U.uKind, o.kind ?? 0);
      gl.uniform1i(U.uFlat, o.flat ? 1 : 0);
      gl.bindVertexArray(m.vao);
      gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
    }
    function resize(cv) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(cv.clientWidth * dpr)), h = Math.max(1, Math.round(cv.clientHeight * dpr));
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      return dpr;
    }
    function camera() {
      const aspect = (canvas.clientWidth || 1) / (canvas.clientHeight || 1);
      let fovy = cam.fov * DEG;
      if (aspect < 1.25) fovy = 2 * Math.atan((Math.tan(fovy / 2) * 1.25) / aspect); // keep the wingspan in view on tall screens
      const a = cam.az * DEG, e = cam.el * DEG;
      const eye = V.add(cam.target, V.mul([Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)], cam.dist));
      const f = V.norm(V.sub(cam.target, eye)), right = V.norm(V.cross(f, [0, 0, 1])), up = V.cross(right, f);
      return { eye, f, right, up, aspect, fovy, tanY: Math.tan(fovy / 2) };
    }
    const world = (P, p) => V.add(mv(P.R, p), P.origin);
    const bodyMatrix = (P) => basis(P.origin, [P.R[0][0], P.R[1][0], P.R[2][0]], [P.R[0][1], P.R[1][1], P.R[2][1]], [P.R[0][2], P.R[1][2], P.R[2][2]]);
    let flash = null; // { p: body-frame point, t: ms }

    function render(P, now) {
      resize(canvas);
      const C = camera();
      const view = new Float32Array([C.right[0], C.up[0], -C.f[0], 0, C.right[1], C.up[1], -C.f[1], 0, C.right[2], C.up[2], -C.f[2], 0,
        -V.dot(C.right, C.eye), -V.dot(C.up, C.eye), V.dot(C.f, C.eye), 1]);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clearStencil(0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      gl.useProgram(prog);
      gl.uniformMatrix4fv(U.uVP, false, mat4mul(perspective(C.fovy, C.aspect, 10, 6000), view));
      gl.uniform3fv(U.uEye, C.eye);
      gl.uniform3fv(U.uLight, LIGHT);
      gl.uniform3fv(U.uRight, C.right);
      gl.uniform3fv(U.uUp, C.up);
      gl.uniform3fv(U.uCenter, P.com);
      const Mb = bodyMatrix(P);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      // ground (fades out into the page background; blending keeps the canvas premultiplied)
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.CULL_FACE);
      gl.depthMask(true);
      drawMesh(G.ground, M.ground, { kind: 2, fade: GROUND_R });
      // planar shadows, each pixel darkened once (stencil)
      gl.depthMask(false);
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(gl.EQUAL, 0, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
      drawMesh(G.body, Mb, LOOK.shadow);
      drawMesh(G.cyl, M.post, LOOK.shadow);
      drawMesh(G.cyl, M.arm, LOOK.shadow);
      gl.disable(gl.STENCIL_TEST);
      // opaque
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.enable(gl.CULL_FACE);
      drawMesh(G.cyl, M.base, LOOK.base);
      drawMesh(G.cyl, M.post, LOOK.stand);
      drawMesh(G.sphere, M.elbow, LOOK.stand);
      drawMesh(G.cyl, M.arm, LOOK.stand);
      drawMesh(G.sphere, M.tip, LOOK.stand);
      drawMesh(G.cyl, M.hook, LOOK.brass);
      drawMesh(G.sphere, M.eye, LOOK.brass);
      drawMesh(G.cyl, segment(ANCHOR, P.pivot, 0.32), LOOK.thread);
      if (!state.xray) drawMesh(G.body, Mb, LOOK.body);
      if (state.tack > 0) drawMesh(G.sphere, at(world(P, tackAt), tackRadius(state.tack)), LOOK.tack);
      if (state.xray) {
        if (state.balls) for (const b of ballSet(state.ballMass)) drawMesh(G.sphere, at(world(P, b.c), b.r), LOOK.steel);
        drawMesh(G.sphere, at(P.com, 3.4), { kind: 3, spec: 0.4, shine: 50 });
        drawMesh(G.sphere, at(P.pivot, 1.5), LOOK.red);
        for (let i = 0; i < 9; i++) {
          const z0 = P.pivot[2] - 1.5 - i * 4;
          drawMesh(G.cyl, segment([P.pivot[0], P.pivot[1], z0], [P.pivot[0], P.pivot[1], z0 - 2.4], 0.35), LOOK.red);
        }
      }
      // translucent
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      if (state.xray) {
        gl.disable(gl.CULL_FACE);
        drawMesh(G.body, Mb, { ...LOOK.body, kind: 4, color: [0.55, 0.64, 0.82] });
        gl.enable(gl.CULL_FACE);
      }
      if (flash) {
        const age = (now - flash.t) / 450;
        if (age >= 1) flash = null;
        else drawMesh(G.sphere, at(world(P, flash.p), 2 + 7 * age), { color: [1, 0.55, 0.1], alpha: 0.65 * (1 - age), spec: 0 });
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    // ---------------------------------------------------------------- picking (ray vs. body triangles)
    const bmin = model.bounds.min, bmax = model.bounds.max;
    const bc = V.mul(V.add(bmin, bmax), 0.5), br = V.len(V.sub(bmax, bmin)) / 2;
    function cameraRay(cx, cy) {
      const r = canvas.getBoundingClientRect(), C = camera();
      const nx = ((cx - r.left) / r.width) * 2 - 1, ny = 1 - ((cy - r.top) / r.height) * 2;
      const d = V.norm(V.add(C.f, V.add(V.mul(C.right, nx * C.tanY * C.aspect), V.mul(C.up, ny * C.tanY))));
      return { o: C.eye, d };
    }
    function pick(ray) {
      const P = sim.pose();
      const o = mtv(P.R, V.sub(ray.o, P.origin)), d = mtv(P.R, ray.d);
      const oc = V.sub(o, bc), b = V.dot(oc, d);
      if (b * b - (V.dot(oc, oc) - br * br) < 0) return null; // misses the bounding sphere
      let best = Infinity;
      for (let t = 0; t < idx.length; t += 3) { // Möller–Trumbore, two-sided
        const a = idx[t] * 3, b1 = idx[t + 1] * 3, c = idx[t + 2] * 3;
        const e1x = pos[b1] - pos[a], e1y = pos[b1 + 1] - pos[a + 1], e1z = pos[b1 + 2] - pos[a + 2];
        const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
        const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-12 && det < 1e-12) continue;
        const inv = 1 / det, tx = o[0] - pos[a], ty = o[1] - pos[a + 1], tz = o[2] - pos[a + 2];
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (dist > 0 && dist < best) best = dist;
      }
      return best < Infinity ? { dist: best, p: V.add(o, V.mul(d, best)) } : null;
    }

    // ---------------------------------------------------------------- actions
    const touch = window.matchMedia('(pointer: coarse)').matches;
    if (touch) $('hint').textContent = 'Drag to orbit · pinch to zoom · tap the bird to flick it';
    if (window.matchMedia('(max-width: 580px)').matches) $('ctrlBox').open = false;
    const HINT = $('hint').textContent;
    let toastTimer = 0;
    function toast(msg, ms = 3200) {
      const h = $('hint');
      h.textContent = msg;
      h.classList.add('toast');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { h.textContent = HINT; h.classList.remove('toast'); }, ms);
    }
    let rest = null, modes = null;
    function bodyChanged() {
      body = computeBody();
      sim.setBody(body);
      rest = MP.hangingPose(body.com, model.pivot);
      modes = MP.rockingModes(body, model.pivot).modes;
      syncUI();
    }
    function flick(cx, cy) {
      const ray = cameraRay(cx, cy), hit = pick(ray);
      if (!hit) return toast('Click on the bird itself to flick it', 1800);
      sim.poke(hit.p, V.mul(ray.d, body.mass * TAP));
      flash = { p: hit.p, t: performance.now() };
    }
    const actions = {
      tap() {
        sim.poke(beakTip, [0, 0, -body.mass * TAP]);
        flash = { p: beakTip, t: performance.now() };
      },
      spin() { // a pure couple on the two pearls: about half a turn per second around the thread
        const P = sim.pose(), R = P.R, I = body.inertiaCom;
        let Izz = 0;
        for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) Izz += R[2][j] * I[j][k] * R[2][k];
        const a = mv(R, model.balls[0].center), b = mv(R, model.balls[1].center);
        const L = Math.hypot(a[0] - b[0], a[1] - b[1]), t = [-(a[1] - b[1]) / L, (a[0] - b[0]) / L, 0];
        const J = (Math.PI * Izz) / L;
        sim.poke(model.balls[0].center, V.mul(t, J));
        sim.poke(model.balls[1].center, V.mul(t, -J));
      },
      level() {
        state.levelR = rotZ(sim.pose().headingDeg * DEG);
        state.hold = 0.8;
        toast('Holding it level…', 900);
      },
      balls(on = !state.balls) {
        state.balls = on;
        bodyChanged();
        toast(on ? 'Balls back in: the centre of mass returns under the thread, so it flies level again.'
          : 'Balls out: the centre of mass is now far ahead of the thread, so the nose drops.');
      },
      xray(on = !state.xray) { state.xray = on; syncUI(); },
      slow(on = !state.slow) { state.slow = on; syncUI(); },
      reset() {
        Object.assign(state, DEFAULTS, { hold: 0 });
        Object.assign(cam, CAM0, { target: CAM0.target.slice() });
        bodyChanged();
        sim.reset(rest.R);
        trace.length = 0;
      },
    };

    // ---------------------------------------------------------------- UI
    const fmtDeg = (v) => (v < -0.05 ? '−' : '+') + Math.abs(v).toFixed(1) + '°';
    function syncUI() {
      $('cBalls').checked = state.balls;
      $('cXray').checked = state.xray;
      $('cSlow').checked = state.slow;
      $('sBall').value = state.ballMass;
      $('sBall').disabled = !state.balls;
      $('sTack').value = state.tack;
      $('legend').classList.toggle('on', state.xray);
      $('vBall').textContent = state.ballMass.toFixed(1) + ' g';
      const d = 2 * steelRadius(state.ballMass);
      $('vBallNote').textContent = Math.abs(state.ballMass - DESIGN_BALL) < 0.05 ? 'Ø12 mm steel ball, as designed'
        : d <= 12.05 ? `what-if: a Ø${d.toFixed(1)} mm steel ball` : 'what-if: denser than steel (e.g. tungsten)';
      $('vTack').textContent = state.tack.toFixed(2) + ' g';
      $('oRest').textContent = fmtDeg(rest.pitchDeg) + (Math.abs(rest.rollDeg) > 0.05 ? ` / roll ${fmtDeg(rest.rollDeg)}` : '');
      $('oDepth').textContent = rest.depth.toFixed(1) + ' mm';
      $('oMass').textContent = body.mass.toFixed(1) + ' g';
      const per = (k) => (modes.find((m) => m.kind === k) || modes[0]).period.toFixed(2);
      $('oPer').textContent = `${per('pitch')} / ${per('roll')} s`;
    }
    $('bTap').onclick = () => actions.tap();
    $('bSpin').onclick = () => actions.spin();
    $('bLevel').onclick = () => actions.level();
    $('bReset').onclick = () => actions.reset();
    $('cBalls').onchange = (e) => actions.balls(e.target.checked);
    $('cXray').onchange = (e) => actions.xray(e.target.checked);
    $('cSlow').onchange = (e) => actions.slow(e.target.checked);
    $('sBall').oninput = (e) => { state.ballMass = +e.target.value; bodyChanged(); };
    $('sTack').oninput = (e) => { state.tack = +e.target.value; bodyChanged(); };
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const f = { t: actions.tap, s: actions.spin, l: actions.level, b: () => actions.balls(), x: () => actions.xray(), m: () => actions.slow(), r: actions.reset }[e.key.toLowerCase()];
      if (f) { f(); e.preventDefault(); }
    });

    // orbit (drag), zoom (wheel / pinch), click to flick, pointer cursor over the bird
    const ptrs = new Map();
    let press = null, pinch = null, hoverAt = null;
    const pinchDist = () => { const [a, b] = [...ptrs.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
    canvas.addEventListener('pointerdown', (e) => {
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic or already-released pointer */ }
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 1) press = { t: performance.now(), moved: 0 };
      else { press = null; pinch = { d: pinchDist(), dist: cam.dist }; }
      canvas.classList.add('drag');
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = ptrs.get(e.pointerId);
      if (!p) { hoverAt = [e.clientX, e.clientY]; return; }
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (ptrs.size === 1) {
        cam.az -= dx * 0.35;
        cam.el = clamp(cam.el + dy * 0.3, -4, 85);
        if (press) press.moved += Math.abs(dx) + Math.abs(dy);
      } else if (ptrs.size === 2 && pinch) cam.dist = clamp((pinch.dist * pinch.d) / pinchDist(), 140, 1600);
    });
    const release = (e, click) => {
      if (!ptrs.delete(e.pointerId)) return;
      if (ptrs.size < 2) pinch = null;
      if (ptrs.size === 0) {
        canvas.classList.remove('drag');
        if (click && press && press.moved < 6 && performance.now() - press.t < 600) flick(e.clientX, e.clientY);
        press = null;
      }
    };
    canvas.addEventListener('pointerup', (e) => release(e, true));
    canvas.addEventListener('pointercancel', (e) => release(e, false));
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.0012), 140, 1600); }, { passive: false });

    // pitch trace of the last 10 s
    const spark = $('spark'), sx = spark.getContext('2d');
    const trace = [];
    function drawSpark(now) {
      const dpr = resize(spark), W = spark.width, H = spark.height;
      const lo = -75, hi = 30, y = (deg) => ((hi - deg) / (hi - lo)) * H, span = 10;
      sx.clearRect(0, 0, W, H);
      sx.font = `${10 * dpr}px system-ui, sans-serif`;
      sx.lineWidth = dpr;
      sx.strokeStyle = '#c8cbd1';
      sx.beginPath(); sx.moveTo(0, y(0)); sx.lineTo(W, y(0)); sx.stroke();
      sx.fillStyle = '#8a8f99';
      sx.fillText('level', 2 * dpr, y(0) - 3 * dpr);
      sx.fillText('pitch over the last 10 s (+ = nose up)', 2 * dpr, H - 3 * dpr);
      sx.setLineDash([4 * dpr, 3 * dpr]);
      sx.strokeStyle = '#7f9bd6';
      sx.beginPath(); sx.moveTo(0, y(rest.pitchDeg)); sx.lineTo(W, y(rest.pitchDeg)); sx.stroke();
      sx.setLineDash([]);
      sx.strokeStyle = '#2f4f95';
      sx.lineWidth = 1.6 * dpr;
      sx.beginPath();
      trace.forEach(([t, p], i) => {
        const X = W - ((now - t) / span) * W, Y = clamp(y(p), 0, H);
        i ? sx.lineTo(X, Y) : sx.moveTo(X, Y);
      });
      sx.stroke();
    }

    // ---------------------------------------------------------------- main loop
    rest = MP.hangingPose(body.com, model.pivot);
    modes = MP.rockingModes(body, model.pivot).modes;
    syncUI();
    $('stats').textContent = `${(idx.length / 3).toLocaleString('en')} triangles, meshed here in ${(buildMs / 1000).toFixed(1)} s ` +
      `(${cell} mm cells; the STL uses 0.32 mm, so numbers may differ by ~0.1°).`;
    $('loading').style.display = 'none';
    let last = performance.now(), clock = 0, lastUi = 0;
    function frame(now) {
      const real = clamp((now - last) / 1000, 0, 0.05), dt = real * (state.slow ? 0.25 : 1);
      last = now;
      if (state.hold > 0) {
        state.hold -= real;
        sim.reset(state.levelR);
        if (state.hold <= 0) toast('Let go!', 1200);
      } else if (dt > 0) sim.advance(dt, 2e-4);
      clock += dt;
      const P = sim.pose();
      trace.push([clock, P.pitchDeg]);
      while (trace.length && trace[0][0] < clock - 10.5) trace.shift();
      if (hoverAt && !ptrs.size) {
        canvas.classList.toggle('over', !!pick(cameraRay(hoverAt[0], hoverAt[1])));
        hoverAt = null;
      }
      render(P, now);
      if (now - lastUi > 66) {
        lastUi = now;
        $('oPitch').textContent = fmtDeg(P.pitchDeg);
        $('oRoll').textContent = fmtDeg(P.rollDeg);
        drawSpark(clock);
      }
      window.READY = true;
      requestAnimationFrame(frame);
    }
    window.SWIFT = { sim, state, model, actions, cam, pick, cameraRay, get body() { return body; }, get rest() { return rest; } };
    requestAnimationFrame(frame);
  }
})();

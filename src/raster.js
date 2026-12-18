'use strict';
/*
 * Small dependency-free software renderer used for the stills and the GIF:
 * z-buffer rasterisation into a G-buffer (perspective-correct barycentrics), deferred
 * Blinn-Phong shading with hemisphere ambient, an orthographic shadow map with Poisson PCF,
 * a fading "studio" floor, filmic tone mapping and supersampled anti-aliasing.
 */

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

function basis(eye, target, up = [0, 0, 1]) {
  const f = normalize(sub(target, eye));
  let r = cross(f, up);
  if (Math.hypot(r[0], r[1], r[2]) < 1e-6) r = cross(f, [0, 1, 0]);
  r = normalize(r);
  return { eye, f, r, u: cross(r, f) };
}

/** Per-vertex area-weighted normals. */
function computeNormals(pos, idx) {
  const n = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    n[a] += nx; n[a + 1] += ny; n[a + 2] += nz;
    n[b] += nx; n[b + 1] += ny; n[b + 2] += nz;
    n[c] += nx; n[c + 1] += ny; n[c + 2] += nz;
  }
  for (let q = 0; q < n.length; q += 3) {
    const l = Math.hypot(n[q], n[q + 1], n[q + 2]) || 1;
    n[q] /= l; n[q + 1] /= l; n[q + 2] /= l;
  }
  return n;
}

/** Rigidly transform a mesh: p' = R p + t (R: 3x3 row-major nested array). */
function transformMesh(mesh, R, t = [0, 0, 0]) {
  const p = mesh.positions, n = mesh.normals || computeNormals(mesh.positions, mesh.indices);
  const P = new Float32Array(p.length), N = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2], a = n[i], b = n[i + 1], c = n[i + 2];
    for (let r = 0; r < 3; r++) {
      P[i + r] = R[r][0] * x + R[r][1] * y + R[r][2] * z + t[r];
      N[i + r] = R[r][0] * a + R[r][1] * b + R[r][2] * c;
    }
  }
  return { ...mesh, positions: P, normals: N };
}

// ---- simple primitive meshes (for the stand, thread, markers) ----
function cylinderMesh(a, b, radius, segs = 24, caps = true) {
  const axis = sub(b, a), L = Math.hypot(...axis), w = normalize(axis);
  let u = cross(w, Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
  u = normalize(u);
  const v = cross(w, u);
  const pos = [], idx = [], nrm = [];
  for (let k = 0; k < 2; k++) {
    const c = k ? b : a;
    for (let i = 0; i < segs; i++) {
      const th = (2 * Math.PI * i) / segs, cs = Math.cos(th), sn = Math.sin(th);
      const d = [u[0] * cs + v[0] * sn, u[1] * cs + v[1] * sn, u[2] * cs + v[2] * sn];
      pos.push(c[0] + d[0] * radius, c[1] + d[1] * radius, c[2] + d[2] * radius);
      nrm.push(...d);
    }
  }
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    idx.push(i, j, segs + j, i, segs + j, segs + i);
  }
  if (caps) {
    for (const [k, c, s] of [[0, a, -1], [1, b, 1]]) {
      const base = pos.length / 3;
      for (let i = 0; i < segs; i++) {
        pos.push(pos[(k * segs + i) * 3], pos[(k * segs + i) * 3 + 1], pos[(k * segs + i) * 3 + 2]);
        nrm.push(w[0] * s, w[1] * s, w[2] * s);
      }
      const ci = pos.length / 3;
      pos.push(...c);
      nrm.push(w[0] * s, w[1] * s, w[2] * s);
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        if (s > 0) idx.push(base + i, base + j, ci); else idx.push(base + j, base + i, ci);
      }
    }
  }
  void L;
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), normals: Float32Array.from(nrm) };
}
function sphereMesh(c, r, nu = 32, nv = 16) {
  const pos = [], idx = [], nrm = [];
  for (let j = 0; j <= nv; j++) {
    const th = (Math.PI * j) / nv;
    for (let i = 0; i <= nu; i++) {
      const ph = (2 * Math.PI * i) / nu;
      const d = [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)];
      pos.push(c[0] + r * d[0], c[1] + r * d[1], c[2] + r * d[2]);
      nrm.push(...d);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, b = a + nu + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), normals: Float32Array.from(nrm) };
}
function boxMesh(min, max) {
  const [x0, y0, z0] = min, [x1, y1, z1] = max;
  const faces = [
    [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [0, 0, -1]],
    [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]],
    [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]],
    [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0]],
    [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]],
    [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0]],
  ];
  const pos = [], idx = [], nrm = [];
  for (const f of faces) {
    const b = pos.length / 3;
    for (let i = 0; i < 4; i++) { pos.push(...f[i]); nrm.push(...f[4]); }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), normals: Float32Array.from(nrm) };
}

/** Subdivided horizontal plane facing +z (fine cells, so the near-plane triangle rejection only drops cells behind the camera). */
function gridMesh(min, max, z, n = 36) {
  const pos = [], idx = [], nrm = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      pos.push(min[0] + ((max[0] - min[0]) * i) / n, min[1] + ((max[1] - min[1]) * j) / n, z);
      nrm.push(0, 0, 1);
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      idx.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
    }
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), normals: Float32Array.from(nrm) };
}

// Poisson-ish disk (golden angle spiral) for PCF
const PCF = [];
for (let i = 0; i < 20; i++) {
  const r = Math.sqrt((i + 0.5) / 20), a = i * 2.39996323;
  PCF.push([r * Math.cos(a), r * Math.sin(a)]);
}

/**
 * Rasterise all meshes for a view. Writes nearest depth, mesh id, triangle id and
 * perspective-correct barycentrics (b1, b2). `proj(p)` must return [sx, sy, depth].
 */
function rasterizeAll(meshes, W, H, cam, persp, focal, buf, depthOnly = false, cullBack = true) {
  const { depth, meshId, triId, b1, b2 } = buf;
  const ex = cam.eye[0], ey = cam.eye[1], ez = cam.eye[2];
  const [rx, ry, rz] = cam.r, [ux, uy, uz] = cam.u, [fx, fy, fz] = cam.f;
  const cx0 = W / 2, cy0 = H / 2;
  for (let mi = 0; mi < meshes.length; mi++) {
    const m = meshes[mi];
    if (depthOnly && m.castShadow === false) continue;
    const p = m.positions, idx = m.indices, nv = p.length / 3;
    const SX = new Float32Array(nv), SY = new Float32Array(nv), SZ = new Float32Array(nv);
    for (let v = 0; v < nv; v++) {
      const dx = p[v * 3] - ex, dy = p[v * 3 + 1] - ey, dz = p[v * 3 + 2] - ez;
      const xv = dx * rx + dy * ry + dz * rz, yv = dx * ux + dy * uy + dz * uz, zv = dx * fx + dy * fy + dz * fz;
      if (persp) { SX[v] = cx0 + (xv / zv) * focal; SY[v] = cy0 - (yv / zv) * focal; }
      else { SX[v] = cx0 + xv * focal; SY[v] = cy0 - yv * focal; }
      SZ[v] = zv;
    }
    const cull = cullBack && m.doubleSided !== true;
    for (let t = 0, tn = idx.length / 3; t < tn; t++) {
      const i0 = idx[t * 3], i1 = idx[t * 3 + 1], i2 = idx[t * 3 + 2];
      const z0 = SZ[i0], z1 = SZ[i1], z2 = SZ[i2];
      if (persp && (z0 < 1e-3 || z1 < 1e-3 || z2 < 1e-3)) continue;
      const x0 = SX[i0], y0 = SY[i0], x1 = SX[i1], y1 = SY[i1], x2 = SX[i2], y2 = SY[i2];
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (area === 0) continue;
      if (cull && area > 0) continue; // outward CCW triangles project clockwise (y down) when front-facing
      let minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
      let minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
      if (minX > maxX || minY > maxY) continue;
      const inv = 1 / area;
      const iz0 = 1 / z0, iz1 = 1 / z1, iz2 = 1 / z2;
      for (let py = minY; py <= maxY; py++) {
        const cy = py + 0.5;
        let row = py * W;
        for (let px = minX; px <= maxX; px++) {
          const cx = px + 0.5;
          const w0 = ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) * inv;
          if (w0 < 0) continue;
          const w1 = ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) * inv;
          if (w1 < 0) continue;
          const w2 = 1 - w0 - w1;
          if (w2 < 0) continue;
          let z;
          if (persp) z = 1 / (w0 * iz0 + w1 * iz1 + w2 * iz2);
          else z = w0 * z0 + w1 * z1 + w2 * z2;
          const k = row + px;
          if (z < depth[k]) {
            depth[k] = z;
            if (!depthOnly) {
              meshId[k] = mi;
              triId[k] = t;
              if (persp) { b1[k] = w1 * iz1 * z; b2[k] = w2 * iz2 * z; }
              else { b1[k] = w1; b2[k] = w2; }
            }
          }
        }
      }
    }
  }
}

/**
 * Render a scene.
 * opts: { width, height, ss, camera: {eye, target, up, fov | ortho}, light: {dir, color, fill, fillDir,
 *         sky, ground, shadowSize, exposure}, background: (u, v) => [r, g, b] (linear), floor: {...} }
 * Meshes: { positions, indices, normals?, color: [r,g,b] linear, spec, shininess, rim, castShadow,
 *           receiveShadow, softness (PCF radius in texels), doubleSided, fade: {center, r0, r1} }
 */
function render(meshes, opts) {
  const ss = opts.ss || 2;
  const W = opts.width * ss, H = opts.height * ss;
  const cam = basis(opts.camera.eye, opts.camera.target, opts.camera.up || [0, 0, 1]);
  const persp = !opts.camera.ortho;
  const focal = persp ? H / 2 / Math.tan((opts.camera.fov * Math.PI) / 360) : H / 2 / opts.camera.ortho;
  for (const m of meshes) if (!m.normals) m.normals = computeNormals(m.positions, m.indices);

  const L = normalize(opts.light.dir);
  const keyColor = opts.light.color || [1, 0.97, 0.92];
  const fillDir = normalize(opts.light.fillDir || [-L[0], -L[1], 0.4]);
  const fillColor = opts.light.fill || [0.18, 0.2, 0.24];
  const sky = opts.light.sky || [0.42, 0.46, 0.52];
  const ground = opts.light.ground || [0.2, 0.18, 0.16];

  // ---- shadow map
  const S = opts.light.shadowSize || 2048;
  let cmin = [Infinity, Infinity, Infinity], cmax = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) {
    if (m.castShadow === false) continue;
    const p = m.positions;
    for (let i = 0; i < p.length; i += 3) for (let a = 0; a < 3; a++) { cmin[a] = Math.min(cmin[a], p[i + a]); cmax[a] = Math.max(cmax[a], p[i + a]); }
  }
  const C = [(cmin[0] + cmax[0]) / 2, (cmin[1] + cmax[1]) / 2, (cmin[2] + cmax[2]) / 2];
  const R = Math.hypot(cmax[0] - cmin[0], cmax[1] - cmin[1], cmax[2] - cmin[2]) / 2 * 1.02 + 1;
  const lcam = basis([C[0] + L[0] * R * 3, C[1] + L[1] * R * 3, C[2] + L[2] * R * 3], C, Math.abs(L[2]) > 0.95 ? [0, 1, 0] : [0, 0, 1]);
  const sbuf = { depth: new Float32Array(S * S).fill(Infinity) };
  const sFocal = S / 2 / R;
  rasterizeAll(meshes, S, S, lcam, false, sFocal, sbuf, true, false);
  const texel = 1 / sFocal;
  const sdep = sbuf.depth;
  function shadowAt(P, N, soft, jitter) {
    const off = 1.5 * texel;
    const qx = P[0] + N[0] * off - lcam.eye[0], qy = P[1] + N[1] * off - lcam.eye[1], qz = P[2] + N[2] * off - lcam.eye[2];
    const u = S / 2 + (qx * lcam.r[0] + qy * lcam.r[1] + qz * lcam.r[2]) * sFocal;
    const v = S / 2 - (qx * lcam.u[0] + qy * lcam.u[1] + qz * lcam.u[2]) * sFocal;
    const d = qx * lcam.f[0] + qy * lcam.f[1] + qz * lcam.f[2] - 0.6 * texel;
    let lit = 0;
    const ca = Math.cos(jitter), sa = Math.sin(jitter);
    for (let i = 0; i < PCF.length; i++) {
      const ox = (PCF[i][0] * ca - PCF[i][1] * sa) * soft, oy = (PCF[i][0] * sa + PCF[i][1] * ca) * soft;
      const tx = Math.floor(u + ox), ty = Math.floor(v + oy);
      if (tx < 0 || ty < 0 || tx >= S || ty >= S) { lit++; continue; }
      if (sdep[ty * S + tx] >= d) lit++;
    }
    return lit / PCF.length;
  }

  // ---- camera G-buffer
  const N = W * H;
  const gb = { depth: new Float32Array(N).fill(Infinity), meshId: new Int16Array(N).fill(-1), triId: new Int32Array(N), b1: new Float32Array(N), b2: new Float32Array(N) };
  rasterizeAll(meshes, W, H, cam, persp, focal, gb, false, true);

  // ---- shading
  const hdr = new Float32Array(N * 3);
  const exposure = opts.light.exposure || 1.0;
  const bg = opts.background || (() => [0.8, 0.8, 0.8]);
  const P = [0, 0, 0], Nn = [0, 0, 0];
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const k = py * W + px;
      const mi = gb.meshId[k];
      let r, g, b;
      if (mi < 0) {
        [r, g, b] = bg(px / W, py / H);
      } else {
        const m = meshes[mi];
        const t = gb.triId[k], w1 = gb.b1[k], w2 = gb.b2[k], w0 = 1 - w1 - w2;
        const i0 = m.indices[t * 3] * 3, i1 = m.indices[t * 3 + 1] * 3, i2 = m.indices[t * 3 + 2] * 3;
        const pp = m.positions, nn = m.normals;
        for (let a = 0; a < 3; a++) {
          P[a] = w0 * pp[i0 + a] + w1 * pp[i1 + a] + w2 * pp[i2 + a];
          Nn[a] = w0 * nn[i0 + a] + w1 * nn[i1 + a] + w2 * nn[i2 + a];
        }
        let nl = Math.hypot(Nn[0], Nn[1], Nn[2]) || 1;
        let nx = Nn[0] / nl, ny = Nn[1] / nl, nz = Nn[2] / nl;
        let vx, vy, vz;
        if (persp) { vx = cam.eye[0] - P[0]; vy = cam.eye[1] - P[1]; vz = cam.eye[2] - P[2]; const vl = Math.hypot(vx, vy, vz); vx /= vl; vy /= vl; vz /= vl; }
        else { vx = -cam.f[0]; vy = -cam.f[1]; vz = -cam.f[2]; }
        let ndv = nx * vx + ny * vy + nz * vz;
        if (ndv < 0) { if (m.doubleSided) { nx = -nx; ny = -ny; nz = -nz; ndv = -ndv; } else ndv = 0; }
        const col = typeof m.color === 'function' ? m.color(P, [nx, ny, nz]) : m.color;
        const ndl = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
        const sh = m.receiveShadow === false || ndl <= 0 ? (ndl > 0 ? 1 : 0) : shadowAt(P, [nx, ny, nz], m.softness || 1.5, ((px * 7 + py * 13) % 17) * 0.37);
        const amb = 0.5 + 0.5 * nz;
        const fd = Math.max(0, nx * fillDir[0] + ny * fillDir[1] + nz * fillDir[2]);
        let hx = L[0] + vx, hy = L[1] + vy, hz = L[2] + vz;
        const hl = Math.hypot(hx, hy, hz) || 1;
        const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hl);
        const spec = ndl > 0 ? (m.spec || 0) * Math.pow(ndh, m.shininess || 32) * sh : 0;
        const rim = (m.rim || 0) * Math.pow(1 - ndv, 3);
        const ao = m.ao ? m.ao(P, [nx, ny, nz]) : 1;
        const out = [0, 0, 0];
        for (let a = 0; a < 3; a++) {
          const ambient = (sky[a] * amb + ground[a] * (1 - amb)) * ao;
          out[a] = col[a] * (keyColor[a] * ndl * sh + fillColor[a] * fd + ambient) + spec * keyColor[a] + rim * sky[a];
        }
        [r, g, b] = out;
        if (m.fade) { // blend into the backdrop with distance (studio floor)
          const d = Math.hypot(P[0] - m.fade.center[0], P[1] - m.fade.center[1]);
          const f = Math.min(1, Math.max(0, (d - m.fade.r0) / (m.fade.r1 - m.fade.r0)));
          const s = f * f * (3 - 2 * f);
          const bgc = bg(px / W, py / H);
          r = r * (1 - s) + bgc[0] * s; g = g * (1 - s) + bgc[1] * s; b = b * (1 - s) + bgc[2] * s;
        }
      }
      hdr[k * 3] = r; hdr[k * 3 + 1] = g; hdr[k * 3 + 2] = b;
    }
  }

  // ---- tone map + downsample
  const ow = opts.width, oh = opts.height;
  const data = new Uint8ClampedArray(ow * oh * 4);
  const tm = (x) => { x *= exposure; const y = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14); return Math.pow(Math.min(1, Math.max(0, y)), 1 / 2.2); };
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
        const k = ((y * ss + j) * W + x * ss + i) * 3;
        r += tm(hdr[k]); g += tm(hdr[k + 1]); b += tm(hdr[k + 2]);
      }
      const n = ss * ss, o = (y * ow + x) * 4;
      data[o] = (r / n) * 255 + 0.5; data[o + 1] = (g / n) * 255 + 0.5; data[o + 2] = (b / n) * 255 + 0.5; data[o + 3] = 255;
    }
  }
  // projector for overlays (output pixel coordinates)
  const project = (p) => {
    const dx = p[0] - cam.eye[0], dy = p[1] - cam.eye[1], dz = p[2] - cam.eye[2];
    const xv = dx * cam.r[0] + dy * cam.r[1] + dz * cam.r[2], yv = dx * cam.u[0] + dy * cam.u[1] + dz * cam.u[2], zv = dx * cam.f[0] + dy * cam.f[1] + dz * cam.f[2];
    const sx = persp ? W / 2 + (xv / zv) * focal : W / 2 + xv * focal;
    const sy = persp ? H / 2 - (yv / zv) * focal : H / 2 - yv * focal;
    return [sx / ss, sy / ss, zv];
  };
  return { width: ow, height: oh, data, channels: 4, project };
}

module.exports = { render, computeNormals, transformMesh, cylinderMesh, sphereMesh, boxMesh, gridMesh, basis, normalize, cross, dot, sub };

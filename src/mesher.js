/*
 * Manifold surface nets: polygonise the zero level set of an SDF on a regular grid.
 *
 * Classic surface nets puts ONE vertex in every sign-changing cell, which glues two sheets together
 * wherever a feature is thinner than a cell (thin wing edges) and produces non-manifold edges.
 * Here every cell gets one vertex per connected surface patch (the marching-cubes components of the
 * cell); ambiguous faces are resolved by sampling the SDF at the face centre, identically for both
 * cells sharing the face. One quad per sign-changing grid edge joins the four patch vertices around
 * it, so the result is a closed, consistently oriented (outward normals) 2-manifold triangle mesh.
 * Works in Node (require) and in the browser (window.THS_mesher).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.THS_mesher = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CORNER = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const EDGE = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  // Cube faces: corners in cyclic order and the edges between consecutive corners
  const FACES = [
    { axis: 0, side: 0, q: [0, 2, 6, 4], e: [4, 10, 6, 8] },
    { axis: 0, side: 1, q: [1, 3, 7, 5], e: [5, 11, 7, 9] },
    { axis: 1, side: 0, q: [0, 1, 5, 4], e: [0, 9, 2, 8] },
    { axis: 1, side: 1, q: [2, 3, 7, 6], e: [1, 11, 3, 10] },
    { axis: 2, side: 0, q: [0, 1, 3, 2], e: [0, 5, 1, 4] },
    { axis: 2, side: 1, q: [4, 5, 7, 6], e: [2, 7, 3, 6] },
  ];

  // Patch components of a cell: comp[e] = component id of crossing edge e (or -1). `centerInside(f)` is
  // only called for ambiguous faces and returns whether the face centre is inside the solid.
  function components(mask, centerInside, comp) {
    const parent = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const find = (a) => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
    const unite = (a, b) => { parent[find(a)] = find(b); };
    const ins = (c) => (mask >> c) & 1;
    for (let f = 0; f < 6; f++) {
      const { q, e } = FACES[f];
      const cr = [ins(q[0]) !== ins(q[1]), ins(q[1]) !== ins(q[2]), ins(q[2]) !== ins(q[3]), ins(q[3]) !== ins(q[0])];
      const n = cr[0] + cr[1] + cr[2] + cr[3];
      if (n === 2) {
        const a = cr.indexOf(true), b = cr.lastIndexOf(true);
        unite(e[a], e[b]);
      } else if (n === 4) {
        if (centerInside(f) === (ins(q[0]) === 1)) { unite(e[0], e[1]); unite(e[2], e[3]); } // q1, q3 cut off
        else { unite(e[3], e[0]); unite(e[1], e[2]); } // q0, q2 cut off
      }
    }
    const ids = {};
    let n = 0;
    for (let k = 0; k < 12; k++) {
      if (ins(EDGE[k][0]) === ins(EDGE[k][1])) { comp[k] = -1; continue; }
      const r = find(k);
      if (ids[r] === undefined) ids[r] = n++;
      comp[k] = ids[r];
    }
    return n;
  }

  // Lookup tables for the (vast majority of) cells without ambiguous faces
  const AMBIG = new Uint8Array(256), NCOMP = new Uint8Array(256), COMP = new Int8Array(256 * 12);
  for (let m = 0; m < 256; m++) {
    for (let f = 0; f < 6; f++) {
      const q = FACES[f].q, s = q.map((c) => (m >> c) & 1);
      if (s[0] === s[2] && s[1] === s[3] && s[0] !== s[1]) AMBIG[m] |= 1 << f;
    }
    if (!AMBIG[m]) {
      const c = new Int8Array(12);
      NCOMP[m] = components(m, null, c);
      COMP.set(c, m * 12);
    }
  }

  function surfaceNets(sdf, bounds, h, { project = 2, log = () => {} } = {}) {
    const [x0, y0, z0] = bounds.min;
    const nx = Math.ceil((bounds.max[0] - x0) / h) + 1;
    const ny = Math.ceil((bounds.max[1] - y0) / h) + 1;
    const nz = Math.ceil((bounds.max[2] - z0) / h) + 1;
    const nxy = nx * ny;
    const F = new Float32Array(nx * ny * nz);
    const t0 = Date.now();
    for (let k = 0; k < nz; k++) {
      const z = z0 + k * h;
      for (let j = 0; j < ny; j++) {
        const y = y0 + j * h;
        let idx = k * nxy + j * nx;
        for (let i = 0; i < nx; i++, idx++) {
          let v = sdf(x0 + i * h, y, z);
          if (v === 0) v = 1e-9;
          F[idx] = v;
        }
      }
    }
    log(`  grid ${nx}x${ny}x${nz} = ${((nx * ny * nz) / 1e6).toFixed(1)}M samples in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

    let insideCount = 0;
    for (let q = 0; q < F.length; q++) if (F[q] < 0) insideCount++;

    // Face-centre samples for ambiguous faces, cached so both neighbouring cells see the same answer
    const faceCache = new Map();
    function faceCenterInside(axis, I, J, K) {
      const key = ((axis * nz + K) * ny + J) * nx + I;
      let r = faceCache.get(key);
      if (r === undefined) {
        const x = x0 + (axis === 0 ? I : I + 0.5) * h, y = y0 + (axis === 1 ? J : J + 0.5) * h, z = z0 + (axis === 2 ? K : K + 0.5) * h;
        r = sdf(x, y, z) < 0;
        faceCache.set(key, r);
      }
      return r;
    }

    const cx = nx - 1, cy = ny - 1, cz = nz - 1;
    const cellV = new Int32Array(cx * cy * cz).fill(-1); // first vertex of the cell
    const multi = new Map(); // cell -> Int8Array(12) edge->component, only for cells with > 1 patch
    let pos = new Float64Array(1 << 20);
    let nv = 0, nMulti = 0, nAmbig = 0;
    const off = [0, 1, nx, nx + 1, nxy, nxy + 1, nxy + nx, nxy + nx + 1];
    const v = new Float64Array(8);
    const comp = new Int8Array(12);
    const acc = new Float64Array(16);
    for (let k = 0; k < cz; k++) {
      for (let j = 0; j < cy; j++) {
        for (let i = 0; i < cx; i++) {
          const base = k * nxy + j * nx + i;
          let mask = 0;
          for (let c = 0; c < 8; c++) {
            const val = F[base + off[c]];
            v[c] = val;
            if (val < 0) mask |= 1 << c;
          }
          if (mask === 0 || mask === 255) continue;
          let nc;
          if (!AMBIG[mask]) {
            nc = NCOMP[mask];
            for (let e = 0; e < 12; e++) comp[e] = COMP[mask * 12 + e];
          } else {
            nAmbig++;
            nc = components(mask, (f) => {
              const fc = FACES[f];
              return faceCenterInside(fc.axis, i + (fc.axis === 0 ? fc.side : 0), j + (fc.axis === 1 ? fc.side : 0), k + (fc.axis === 2 ? fc.side : 0));
            }, comp);
          }
          acc.fill(0);
          for (let e = 0; e < 12; e++) {
            const c = comp[e];
            if (c < 0) continue;
            const a = EDGE[e][0], b = EDGE[e][1];
            const t = v[a] / (v[a] - v[b]);
            acc[c * 4] += CORNER[a][0] + t * (CORNER[b][0] - CORNER[a][0]);
            acc[c * 4 + 1] += CORNER[a][1] + t * (CORNER[b][1] - CORNER[a][1]);
            acc[c * 4 + 2] += CORNER[a][2] + t * (CORNER[b][2] - CORNER[a][2]);
            acc[c * 4 + 3]++;
          }
          if ((nv + nc) * 3 > pos.length) {
            const np = new Float64Array(pos.length * 2);
            np.set(pos);
            pos = np;
          }
          const cellIndex = (k * cy + j) * cx + i;
          cellV[cellIndex] = nv;
          for (let c = 0; c < nc; c++) {
            const n = acc[c * 4 + 3];
            pos[nv * 3] = x0 + (i + acc[c * 4] / n) * h;
            pos[nv * 3 + 1] = y0 + (j + acc[c * 4 + 1] / n) * h;
            pos[nv * 3 + 2] = z0 + (k + acc[c * 4 + 2] / n) * h;
            nv++;
          }
          if (nc > 1) { multi.set(cellIndex, Int8Array.from(comp)); nMulti++; }
        }
      }
    }
    const vert = (i, j, k, e) => {
      const ci = (k * cy + j) * cx + i;
      const m = multi.get(ci);
      return cellV[ci] + (m ? m[e] : 0);
    };

    let tris = new Uint32Array(1 << 20), nt = 0;
    const len2 = (a, b) => {
      const dx = pos[a * 3] - pos[b * 3], dy = pos[a * 3 + 1] - pos[b * 3 + 1], dz = pos[a * 3 + 2] - pos[b * 3 + 2];
      return dx * dx + dy * dy + dz * dz;
    };
    const push = (a, b, c) => {
      if (nt + 3 > tris.length) { const nt2 = new Uint32Array(tris.length * 2); nt2.set(tris); tris = nt2; }
      tris[nt++] = a; tris[nt++] = b; tris[nt++] = c;
    };
    const quad = (a, b, c, d, inside) => {
      if (!inside) { const t = b; b = d; d = t; }
      if (len2(a, c) <= len2(b, d)) { push(a, b, c); push(a, c, d); }
      else { push(a, b, d); push(b, c, d); }
    };
    for (let k = 1; k < nz - 1; k++) {
      for (let j = 1; j < ny - 1; j++) {
        for (let i = 1; i < nx - 1; i++) {
          const p = k * nxy + j * nx + i;
          const s0 = F[p] < 0;
          if (s0 !== F[p + 1] < 0) quad(vert(i, j - 1, k - 1, 3), vert(i, j, k - 1, 2), vert(i, j, k, 0), vert(i, j - 1, k, 1), s0);
          if (s0 !== F[p + nx] < 0) quad(vert(i - 1, j, k - 1, 7), vert(i - 1, j, k, 5), vert(i, j, k, 4), vert(i, j, k - 1, 6), s0);
          if (s0 !== F[p + nxy] < 0) quad(vert(i - 1, j - 1, k, 11), vert(i, j - 1, k, 10), vert(i, j, k, 8), vert(i - 1, j, k, 9), s0);
        }
      }
    }

    // Pull vertices onto the true surface (Newton steps along the SDF gradient, step-limited so that
    // vertices of separate patches in one cell stay on their own sheet)
    const eps = h * 0.05;
    for (let it = 0; it < project; it++) {
      for (let q = 0; q < nv; q++) {
        const x = pos[q * 3], y = pos[q * 3 + 1], z = pos[q * 3 + 2];
        const f = sdf(x, y, z);
        const gx = (sdf(x + eps, y, z) - sdf(x - eps, y, z)) / (2 * eps);
        const gy = (sdf(x, y + eps, z) - sdf(x, y - eps, z)) / (2 * eps);
        const gz = (sdf(x, y, z + eps) - sdf(x, y, z - eps)) / (2 * eps);
        const g2 = gx * gx + gy * gy + gz * gz;
        if (g2 < 1e-8) continue;
        let sxp = (-f * gx) / g2, syp = (-f * gy) / g2, szp = (-f * gz) / g2;
        const sl = Math.sqrt(sxp * sxp + syp * syp + szp * szp), lim = 0.3 * h;
        if (sl > lim) { sxp *= lim / sl; syp *= lim / sl; szp *= lim / sl; }
        pos[q * 3] = x + sxp; pos[q * 3 + 1] = y + syp; pos[q * 3 + 2] = z + szp;
      }
    }
    log(`  mesh: ${nv} vertices, ${nt / 3} triangles; ${nAmbig} ambiguous / ${nMulti} multi-patch cells (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    return {
      positions: Float32Array.from(pos.subarray(0, nv * 3)),
      indices: tris.slice(0, nt),
      gridInsideVolume: insideCount * h * h * h,
    };
  }

  return { surfaceNets };
});

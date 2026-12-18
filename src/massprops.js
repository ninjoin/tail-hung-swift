/*
 * Mass properties of the printed swift + steel balls, its hanging pose and rocking periods.
 * Units: mm, g, s (inertia in g·mm²). Works in Node (require) and in the browser (window.THS_massprops).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.THS_massprops = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const G = 9810; // mm/s²

  /**
   * Volume, centroid and second moment of the solid bounded by a closed, outward-oriented triangle
   * mesh (divergence theorem / signed tetrahedra from the origin). Inner void shells (inward-facing)
   * subtract automatically. Returns V, c = (1/V)∫x dV and S = ∫ x xᵀ dV about the origin.
   */
  function volumeIntegrals(pos, idx) {
    let V6 = 0, fx = 0, fy = 0, fz = 0;
    let sxx = 0, syy = 0, szz = 0, sxy = 0, syz = 0, szx = 0;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
      const bx = pos[b], by = pos[b + 1], bz = pos[b + 2];
      const cx = pos[c], cy = pos[c + 1], cz = pos[c + 2];
      const d = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
      V6 += d;
      const sx = ax + bx + cx, sy = ay + by + cy, sz = az + bz + cz;
      fx += d * sx; fy += d * sy; fz += d * sz;
      sxx += d * (ax * ax + bx * bx + cx * cx + sx * sx);
      syy += d * (ay * ay + by * by + cy * cy + sy * sy);
      szz += d * (az * az + bz * bz + cz * cz + sz * sz);
      sxy += d * (ax * ay + bx * by + cx * cy + sx * sy);
      syz += d * (ay * az + by * bz + cy * cz + sy * sz);
      szx += d * (az * ax + bz * bx + cz * cx + sz * sx);
    }
    const V = V6 / 6;
    return {
      V,
      c: [fx / 24 / V, fy / 24 / V, fz / 24 / V],
      S: [
        [sxx / 120, sxy / 120, szx / 120],
        [sxy / 120, syy / 120, syz / 120],
        [szx / 120, syz / 120, szz / 120],
      ],
    };
  }

  /** Inertia tensor about point o, given mass m, centre of mass c and mass second moment S = ∫ρ x xᵀ about the origin. */
  function inertiaAbout(m, c, S, o) {
    const T = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) T[i][j] = S[i][j] - m * (c[i] * o[j] + o[i] * c[j]) + m * o[i] * o[j];
    const tr = T[0][0] + T[1][1] + T[2][2];
    return [
      [tr - T[0][0], -T[0][1], -T[0][2]],
      [-T[1][0], tr - T[1][1], -T[1][2]],
      [-T[2][0], -T[2][1], tr - T[2][2]],
    ];
  }

  /** A part = { mass, com, S } with S the mass second moment about the origin. */
  function meshPart(mesh, density) {
    const vi = volumeIntegrals(mesh.positions, mesh.indices);
    const m = vi.V * density;
    return { volume: vi.V, mass: m, com: vi.c, S: vi.S.map((r) => r.map((v) => v * density)) };
  }
  function spherePart(center, radius, density) {
    const V = (4 / 3) * Math.PI * radius ** 3, m = V * density, k = (m * radius * radius) / 5;
    const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i][j] = m * center[i] * center[j] + (i === j ? k : 0);
    return { volume: V, mass: m, com: center.slice(), S };
  }
  function combine(parts) {
    let m = 0;
    const c = [0, 0, 0], S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const p of parts) {
      m += p.mass;
      for (let i = 0; i < 3; i++) {
        c[i] += p.mass * p.com[i];
        for (let j = 0; j < 3; j++) S[i][j] += p.S[i][j];
      }
    }
    return { mass: m, com: c.map((v) => v / m), S };
  }

  /**
   * Whole-toy mass properties.
   * opts: plaDensity (g/mm³, default 1.24e-3), steelDensity (7.85e-3), balls (true), ballMass (override per ball, g)
   */
  function massProperties(plaPart, model, opts = {}) {
    const steel = opts.steelDensity ?? 7.85e-3;
    const parts = [plaPart];
    if (opts.balls !== false) {
      for (const b of model.balls) {
        const p = spherePart(b.center, b.radius, steel);
        if (opts.ballMass) { const s = opts.ballMass / p.mass; p.mass *= s; p.S = p.S.map((r) => r.map((v) => v * s)); }
        parts.push(p);
      }
    }
    const all = combine(parts);
    return {
      mass: all.mass,
      com: all.com,
      S: all.S,
      inertiaCom: inertiaAbout(all.mass, all.com, all.S, all.com),
      inertiaPivot: inertiaAbout(all.mass, all.com, all.S, model.pivot),
      plaMass: plaPart.mass,
      ballMass: all.mass - plaPart.mass,
    };
  }

  // ---- small linear-algebra helpers
  const matMul = (A, B) => A.map((r, i) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  const transpose = (A) => [0, 1, 2].map((i) => [A[0][i], A[1][i], A[2][i]]);
  const matVec = (A, v) => [A[0][0] * v[0] + A[0][1] * v[1] + A[0][2] * v[2], A[1][0] * v[0] + A[1][1] * v[1] + A[1][2] * v[2], A[2][0] * v[0] + A[2][1] * v[1] + A[2][2] * v[2]];
  function inverse3(A) {
    const [a, b, c] = A[0], [d, e, f] = A[1], [g, h, i] = A[2];
    const C = [e * i - f * h, -(d * i - f * g), d * h - e * g];
    const det = a * C[0] + b * C[1] + c * C[2];
    return [
      [C[0] / det, -(b * i - c * h) / det, (b * f - c * e) / det],
      [C[1] / det, (a * i - c * g) / det, -(a * f - c * d) / det],
      [C[2] / det, -(a * h - b * g) / det, (a * e - b * d) / det],
    ];
  }
  /** Rotation matrix taking unit vector a onto unit vector b (minimal rotation, Rodrigues). */
  function rotationBetween(a, b) {
    const v = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const K = [[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]];
    const K2 = matMul(K, K), f = 1 / (1 + c);
    return [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + K[i][j] + K2[i][j] * f));
  }

  /**
   * Equilibrium when hanging from the pivot: the CoM settles straight below it.
   * Returns the body->world rotation R (no yaw), pitch (nose-up +) and roll in degrees and the
   * pendulum depth d (pivot to CoM distance).
   */
  function hangingPose(com, pivot) {
    const g = [com[0] - pivot[0], com[1] - pivot[1], com[2] - pivot[2]];
    const d = Math.hypot(g[0], g[1], g[2]);
    const R = rotationBetween(g.map((v) => v / d), [0, 0, -1]);
    const fwd = matVec(R, [1, 0, 0]), left = matVec(R, [0, 1, 0]);
    return {
      R,
      depth: d,
      pitchDeg: (Math.asin(Math.max(-1, Math.min(1, fwd[2]))) * 180) / Math.PI,
      rollDeg: (Math.asin(Math.max(-1, Math.min(1, -left[2]))) * 180) / Math.PI,
      comOffset: g,
    };
  }

  /**
   * Small rocking oscillations about a fixed pivot (thread taut, pivot treated as a ball joint).
   * Generalised eigenproblem K v = ω² I v with K = m g d diag(1, 1, 0) in the hanging frame.
   */
  function rockingModes(mp, pivot) {
    const pose = hangingPose(mp.com, pivot);
    const Iw = matMul(matMul(pose.R, mp.inertiaPivot), transpose(pose.R));
    const k = mp.mass * G * pose.depth;
    const Ai = inverse3(Iw);
    const A = Ai.map((r) => [r[0] * k, r[1] * k, 0]); // I⁻¹ K
    // A has one zero eigenvalue (free yaw); the others solve λ² - tr λ + (sum of principal minors) = 0
    const tr = A[0][0] + A[1][1] + A[2][2];
    const m2 = A[0][0] * A[1][1] - A[0][1] * A[1][0] + A[0][0] * A[2][2] - A[0][2] * A[2][0] + A[1][1] * A[2][2] - A[1][2] * A[2][1];
    const disc = Math.sqrt(Math.max(0, tr * tr - 4 * m2));
    const l1 = (tr + disc) / 2, l2 = (tr - disc) / 2;
    const modes = [l1, l2].map((l) => {
      // eigenvector of A for λ: null space of (A - λI) via cross product of two rows
      const B = A.map((r, i) => r.map((v, j) => v - (i === j ? l : 0)));
      let v = [B[0][1] * B[1][2] - B[0][2] * B[1][1], B[0][2] * B[1][0] - B[0][0] * B[1][2], B[0][0] * B[1][1] - B[0][1] * B[1][0]];
      if (Math.hypot(...v) < 1e-9) v = [B[0][1] * B[2][2] - B[0][2] * B[2][1], B[0][2] * B[2][0] - B[0][0] * B[2][2], B[0][0] * B[2][1] - B[0][1] * B[2][0]];
      const n = Math.hypot(...v) || 1;
      v = v.map((x) => x / n);
      const kind = Math.abs(v[1]) > Math.abs(v[0]) ? 'pitch' : 'roll';
      return { kind, period: (2 * Math.PI) / Math.sqrt(l), axis: v };
    });
    return { pose, modes, stiffness: k, inertiaHanging: Iw };
  }

  /** Statistics of a triangle mesh: closed / manifold check and Euler characteristic. */
  function topologyReport(idx, nVerts) {
    const m = new Map();
    for (let t = 0; t < idx.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = idx[t + e], b = idx[t + ((e + 1) % 3)];
        const key = a * nVerts + b;
        m.set(key, (m.get(key) || 0) + 1);
      }
    }
    let boundary = 0, nonManifold = 0, edges = 0;
    for (const [key, n] of m) {
      const a = Math.floor(key / nVerts), b = key % nVerts;
      const r = m.get(b * nVerts + a) || 0;
      if (n > 1 || r > 1) nonManifold++;
      else if (r === 0) boundary++;
      if (a < b || r === 0) edges++;
    }
    const faces = idx.length / 3;
    const used = new Uint8Array(nVerts);
    for (const v of idx) used[v] = 1;
    let V = 0;
    for (let i = 0; i < nVerts; i++) V += used[i];
    return { faces, edges, vertices: V, boundaryEdges: boundary, nonManifoldEdges: nonManifold, euler: V - edges + faces };
  }

  function boundsOf(pos) {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let q = 0; q < pos.length; q += 3) {
      for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], pos[q + a]); mx[a] = Math.max(mx[a], pos[q + a]); }
    }
    return { min: mn, max: mx };
  }

  return {
    G, volumeIntegrals, inertiaAbout, meshPart, spherePart, combine, massProperties, hangingPose, rockingModes,
    topologyReport, boundsOf, rotationBetween, matMul, matVec, transpose, inverse3,
  };
});

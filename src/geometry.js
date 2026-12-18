/*
 * Tail-hung swift: parametric signed-distance (SDF) model.
 *
 * Units: millimetres. Design frame (this is also the printing orientation):
 *   x -> forward (towards the beak), y -> bird's left, z -> up.
 * f(x,y,z) < 0 inside the solid, > 0 outside.
 *
 * The swift hangs from a thread tied through a hole at the very tip of its tail.
 * Its sickle-shaped wings sweep back *past* the tail tip and droop; a steel ball sealed
 * inside each wingtip pearl puts the centre of mass directly below the thread exit point.
 * Works in Node (require) and in the browser (window.THS_geometry).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.THS_geometry = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_PARAMS = {
    // Body = smooth union of ellipsoids: [cx, cy, cz, rx, ry, rz]
    rump: [36, 0, 0.4, 15, 5.4, 4.8],
    chest: [53, 0, -0.3, 18.5, 7.8, 6.9],
    head: [72.5, 0, 0.9, 10.5, 7.0, 6.2],
    beak: [82.8, 0, 0.0, 3.6, 2.1, 1.6],
    bodyBlend: 7,
    beakBlend: 2.5,
    eyes: [77.6, 2.4, 1.3, 0.55], // [x, z, radius, depth] small cosmetic dimples

    // Hollow body: sealed cavity with a gabled ceiling (ridge follows the body's top), so it prints without support
    hollow: true,
    wall: 1.2,
    voidRoofAngle: 52, // degrees from horizontal (> 45 keeps the cavity ceiling self-supporting)
    voidRoofMargin: 0.6, // ridge sits this far below the inner top surface

    // Tail: tapered plate, tilted up towards its tip, with the thread hole near the tip
    tailTipX: 2.4, // centre of the rounded tip
    tailRootX: 31,
    tailTipHalfWidth: 2.4,
    tailRootHalfWidth: 6.0,
    tailThickness: 2.4,
    tailEdge: 1.0,
    tailRaiseDeg: 8,
    tailRootZ: 0.9,
    tailBlend: 4,
    holeX: 2.7,
    holeDiameter: 1.5,

    // Wings: cubic Bezier (x, y) control points for leading / trailing edge, root -> tip
    le: [[60, 3], [74, 27], [50, 68], [-40, 91]],
    te: [[43, 3], [39, 21], [14, 59], [-40, 91]],
    wingShiftX: 2.3, // slide the whole wing planform fore/aft (main balance trim)
    wingRootZ: 2.4,
    droop: 22, // how far the wing mid-surface drops from root to tip
    droopStart: 0.06, // span fraction where the droop begins
    droopPower: 1.55,
    wingThicknessRoot: 2.0,
    wingThicknessTip: 1.5,
    wingEdge: 0.9, // thickness of the squared-off rim (printable)
    wingEdgeRound: 3.0, // distance over which the rim rounds up to full thickness
    wingBlend: 3.0,

    // Wingtip ballast pods: one steel ball each, sealed in during a pause-at-height
    podS: 0.95, // span (arc-length) fraction of the pod centre
    ballDiameter: 12,
    ballClearance: 0.25, // radial clearance of the ball pocket
    podTopGap: 0.5, // flat (bridged) pocket ceiling sits this far above the top of the ball
    podWall: 1.2, // minimum wall between pocket and pearl surface
    podDrop: 4, // pearl centre sits this far below the wing mid-surface
    podBlend: 3.0,
  };

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function smoothstep(e0, e1, v) {
    const t = clamp((v - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  }
  // Polynomial smooth minimum (blend radius k)
  function smin(a, b, k) {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  }
  function smax(a, b, k) {
    return -smin(-a, -b, k);
  }
  // Bound-preserving ellipsoid distance approximation (exact on the surface)
  function sdEllipsoid(x, y, z, rx, ry, rz) {
    const k0 = Math.sqrt((x / rx) ** 2 + (y / ry) ** 2 + (z / rz) ** 2);
    const k1 = Math.sqrt((x / (rx * rx)) ** 2 + (y / (ry * ry)) ** 2 + (z / (rz * rz)) ** 2);
    if (k1 === 0) return -Math.min(rx, ry, rz);
    return (k0 * (k0 - 1)) / k1;
  }
  // 2D uneven capsule along +v from (0,0) radius r1 to (0,h) radius r2
  function sdUnevenCapsule2(u, v, r1, r2, h) {
    u = Math.abs(u);
    const b = (r1 - r2) / h;
    const a = Math.sqrt(1 - b * b);
    const k = -b * u + a * v;
    if (k < 0) return Math.hypot(u, v) - r1;
    if (k > a * h) return Math.hypot(u, v - h) - r2;
    return u * a + v * b - r1;
  }
  function bezier(P, t) {
    const u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    return [
      a * P[0][0] + b * P[1][0] + c * P[2][0] + d * P[3][0],
      a * P[0][1] + b * P[1][1] + c * P[2][1] + d * P[3][1],
    ];
  }

  /** Precomputed 2D fields describing one (left, y >= 0) wing. */
  function buildWingFields(p) {
    const N = 240;
    const le = p.le.map(([x, y]) => [x + p.wingShiftX, y]);
    const te = p.te.map(([x, y]) => [x + p.wingShiftX, y]);
    // Planform polygon: leading edge root->tip, then trailing edge tip->root
    const poly = [];
    for (let i = 0; i <= N; i++) poly.push(bezier(le, i / N));
    for (let i = N - 1; i >= 0; i--) poly.push(bezier(te, i / N));
    // Mid-curve (spanwise reference line) with arc-length parameter
    const mid = [];
    for (let i = 0; i <= N * 2; i++) {
      const t = i / (N * 2);
      const a = bezier(le, t), b = bezier(te, t);
      mid.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, t]);
    }
    const arc = [0];
    for (let i = 1; i < mid.length; i++) arc.push(arc[i - 1] + Math.hypot(mid[i][0] - mid[i - 1][0], mid[i][1] - mid[i - 1][1]));
    const L = arc[arc.length - 1];
    const sOf = arc.map((v) => v / L);

    let minX = Infinity, maxX = -Infinity, maxY = 0;
    for (const [x, y] of poly) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
    const gh = 0.2;
    const gx0 = minX - 8, gy0 = 0;
    const nx = Math.ceil((maxX + 8 - gx0) / gh) + 1;
    const ny = Math.ceil((maxY + 8 - gy0) / gh) + 1;
    const d2 = new Float32Array(nx * ny);
    const sF = new Float32Array(nx * ny);
    const np = poly.length;
    for (let j = 0; j < ny; j++) {
      const y = gy0 + j * gh;
      for (let i = 0; i < nx; i++) {
        const x = gx0 + i * gh;
        let best = Infinity, inside = false;
        for (let e = 0, f = np - 1; e < np; f = e++) {
          const ax = poly[f][0], ay = poly[f][1], bx = poly[e][0], by = poly[e][1];
          const ex = bx - ax, ey = by - ay;
          const wx = x - ax, wy = y - ay;
          const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1);
          const dx = wx - ex * t, dy = wy - ey * t;
          const dd = dx * dx + dy * dy;
          if (dd < best) best = dd;
          if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
        }
        const d = Math.sqrt(best);
        d2[j * nx + i] = inside ? -d : d;
        let bm = Infinity, bs = 0;
        for (let m = 0; m < mid.length; m++) {
          const dx = x - mid[m][0], dy = y - mid[m][1];
          const dd = dx * dx + dy * dy;
          if (dd < bm) { bm = dd; bs = sOf[m]; }
        }
        sF[j * nx + i] = bs;
      }
    }
    // Mid-surface height and slope factor cos(phi) = 1/sqrt(1+|grad z|^2)
    const droopAt = (s) => p.droop * Math.pow(clamp((s - p.droopStart) / (1 - p.droopStart), 0, 1), p.droopPower);
    const zmid = new Float32Array(nx * ny);
    for (let k = 0; k < nx * ny; k++) zmid[k] = p.wingRootZ - droopAt(sF[k]);
    const cosF = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, nx - 1);
        const j0 = Math.max(j - 1, 0), j1 = Math.min(j + 1, ny - 1);
        const gx = (zmid[j * nx + i1] - zmid[j * nx + i0]) / ((i1 - i0) * gh);
        const gy = (zmid[j1 * nx + i] - zmid[j0 * nx + i]) / ((j1 - j0) * gh);
        cosF[j * nx + i] = 1 / Math.sqrt(1 + gx * gx + gy * gy);
      }
    }
    // Pod placement on the mid-curve; tangent includes the droop slope
    let m = 0;
    while (m < sOf.length - 1 && sOf[m] < p.podS) m++;
    const m0 = Math.max(m - 1, 0), m1 = Math.min(m + 1, mid.length - 1);
    const c0 = mid[m0], c1 = mid[m1];
    let tx = c1[0] - c0[0], ty = c1[1] - c0[1];
    const tl = Math.hypot(tx, ty);
    tx /= tl; ty /= tl;
    const slope = (droopAt(sOf[m1]) - droopAt(sOf[m0])) / tl; // drop per mm along the wing
    return { poly, mid, sOf, gx0, gy0, gh, nx, ny, d2, sF, zmid, cosF, droopAt, pod: { x: mid[m][0], y: mid[m][1], s: sOf[m], tx, ty, slope } };
  }

  function makeModel(overrides = {}) {
    const p = { ...DEFAULT_PARAMS, ...overrides };
    const W = buildWingFields(p);
    const { gx0, gy0, gh, nx, ny, d2, sF, zmid, cosF } = W;

    // Ball pocket (print orientation = design frame): hemispherical bowl below the ball centre, vertical
    // cylinder above it (so the ball drops in during a pause), flat bridged ceiling podTopGap above the ball.
    // The pod is the smallest sphere ("pearl") enclosing that pocket with a uniform podWall:
    // its centre sits c0 above the ball centre, where c0 = Hc^2 / (2 (rs + Hc)).
    const rb = p.ballDiameter / 2;
    const rs = rb + p.ballClearance;
    const Hc = rb + p.podTopGap;
    const c0 = (Hc * Hc) / (2 * (rs + Hc));
    const Rp = rs + c0 + p.podWall;
    const pearlZ = p.wingRootZ - W.droopAt(W.pod.s) - p.podDrop;
    const podZ = pearlZ - c0; // ball / pocket centre
    const pod = {
      x: W.pod.x, y: W.pod.y, z: podZ, pearlZ, pearlRadius: Rp,
      pocketRadius: rs, ceilingZ: podZ + Hc, ballTopZ: podZ + rb,
      topZ: pearlZ + Rp, bottomZ: pearlZ - Rp,
    };
    // Exact SDF of the pocket in local cylindrical coordinates (r, dz)
    function pocketSdf(r, dz) {
      const fsph = Math.hypot(r, dz) - rs;
      const qx = r - rs, qz = Math.abs(dz - Hc / 2) - Hc / 2;
      const fbox = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
      return Math.min(fsph, fbox);
    }

    const tailRaise = (p.tailRaiseDeg * Math.PI) / 180;
    const tanT = Math.tan(tailRaise), cosT = Math.cos(tailRaise), sinT = Math.sin(tailRaise);
    const tailLen = p.tailRootX - p.tailTipX;
    const tailZ = (x) => p.tailRootZ + (p.tailRootX - x) * tanT;
    // Thread hole: axis normal to the tail plate through (holeX, 0, tailZ(holeX))
    const hole = { x: p.holeX, y: 0, z: tailZ(p.holeX), nx: sinT, nz: cosT, r: p.holeDiameter / 2 };
    // Pivot = where the thread leaves the top surface of the tail (the effective suspension point)
    const pivot = [hole.x + hole.nx * (p.tailThickness / 2), 0, hole.z + hole.nz * (p.tailThickness / 2)];

    const E = [p.rump, p.chest, p.head];
    const bk = p.beak;

    // Bilinear sample of the precomputed wing fields at (x, |y|); writes into out[0..3]
    const ws = new Float64Array(4);
    function wingSample(x, ay) {
      const fx = (x - gx0) / gh, fy = (ay - gy0) / gh;
      if (fx < 0 || fy < 0 || fx >= nx - 1 || fy >= ny - 1) return false;
      const i = fx | 0, j = fy | 0, u = fx - i, v = fy - j;
      const k = j * nx + i;
      const w00 = (1 - u) * (1 - v), w10 = u * (1 - v), w01 = (1 - u) * v, w11 = u * v;
      ws[0] = d2[k] * w00 + d2[k + 1] * w10 + d2[k + nx] * w01 + d2[k + nx + 1] * w11;
      ws[1] = sF[k] * w00 + sF[k + 1] * w10 + sF[k + nx] * w01 + sF[k + nx + 1] * w11;
      ws[2] = zmid[k] * w00 + zmid[k + 1] * w10 + zmid[k + nx] * w01 + zmid[k + nx + 1] * w11;
      ws[3] = cosF[k] * w00 + cosF[k + 1] * w10 + cosF[k + nx] * w01 + cosF[k + nx + 1] * w11;
      return true;
    }

    function bodyEllipsoids(x, y, z) {
      let f = sdEllipsoid(x - E[0][0], y - E[0][1], z - E[0][2], E[0][3], E[0][4], E[0][5]);
      f = smin(f, sdEllipsoid(x - E[1][0], y - E[1][1], z - E[1][2], E[1][3], E[1][4], E[1][5]), p.bodyBlend);
      f = smin(f, sdEllipsoid(x - E[2][0], y - E[2][1], z - E[2][2], E[2][3], E[2][4], E[2][5]), p.bodyBlend);
      return f;
    }

    // Cavity ceiling: gable roof whose ridge runs just below the top of the inner (wall-offset) body at y = 0.
    // Each roof face rises at voidRoofAngle from horizontal, so every layer is supported from below.
    const roofA = (p.voidRoofAngle * Math.PI) / 180, roofTan = Math.tan(roofA), roofCos = Math.cos(roofA);
    const ridgeH = 0.25;
    const ridgeX0 = Math.min(E[0][0] - E[0][3], E[1][0] - E[1][3]) - 3;
    const ridgeX1 = Math.max(E[2][0] + E[2][3], E[1][0] + E[1][3]) + 3;
    const ridgeZ = new Float32Array(Math.ceil((ridgeX1 - ridgeX0) / ridgeH) + 1).fill(-1e3);
    if (p.hollow) {
      const inner = (x, z) => bodyEllipsoids(x, 0, z) + p.wall < 0;
      for (let i = 0; i < ridgeZ.length; i++) {
        const x = ridgeX0 + i * ridgeH;
        let z = 20;
        while (z > -20 && !inner(x, z)) z -= 0.1;
        if (z <= -20) continue;
        let a = z, b = z + 0.1; // a inside, b outside
        for (let k = 0; k < 30; k++) { const m = (a + b) / 2; if (inner(x, m)) a = m; else b = m; }
        ridgeZ[i] = a - p.voidRoofMargin;
      }
    }

    // Eye dimples: centre placed so the dimple is exactly eyeDepth deep into the head surface
    const [eyeX, eyeZ, eyeR, eyeDepth] = p.eyes;
    let eyeY;
    {
      let a = 0, b = 20; // a inside, b outside the head
      for (let k = 0; k < 40; k++) { const m = (a + b) / 2; if (bodyEllipsoids(eyeX, m, eyeZ) < 0) a = m; else b = m; }
      eyeY = a + eyeR - eyeDepth;
    }

    function sdf(x, y, z) {
      const ay = y < 0 ? -y : y;
      // --- body
      const fb = bodyEllipsoids(x, y, z);
      let f = smin(fb, sdEllipsoid(x - bk[0], y - bk[1], z - bk[2], bk[3], bk[4], bk[5]), p.beakBlend);
      // --- tail
      {
        const d = sdUnevenCapsule2(y, x - p.tailTipX, p.tailTipHalfWidth, p.tailRootHalfWidth, tailLen);
        const t = p.tailEdge + (p.tailThickness - p.tailEdge) * smoothstep(0, 2.2, -d);
        const ft = Math.max(d, Math.abs(z - tailZ(Math.min(x, p.tailRootX))) * cosT - t / 2);
        f = smin(f, ft, p.tailBlend);
      }
      // --- wing + pod
      {
        let fw = 1e3;
        if (wingSample(x, ay)) {
          const d = ws[0], s = ws[1], zm = ws[2], cf = ws[3];
          const tS = p.wingThicknessRoot + (p.wingThicknessTip - p.wingThicknessRoot) * s;
          const t = p.wingEdge + (tS - p.wingEdge) * smoothstep(0, p.wingEdgeRound, -d);
          fw = Math.max(d, Math.abs(z - zm) * cf - t / 2);
        }
        fw = smin(fw, Math.hypot(x - pod.x, ay - pod.y, z - pearlZ) - Rp, p.podBlend);
        f = smin(f, fw, p.wingBlend);
      }
      // --- hollow body cavity (gable-roofed so its ceiling is self-supporting)
      if (p.hollow) {
        const fx = (x - ridgeX0) / ridgeH;
        let ridge = -1e3;
        if (fx >= 0 && fx < ridgeZ.length - 1) {
          const i = fx | 0, u = fx - i;
          ridge = ridgeZ[i] * (1 - u) + ridgeZ[i + 1] * u;
        }
        const fv = Math.max(fb + p.wall, (z - ridge + ay * roofTan) * roofCos);
        f = Math.max(f, -fv);
      }
      // --- eye dimples
      {
        const fe = Math.hypot(x - eyeX, ay - eyeY, z - eyeZ) - eyeR;
        f = smax(f, -fe, 0.4);
      }
      // --- sealed ball pockets
      {
        const dx = x - pod.x, dy = ay - pod.y;
        f = Math.max(f, -pocketSdf(Math.hypot(dx, dy), z - pod.z));
      }
      // --- thread hole through the tail tip
      {
        const qx = x - hole.x, qy = y, qz = z - hole.z;
        const along = qx * hole.nx + qz * hole.nz;
        const rx = qx - along * hole.nx, rz = qz - along * hole.nz;
        const fh = Math.sqrt(rx * rx + qy * qy + rz * rz) - hole.r;
        f = Math.max(f, -fh);
      }
      return f;
    }

    // Conservative bounds of the solid
    const polyX = W.poly.map((q) => q[0]), polyY = W.poly.map((q) => q[1]);
    const yMax = Math.max(pod.y + Rp, ...polyY) + 2;
    const bounds = {
      min: [Math.min(-1, pod.x - Rp, ...polyX) - 2, -yMax, Math.min(pod.bottomZ, p.wingRootZ - p.droop - 2) - 2],
      max: [bk[0] + bk[3] + 2, yMax, Math.max(tailZ(0) + 3, p.head[2] + p.head[5] + 2, p.chest[2] + p.chest[5] + 2)],
    };

    // The balls rest at the bottom of their pockets (the toy hangs close to its print orientation)
    const balls = [
      { center: [pod.x, pod.y, pod.z - p.ballClearance], radius: rb },
      { center: [pod.x, -pod.y, pod.z - p.ballClearance], radius: rb },
    ];
    return { params: p, sdf, bounds, pivot, balls, pod, hole, wing: W, tailZ };
  }

  return { DEFAULT_PARAMS, makeModel, bezier };
});

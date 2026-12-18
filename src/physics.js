/*
 * Rigid-body simulation of the hanging toy: the body hangs from a thread (stiff, damped, tension-only
 * spring) tied to a fixed anchor. State = CoM position/velocity, orientation quaternion and angular
 * momentum (world frame); classical RK4. Units: mm, g, s.
 * Works in Node (require) and in the browser (window.THS_physics).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.THS_physics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const G = 9810;

  function qmul(a, b) {
    return [
      a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
      a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
      a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
      a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
    ];
  }
  function qToMat(q) {
    const [w, x, y, z] = q;
    return [
      [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
      [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
      [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
    ];
  }
  function matToQ(R) {
    const tr = R[0][0] + R[1][1] + R[2][2];
    let q;
    if (tr > 0) {
      const s = Math.sqrt(tr + 1) * 2;
      q = [s / 4, (R[2][1] - R[1][2]) / s, (R[0][2] - R[2][0]) / s, (R[1][0] - R[0][1]) / s];
    } else if (R[0][0] > R[1][1] && R[0][0] > R[2][2]) {
      const s = Math.sqrt(1 + R[0][0] - R[1][1] - R[2][2]) * 2;
      q = [(R[2][1] - R[1][2]) / s, s / 4, (R[0][1] + R[1][0]) / s, (R[0][2] + R[2][0]) / s];
    } else if (R[1][1] > R[2][2]) {
      const s = Math.sqrt(1 + R[1][1] - R[0][0] - R[2][2]) * 2;
      q = [(R[0][2] - R[2][0]) / s, (R[0][1] + R[1][0]) / s, s / 4, (R[1][2] + R[2][1]) / s];
    } else {
      const s = Math.sqrt(1 + R[2][2] - R[0][0] - R[1][1]) * 2;
      q = [(R[1][0] - R[0][1]) / s, (R[0][2] + R[2][0]) / s, (R[1][2] + R[2][1]) / s, s / 4];
    }
    const n = Math.hypot(...q);
    return q.map((v) => v / n);
  }
  const mv = (A, v) => [A[0][0] * v[0] + A[0][1] * v[1] + A[0][2] * v[2], A[1][0] * v[0] + A[1][1] * v[1] + A[1][2] * v[2], A[2][0] * v[0] + A[2][1] * v[1] + A[2][2] * v[2]];
  const mtv = (A, v) => [A[0][0] * v[0] + A[1][0] * v[1] + A[2][0] * v[2], A[0][1] * v[0] + A[1][1] * v[1] + A[2][1] * v[2], A[0][2] * v[0] + A[1][2] * v[1] + A[2][2] * v[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  function inv3(A) {
    const [a, b, c] = A[0], [d, e, f] = A[1], [g, h, i] = A[2];
    const C0 = e * i - f * h, C1 = -(d * i - f * g), C2 = d * h - e * g;
    const det = a * C0 + b * C1 + c * C2;
    return [
      [C0 / det, -(b * i - c * h) / det, (b * f - c * e) / det],
      [C1 / det, (a * i - c * g) / det, -(a * f - c * d) / det],
      [C2 / det, -(a * h - b * g) / det, (a * e - b * d) / det],
    ];
  }

  /**
   * body: { mass, com, inertiaCom (3x3, body frame), pivot } — com/pivot in the body (design) frame.
   * opts: anchor [x,y,z], threadLength, threadStiffness (g/s²), threadDampingRatio, linearDrag (1/s),
   *       angularDrag (1/s; rotational damping relative to the body's own inertia), R0 (initial body->world rotation)
   */
  function createSimulation(body, opts = {}) {
    const o = {
      anchor: [0, 0, 0], threadLength: 100, threadStiffness: 2e6, threadDampingRatio: 0.4,
      linearDrag: 0.15, angularDrag: 0.35, R0: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], ...opts,
    };
    let B, Iinv, cThread;
    function setBodyProps(b) {
      B = b;
      Iinv = inv3(b.inertiaCom);
      cThread = 2 * o.threadDampingRatio * Math.sqrt(o.threadStiffness * b.mass);
    }
    setBodyProps(body);

    // State: [x(3), v(3), q(4), L(3)]; place the pivot straight below the anchor on a taut thread
    const s = new Float64Array(13);
    function placeAt(R) {
      const q = matToQ(R);
      const stretch = (B.mass * G) / o.threadStiffness;
      const pivotW = [o.anchor[0], o.anchor[1], o.anchor[2] - o.threadLength - stretch];
      const rp = mv(R, [B.pivot[0] - B.com[0], B.pivot[1] - B.com[1], B.pivot[2] - B.com[2]]);
      s.set([pivotW[0] - rp[0], pivotW[1] - rp[1], pivotW[2] - rp[2], 0, 0, 0, ...q, 0, 0, 0]);
    }
    placeAt(o.R0);

    const tmp = { tension: 0 };
    function deriv(y, out) {
      const q = [y[6], y[7], y[8], y[9]];
      const qn = Math.hypot(q[0], q[1], q[2], q[3]);
      for (let i = 0; i < 4; i++) q[i] /= qn;
      const R = qToMat(q);
      const L = [y[10], y[11], y[12]];
      const w = mv(R, mv(Iinv, mtv(R, L))); // ω = R I⁻¹ Rᵀ L
      const x = [y[0], y[1], y[2]], v = [y[3], y[4], y[5]];
      const rp = mv(R, [B.pivot[0] - B.com[0], B.pivot[1] - B.com[1], B.pivot[2] - B.com[2]]);
      const p = [x[0] + rp[0], x[1] + rp[1], x[2] + rp[2]];
      const d = [p[0] - o.anchor[0], p[1] - o.anchor[1], p[2] - o.anchor[2]];
      const len = Math.hypot(d[0], d[1], d[2]);
      const F = [-o.linearDrag * B.mass * v[0], -o.linearDrag * B.mass * v[1], -B.mass * G - o.linearDrag * B.mass * v[2]];
      let T = 0;
      if (len > o.threadLength) {
        const u = [d[0] / len, d[1] / len, d[2] / len];
        const wr = cross(w, rp);
        const vr = (v[0] + wr[0]) * u[0] + (v[1] + wr[1]) * u[1] + (v[2] + wr[2]) * u[2];
        T = Math.max(0, o.threadStiffness * (len - o.threadLength) + cThread * vr);
        for (let i = 0; i < 3; i++) F[i] -= T * u[i];
      }
      tmp.tension = T;
      const Ft = [F[0] + o.linearDrag * B.mass * v[0], F[1] + o.linearDrag * B.mass * v[1], F[2] + B.mass * G + o.linearDrag * B.mass * v[2]];
      const tau = cross(rp, Ft); // thread force acts at the pivot
      const Iw = mv(R, mv(B.inertiaCom, mtv(R, w))); // I_w ω  (for proportional angular damping)
      out[0] = v[0]; out[1] = v[1]; out[2] = v[2];
      out[3] = F[0] / B.mass; out[4] = F[1] / B.mass; out[5] = F[2] / B.mass;
      const dq = qmul([0, w[0], w[1], w[2]], q);
      out[6] = 0.5 * dq[0]; out[7] = 0.5 * dq[1]; out[8] = 0.5 * dq[2]; out[9] = 0.5 * dq[3];
      out[10] = tau[0] - o.angularDrag * Iw[0];
      out[11] = tau[1] - o.angularDrag * Iw[1];
      out[12] = tau[2] - o.angularDrag * Iw[2];
    }

    const k1 = new Float64Array(13), k2 = new Float64Array(13), k3 = new Float64Array(13), k4 = new Float64Array(13), yt = new Float64Array(13);
    function step(dt) {
      deriv(s, k1);
      for (let i = 0; i < 13; i++) yt[i] = s[i] + 0.5 * dt * k1[i];
      deriv(yt, k2);
      for (let i = 0; i < 13; i++) yt[i] = s[i] + 0.5 * dt * k2[i];
      deriv(yt, k3);
      for (let i = 0; i < 13; i++) yt[i] = s[i] + dt * k3[i];
      deriv(yt, k4);
      for (let i = 0; i < 13; i++) s[i] += (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
      const n = Math.hypot(s[6], s[7], s[8], s[9]);
      for (let i = 6; i < 10; i++) s[i] /= n;
    }
    let time = 0;
    function advance(T, dt = 1e-4) {
      const n = Math.max(1, Math.round(T / dt));
      for (let i = 0; i < n; i++) step(T / n);
      time += T;
    }

    function pose() {
      const R = qToMat([s[6], s[7], s[8], s[9]]);
      const x = [s[0], s[1], s[2]];
      const rc = mv(R, B.com);
      const origin = [x[0] - rc[0], x[1] - rc[1], x[2] - rc[2]];
      const pw = mv(R, B.pivot);
      const fwd = [R[0][0], R[1][0], R[2][0]];
      return {
        R, origin, com: x,
        pivot: [origin[0] + pw[0], origin[1] + pw[1], origin[2] + pw[2]],
        pitchDeg: (Math.asin(Math.max(-1, Math.min(1, fwd[2]))) * 180) / Math.PI,
        rollDeg: (Math.asin(Math.max(-1, Math.min(1, -R[2][1]))) * 180) / Math.PI,
        headingDeg: (Math.atan2(fwd[1], fwd[0]) * 180) / Math.PI,
        time,
      };
    }
    /** Mechanical energy (kinetic + gravitational + thread spring), for integrator checks. */
    function energy() {
      const R = qToMat([s[6], s[7], s[8], s[9]]);
      const L = [s[10], s[11], s[12]];
      const w = mv(R, mv(Iinv, mtv(R, L)));
      const ke = 0.5 * B.mass * (s[3] ** 2 + s[4] ** 2 + s[5] ** 2) + 0.5 * (w[0] * L[0] + w[1] * L[1] + w[2] * L[2]);
      const p = pose().pivot;
      const len = Math.hypot(p[0] - o.anchor[0], p[1] - o.anchor[1], p[2] - o.anchor[2]);
      const st = Math.max(0, len - o.threadLength);
      return ke + B.mass * G * s[2] + 0.5 * o.threadStiffness * st * st;
    }
    /** Apply an impulse J (g·mm/s, world frame) at a body-frame point. */
    function poke(pointBody, J) {
      const R = qToMat([s[6], s[7], s[8], s[9]]);
      const r = mv(R, [pointBody[0] - B.com[0], pointBody[1] - B.com[1], pointBody[2] - B.com[2]]);
      for (let i = 0; i < 3; i++) s[3 + i] += J[i] / B.mass;
      const dL = cross(r, J);
      for (let i = 0; i < 3; i++) s[10 + i] += dL[i];
    }
    /** Swap the mass properties (e.g. balls removed) keeping the body's current pose; motion restarts from rest. */
    function setBody(b) {
      const P = pose();
      setBodyProps(b);
      const rc = mv(P.R, b.com);
      s[0] = P.origin[0] + rc[0]; s[1] = P.origin[1] + rc[1]; s[2] = P.origin[2] + rc[2];
      for (let i = 3; i < 6; i++) s[i] = 0;
      for (let i = 10; i < 13; i++) s[i] = 0;
    }
    function reset(R) { placeAt(R || o.R0); time = 0; }
    return { step, advance, pose, energy, poke, setBody, reset, options: o, state: s, tension: () => tmp.tension };
  }

  return { createSimulation, qToMat, matToQ, qmul, G };
});

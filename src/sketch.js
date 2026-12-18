'use strict';
/*
 * Rough, hand-drawn-style concept sketch of the tail-hung swift (not to scale, not the final geometry).
 * Writes out/concept-sketch.svg  (convert to PNG with headless Chrome, see build notes in README).
 */
const fs = require('fs');
const path = require('path');

// ---------- deterministic noise for the pencil look ----------
let seed = 12345;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
function noise(amp, wl) {
  const k = [0, 1, 2].map((i) => ({ f: (2 * Math.PI) / (wl * (0.55 + rnd())), p: rnd() * 6.283, a: amp / (1 + i) }));
  return (s) => k.reduce((acc, q) => acc + q.a * Math.sin(q.f * s + q.p), 0);
}
function spline(ctrl, closed = false, n = 10) {
  const out = [];
  const m = ctrl.length;
  const get = (i) => (closed ? ctrl[(i + m) % m] : ctrl[Math.max(0, Math.min(m - 1, i))]);
  const segs = closed ? m : m - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    for (let j = 0; j < n; j++) {
      const t = j / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((a) => 0.5 * (2 * p1[a] + (-p0[a] + p2[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t2 + (-p0[a] + 3 * p1[a] - 3 * p2[a] + p3[a]) * t3)));
    }
  }
  if (!closed) out.push(ctrl[m - 1]);
  return out;
}
function wobble(pts, amp = 1, wl = 70) {
  const nz = noise(amp, wl);
  let s = 0;
  return pts.map((p, i) => {
    if (i > 0) s += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, pts.length - 1)];
    const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1;
    const o = nz(s);
    return [p[0] - (ty / l) * o, p[1] + (tx / l) * o];
  });
}
const d = (pts, closed) => 'M' + pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L') + (closed ? 'Z' : '');
function line(a, b, n = 24) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
  return out;
}
function ellipse(cx, cy, rx, ry, rot = 0, n = 48) {
  const c = Math.cos(rot), s = Math.sin(rot), out = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n, x = rx * Math.cos(t), y = ry * Math.sin(t);
    out.push([cx + c * x - s * y, cy + s * x + c * y]);
  }
  return out;
}
const INK = '#26313c';
function pencil(pts, { closed = false, color = INK, width = 2.1, amp = 0.9, wl = 70, passes = 2, opacity = 0.88, dash = '' } = {}) {
  let s = '';
  for (let k = 0; k < passes; k++) {
    const w = wobble(pts, amp * (k ? 1.3 : 1), wl);
    s += `<path d="${d(w, closed)}" fill="none" stroke="${color}" stroke-width="${(width * (k ? 0.55 : 1)).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" opacity="${k ? opacity * 0.55 : opacity}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
  }
  return s;
}
const wash = (pts, color, opacity = 0.35) => `<path d="${d(wobble(pts, 1.6, 90), true)}" fill="${color}" opacity="${opacity}"/>`;
function hatch(clipPts, id, spacing = 7, angle = -0.85, color = INK, opacity = 0.35, extraClip = '') {
  const xs = clipPts.map((p) => p[0]), ys = clipPts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const L = Math.hypot(x1 - x0, y1 - y0), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const c = Math.cos(angle), s = Math.sin(angle);
  let lines = '';
  for (let o = -L / 2; o <= L / 2; o += spacing) {
    const a = [cx - c * L / 2 - s * o, cy - s * L / 2 + c * o], b = [cx + c * L / 2 - s * o, cy + s * L / 2 + c * o];
    lines += `<path d="${d(wobble(line(a, b, 30), 0.6, 50))}" stroke="${color}" stroke-width="1" opacity="${opacity}" fill="none"/>`;
  }
  return `<clipPath id="${id}"><path d="${d(clipPts, true)}"/></clipPath><g clip-path="url(#${id})">${extraClip ? `<g clip-path="url(#${extraClip})">${lines}</g>` : lines}</g>`;
}
function arrow(from, to, { bend = 0.25, color = INK, width = 1.8 } = {}) {
  const mx = (from[0] + to[0]) / 2, my = (from[1] + to[1]) / 2;
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const ctrl = [mx - dy * bend, my + dx * bend];
  const pts = [];
  for (let i = 0; i <= 30; i++) {
    const t = i / 30, u = 1 - t;
    pts.push([u * u * from[0] + 2 * u * t * ctrl[0] + t * t * to[0], u * u * from[1] + 2 * u * t * ctrl[1] + t * t * to[1]]);
  }
  const e = pts[pts.length - 1], p = pts[pts.length - 4];
  const ang = Math.atan2(e[1] - p[1], e[0] - p[0]);
  const h1 = [e[0] - 13 * Math.cos(ang - 0.42), e[1] - 13 * Math.sin(ang - 0.42)];
  const h2 = [e[0] - 13 * Math.cos(ang + 0.42), e[1] - 13 * Math.sin(ang + 0.42)];
  return pencil(pts, { color, width, amp: 0.5, passes: 1 }) + pencil([h1, e, h2], { color, width, amp: 0.3, passes: 1 });
}
function text(x, y, str, { size = 19, color = INK, weight = 'normal', anchor = 'start', family = 'URW Gothic', style = 'normal' } = {}) {
  const lines = String(str).split('\n');
  return lines.map((ln, i) => `<text x="${x}" y="${y + i * size * 1.25}" font-family="${family}" font-size="${size}" font-weight="${weight}" font-style="${style}" fill="${color}" text-anchor="${anchor}">${ln.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`).join('');
}
function comMarker(x, y, r = 11) {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="#c62828" stroke-width="2"/>` +
    `<path d="M${x},${y}L${x + r},${y}A${r},${r} 0 0 1 ${x},${y + r}Z" fill="#c62828"/>` +
    `<path d="M${x},${y}L${x - r},${y}A${r},${r} 0 0 1 ${x},${y - r}Z" fill="#c62828"/>`;
}

// ---------- the (rough) swift, in mm: x forward, z up (side) / y left (top) ----------
const bez = (P, t) => { const u = 1 - t; return [0, 1].map((a) => u * u * u * P[0][a] + 3 * u * u * t * P[1][a] + 3 * u * t * t * P[2][a] + t * t * t * P[3][a]); };
const LE = [[60, 3], [74, 27], [50, 68], [-40, 91]];
const TE = [[43, 3], [39, 21], [14, 59], [-40, 91]];
const droop = (t) => 22 * Math.pow(Math.max(0, (t - 0.06) / 0.94), 1.55);
const wingZ = (t) => 2.4 - droop(t);
const PIVOT = [2.9, 6.0];
const COM_DEPTH = 19;
const POD_T = 0.87;
const podXY = bez(LE, POD_T).map((v, a) => (v + bez(TE, POD_T)[a]) / 2);
const podZ = wingZ(POD_T) - 1.2;
const BALL_R = 6;

const sideBody = [
  [-0.4, 4.9], [1.5, 6.1], [10, 5.2], [20, 4.0], [28, 4.4], [38, 5.9], [50, 6.7], [60, 6.4], [66, 6.6], [72.5, 7.2],
  [78, 6.0], [81.5, 3.9], [84.5, 1.4], [86.6, 0.1], [84.0, -1.1], [80.5, -2.6], [74, -4.9], [64, -6.9], [53, -7.4],
  [43, -6.4], [33, -4.0], [25, -0.9], [19, 2.4], [10, 3.4], [2, 3.8],
];
const halfWidth = [[0, 0], [1.2, 1.9], [2.4, 2.4], [10, 3.3], [20, 4.6], [30, 6.1], [40, 7.4], [50, 8.2], [58, 8.0], [65, 7.2], [72, 7.3], [77, 6.3], [81, 4.0], [84, 2.0], [86.6, 0]];

function sideWing(T) {
  const pts = [];
  for (let i = 0; i <= 60; i++) { const t = i / 60; pts.push(T([bez(LE, t)[0], wingZ(t) + 0.6])); }
  for (let i = 60; i >= 0; i--) { const t = i / 60; pts.push(T([bez(TE, t)[0], wingZ(t) - 0.6])); }
  return pts;
}

// Draw the side view of the bird with transform T([x,z]) -> screen, plus a rotation for the mini panels
function drawSide(T, { scale, balls = true, hatchId, label = false }) {
  let s = '';
  const body = spline(sideBody.map(T), true, 8);
  s += wash(body, '#6b8bb3', 0.42);
  s += hatch(body, hatchId + 'b', Math.max(4, scale * 1.3), -0.9, INK, 0.22);
  s += pencil(body, { closed: true, width: Math.min(2.4, 0.9 + scale * 0.25), amp: scale > 3 ? 0.9 : 0.4 });
  const eye = T([77.6, 2.6]);
  s += `<circle cx="${eye[0]}" cy="${eye[1]}" r="${Math.max(1.6, scale * 0.9)}" fill="${INK}"/>`;
  s += pencil(spline([[80.6, 0.4], [83.5, 0.25], [86.3, 0.1]].map(T)), { width: 1.2, amp: 0.2, passes: 1 });
  const wing = sideWing(T);
  s += wash(wing, '#47658c', 0.55);
  s += pencil(wing, { closed: true, width: Math.min(2.2, 0.8 + scale * 0.25), amp: scale > 3 ? 0.8 : 0.35 });
  if (scale > 3) { // a few feather strokes on the swept-back hand
    for (const t of [0.55, 0.66, 0.76]) {
      const a = T([bez(LE, t)[0] - 2, wingZ(t) + 0.2]), b = T([bez(TE, t + 0.04)[0] + 6, wingZ(t + 0.04) - 0.2]);
      s += pencil([a, b], { width: 1, amp: 0.4, passes: 1, opacity: 0.5 });
    }
  }
  // wingtip pod + steel ball
  const pc = T([podXY[0], podZ]);
  const slope = Math.atan2(-(wingZ(POD_T + 0.02) - wingZ(POD_T - 0.02)), bez(LE, POD_T + 0.02)[0] - bez(LE, POD_T - 0.02)[0]);
  const pod = ellipse(pc[0], pc[1], (BALL_R + 5) * scale, (BALL_R + 1.5) * scale, Math.PI + slope);
  s += wash(pod, '#47658c', 0.6) + pencil(pod, { closed: true, width: Math.min(2.2, 0.8 + scale * 0.25), amp: 0.5 });
  if (balls) {
    s += `<circle cx="${pc[0]}" cy="${pc[1]}" r="${BALL_R * scale}" fill="#3b3f44"/>`;
    s += `<circle cx="${pc[0] - BALL_R * scale * 0.35}" cy="${pc[1] - BALL_R * scale * 0.35}" r="${BALL_R * scale * 0.28}" fill="#fff" opacity="0.75"/>`;
  } else {
    s += `<circle cx="${pc[0]}" cy="${pc[1]}" r="${BALL_R * scale}" fill="#fdfbf6" stroke="${INK}" stroke-width="1.2" stroke-dasharray="3 3"/>`;
  }
  return { svg: s, pod: pc };
}

// ---------- canvas ----------
const W = 1600, H = 1000;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
svg += `<rect width="${W}" height="${H}" fill="#fdfbf6"/>`;
for (let x = 0; x <= W; x += 25) svg += `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="#dde6f0" stroke-width="${x % 100 ? 0.6 : 1}"/>`;
for (let y = 0; y <= H; y += 25) svg += `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="#dde6f0" stroke-width="${y % 100 ? 0.6 : 1}"/>`;

svg += text(40, 62, 'The Tail-Hung Swift', { size: 46, family: 'Z003' });
svg += text(392, 60, '— rough concept sketch (not to scale)', { size: 22, color: '#55606b' });
svg += text(40, 96, 'The “opposite” of the beak-balancing eagle: it HANGS from a single point at the very tip of its tail … and still flies level.', { size: 20 });
svg += pencil(line([40, 108], [1150, 108], 60), { width: 1.3, amp: 0.8, passes: 1, opacity: 0.6 });

// ---------- panel A: side view, hanging ----------
const SA = 5.6, PA = [420, 350];
const TA = ([x, z]) => [PA[0] + (x - PIVOT[0]) * SA, PA[1] - (z - PIVOT[1]) * SA];
svg += text(40, 145, 'SIDE VIEW — as it hangs', { size: 21, weight: 'bold' });
// stand
const post = [118, 168], base = [[58, 612], [268, 612], [262, 640], [64, 640]];
svg += wash(base, '#b48a5c', 0.55) + pencil(base, { closed: true, width: 1.8 });
svg += wash([[110, 168], [126, 168], [126, 612], [110, 612]], '#b48a5c', 0.5);
svg += pencil(line([110, 168], [110, 612]), { width: 1.8 }) + pencil(line([126, 176], [126, 612]), { width: 1.8 });
svg += wash([[110, 160], [PA[0] + 30, 160], [PA[0] + 30, 174], [110, 174]], '#b48a5c', 0.5);
svg += pencil([[110, 160], [PA[0] + 32, 160], [PA[0] + 32, 174], [126, 174]], { width: 1.8 });
// thread
svg += pencil(line([PA[0], 174], [PA[0], PA[1] - 2], 30), { width: 1.6, amp: 0.25, passes: 1, color: '#111' });
svg += text(PA[0] + 12, 228, 'thread', { size: 17, style: 'italic', color: '#55606b' });
// plumb line
svg += `<path d="M${PA[0]},${PA[1] + 4}V${PA[1] + 210}" stroke="#c62828" stroke-width="1.6" stroke-dasharray="7 6" opacity="0.85"/>`;
const sideA = drawSide(TA, { scale: SA, hatchId: 'hA' });
svg += sideA.svg;
// pivot (knot)
svg += `<circle cx="${PA[0]}" cy="${PA[1]}" r="5" fill="#fdfbf6" stroke="#111" stroke-width="2.2"/>`;
// centre of mass
const comA = [PA[0], PA[1] + COM_DEPTH * SA];
svg += comMarker(comA[0], comA[1], 12);

// annotations panel A
svg += text(560, 205, 'tied through a small hole at the very\ntip of the tail — the ONLY support', { size: 18 });
svg += arrow([555, 214], [PA[0] + 10, PA[1] - 8], { bend: 0.2 });
svg += text(740, 470, 'the whole body sticks out\nin mid-air, nothing under it', { size: 18 });
svg += arrow([800, 455], [TA([60, -7])[0], TA([60, -7])[1] + 6], { bend: -0.3 });
svg += text(150, 720 - 40, '', {});
svg += text(446, 528, 'centre of mass:\nright below the\nhanging point', { size: 18, color: '#c62828', weight: 'bold' });
svg += arrow([440, 522], [comA[0] + 6, comA[1] + 14], { bend: -0.3, color: '#c62828' });
svg += text(140, 470 + 0, '', {});
const pod = sideA.pod;
svg += text(150, 290, 'steel ball hidden in each\nwingtip — BEHIND and\nBELOW the hanging point', { size: 18 });
svg += arrow([210, 345], [pod[0] - 16, pod[1] - 18], { bend: -0.25 });
svg += text(700, 572, 'scythe wings sweep back\npast the tail, and droop', { size: 18 });
svg += arrow([696, 566], [TA([30, -4.5])[0] + 2, TA([30, -4.5])[1] + 8], { bend: 0.2 });
// nudge arrow around the beak
{
  const c = TA([86, 0]), pts = [];
  for (let i = 0; i <= 24; i++) { const a = -0.9 + (1.8 * i) / 24; pts.push([c[0] + 40 * Math.cos(a) - 22, c[1] + 40 * Math.sin(a)]); }
  svg += pencil(pts, { width: 1.8, amp: 0.4, passes: 1 });
  const e = pts[0], e2 = pts[pts.length - 1];
  svg += pencil([[e[0] - 11, e[1] - 2], e, [e[0] - 2, e[1] + 11]], { width: 1.8, amp: 0.2, passes: 1 });
  svg += pencil([[e2[0] - 11, e2[1] + 2], e2, [e2[0] - 2, e2[1] - 11]], { width: 1.8, amp: 0.2, passes: 1 });
  svg += text(c[0] + 26, c[1] - 52, 'tip it —\nit swings\nback level', { size: 17, style: 'italic' });
}

// ---------- panel B: top view ----------
const SB = 2.75, CB = [1300, 0], XB0 = 560; // screen Y of x = -45 mm  (beak points up)
const TB = ([x, y]) => [CB[0] - y * SB, XB0 - (x + 45) * SB];
svg += text(1010, 145, 'TOP VIEW', { size: 21, weight: 'bold' });
{
  const outline = [];
  const hw = spline(halfWidth, false, 6);
  for (const [x, w] of hw) outline.push(TB([x, w]));
  for (let i = hw.length - 1; i >= 0; i--) outline.push(TB([hw[i][0], -hw[i][1]]));
  for (const side of [1, -1]) {
    const wing = [];
    for (let i = 0; i <= 60; i++) { const p = bez(LE, i / 60); wing.push(TB([p[0], side * p[1]])); }
    for (let i = 60; i >= 0; i--) { const p = bez(TE, i / 60); wing.push(TB([p[0], side * p[1]])); }
    svg += wash(wing, '#47658c', 0.5) + pencil(wing, { closed: true, width: 1.8, amp: 0.6 });
    const pc = TB([podXY[0], side * podXY[1]]);
    const tn = bez(LE, POD_T + 0.02).map((v, a) => (v + bez(TE, POD_T + 0.02)[a]) / 2);
    const ang = Math.atan2(TB([tn[0], side * tn[1]])[1] - pc[1], TB([tn[0], side * tn[1]])[0] - pc[0]);
    const pod = ellipse(pc[0], pc[1], (BALL_R + 5) * SB, (BALL_R + 1.5) * SB, ang);
    svg += wash(pod, '#47658c', 0.6) + pencil(pod, { closed: true, width: 1.6, amp: 0.4 });
    svg += `<circle cx="${pc[0]}" cy="${pc[1]}" r="${BALL_R * SB * 0.8}" fill="#3b3f44"/><circle cx="${pc[0] - 3}" cy="${pc[1] - 3}" r="2.6" fill="#fff" opacity="0.8"/>`;
  }
  svg += `<path d="${d(outline, true)}" fill="#fdfbf6"/>` + wash(outline, '#6b8bb3', 0.5) + pencil(outline, { closed: true, width: 1.9, amp: 0.5 });
  const e1 = TB([77.6, 5.2]), e2 = TB([77.6, -5.2]);
  svg += `<circle cx="${e1[0]}" cy="${e1[1]}" r="2.3" fill="${INK}"/><circle cx="${e2[0]}" cy="${e2[1]}" r="2.3" fill="${INK}"/>`;
  // balance line through the hanging point
  const pv = TB([PIVOT[0], 0]);
  svg += `<path d="M1020,${pv[1]}H1585" stroke="#c62828" stroke-width="1.5" stroke-dasharray="7 6" opacity="0.8"/>`;
  svg += comMarker(pv[0], pv[1], 9);
  svg += `<circle cx="${pv[0]}" cy="${pv[1]}" r="3" fill="#111"/>`;
  svg += text(pv[0], pv[1] + 34, 'hanging point\n= balance line', { size: 16, color: '#c62828', anchor: 'middle' });
  svg += text(1340, 200, 'in front: head, body,\nmost of the wings', { size: 17 });
  svg += text(1012, 612, 'behind: just the wingtips + steel balls\n(their extra leverage balances everything in front)', { size: 17 });
  const tip = TB([-40, 90]);
  svg += arrow([1080, 600], [tip[0] + 6, tip[1] + 8], { bend: -0.2 });
}

// ---------- panel C: why it fools the eye ----------
svg += pencil(line([40, 668], [980, 668], 60), { width: 1.2, amp: 0.8, passes: 1, opacity: 0.5 });
svg += text(40, 702, 'WHY IT LOOKS WRONG', { size: 21, weight: 'bold' });
{
  const S = 1.75;
  // (i) without the steel balls: dangles nose-down
  const th = (-74 * Math.PI) / 180, c = Math.cos(th), s = Math.sin(th), P0 = [128, 806];
  const Ti = ([x, z]) => { const dx = x - PIVOT[0], dz = z - PIVOT[1]; return [P0[0] + (c * dx - s * dz) * S, P0[1] - (s * dx + c * dz) * S]; };
  svg += pencil(line([P0[0], 722], [P0[0], P0[1]], 8), { width: 1.4, amp: 0.2, passes: 1, color: '#111' });
  svg += drawSide(Ti, { scale: S, balls: false, hatchId: 'hC1' }).svg;
  svg += `<circle cx="${P0[0]}" cy="${P0[1]}" r="3" fill="#111"/>`;
  svg += text(200, 752, 'what your gut expects —\nand what really happens\nWITHOUT the steel balls:\nit dangles nose-down', { size: 17 });
  svg += text(232, 880, '+ a pair of steel balls', { size: 18, weight: 'bold' });
  svg += arrow([230, 892], [420, 892], { bend: -0.08 });
  // (ii) with them: level
  const P1 = [520, 770];
  const Tii = ([x, z]) => [P1[0] + (x - PIVOT[0]) * S, P1[1] - (z - PIVOT[1]) * S];
  svg += pencil(line([P1[0], 722], [P1[0], P1[1]], 8), { width: 1.4, amp: 0.2, passes: 1, color: '#111' });
  svg += drawSide(Tii, { scale: S, hatchId: 'hC2' }).svg;
  svg += `<circle cx="${P1[0]}" cy="${P1[1]}" r="3" fill="#111"/>`;
  svg += comMarker(P1[0], P1[1] + COM_DEPTH * S, 7);
  svg += text(450, 885, 'what it actually does WITH them:\nflies level, rock-steady,\nand rights itself when nudged', { size: 17 });
}

// ---------- panel D: the eagle mirror ----------
svg += pencil(line([1010, 668], [1570, 668], 40), { width: 1.2, amp: 0.8, passes: 1, opacity: 0.5 });
svg += text(1010, 702, 'THE MIRROR OF THE EAGLE TOY', { size: 21, weight: 'bold' });
{
  const rows = [
    ['', 'eagle toy', 'this toy'],
    ['support', 'rests ON its beak', 'hangs FROM its tail'],
    ['wings', 'swept forward', 'swept back'],
    ['weights', 'tips, in front', 'tips, behind'],
    ['CoM', 'below the beak', 'below the tail tip'],
  ];
  rows.forEach((r, i) => {
    const y = 742 + i * 34;
    svg += text(1012, y, r[0], { size: 17, color: '#55606b', style: 'italic' });
    svg += text(1112, y, r[1], { size: 17, weight: i ? 'normal' : 'bold' });
    svg += text(1340, y, r[2], { size: 17, weight: i ? 'normal' : 'bold', color: i ? '#1d4f91' : INK });
  });
  svg += pencil(line([1010, 752], [1570, 752], 30), { width: 1, amp: 0.5, passes: 1, opacity: 0.45 });
  svg += text(1012, 930, 'Same trick, upside-down: put the hidden mass so the\ncentre of mass sits right under the single contact point.', { size: 16, color: '#55606b' });
}

svg += '</svg>';
const outDir = path.join(__dirname, '..', 'out');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'concept-sketch.svg'), svg);
console.log('wrote out/concept-sketch.svg', (svg.length / 1024).toFixed(0), 'KB; pod (mm)', podXY.map((v) => v.toFixed(1)).join(','), podZ.toFixed(1));

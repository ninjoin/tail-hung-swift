#!/usr/bin/env node
'use strict';
/*
 * Builds every artefact of the Tail-Hung Swift into ./out (Node >= 18, no dependencies):
 *   swift.stl            printable model (mm, print orientation = belly down, z_min = 0)
 *   analysis.json        masses, balance pose, rocking periods, pause height, sensitivity table
 *   hero.png             the toy hanging from a stand
 *   how-it-works.svg     annotated side views with / without the steel balls (+ .png if Chrome is installed)
 *   top-view.svg         annotated top view with dimensions (+ .png)
 *   pause-step.svg       what the print looks like at the pause: drop the balls in (+ .png)
 *   hanging-demo.gif     rigid-body simulation: with vs without balls, released level, then tapped
 *
 * usage: node build.js [--fast] [--only stl,hero,diagrams,pause,gif] [--set key=value ...]
 *                      [--pitch 4] [--no-trim] [--pla-density 1.24] [--out dir]
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { DEFAULT_PARAMS, makeModel } = require('./src/geometry.js');
const { surfaceNets } = require('./src/mesher.js');
const MP = require('./src/massprops.js');
const { createSimulation } = require('./src/physics.js');
const R = require('./src/raster.js');
const { writePNG, encodePNG } = require('./src/png.js');
const { writeGIF } = require('./src/gif.js');
const { writeBinarySTL } = require('./src/stl.js');
const { drawText } = require('./src/font5x7.js');

// ---------------------------------------------------------------- command line
const argv = process.argv.slice(2);
const flag = (k) => argv.includes(k);
const value = (k, d) => { const i = argv.indexOf(k); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d; };
const FAST = flag('--fast');
const ONLY = value('--only') ? new Set(value('--only').split(',')) : null;
const want = (k) => !ONLY || ONLY.has(k);
const overrides = {};
argv.forEach((a, i) => {
  if (a !== '--set') return;
  const [k, ...v] = argv[i + 1].split('=');
  if (!(k in DEFAULT_PARAMS)) throw new Error(`unknown parameter "${k}"`);
  overrides[k] = JSON.parse(v.join('='));
});
const TARGET_PITCH = +value('--pitch', 4);
const OUT = path.resolve(value('--out', path.join(__dirname, 'out')));
const PLA = +value('--pla-density', 1.24) / 1000; // g/mm³
const STEEL = 7.85e-3; // g/mm³ (chrome / carbon steel balls)
const H_PRINT = FAST ? 0.6 : 0.32; // marching-grid cell size (mm) for the STL
const H_RENDER = FAST ? 0.7 : 0.4;
const H_ANIM = FAST ? 0.9 : 0.5;
fs.mkdirSync(OUT, { recursive: true });

const T0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(6)}s]`, ...a);
const r1 = (v, n = 1) => +v.toFixed(n);

// ---------------------------------------------------------------- balance trim
function balanceOf(params, h) {
  const model = makeModel(params);
  const mesh = surfaceNets(model.sdf, model.bounds, h, {});
  const pla = MP.meshPart(mesh, PLA);
  const full = MP.massProperties(pla, model, { steelDensity: STEEL });
  return { model, mesh, pla, full, pose: MP.hangingPose(full.com, model.pivot), h };
}

/** Slide the wing planform fore/aft (wingShiftX) until the toy hangs at the target pitch. */
function trimmed(params) {
  let fine = balanceOf(params, H_PRINT);
  log(`mesh h=${H_PRINT}: ${fine.mesh.indices.length / 3} triangles, hangs at ${fine.pose.pitchDeg.toFixed(2)}° (target ${TARGET_PITCH}°)`);
  if (flag('--no-trim') || Math.abs(fine.pose.pitchDeg - TARGET_PITCH) < 0.25) return fine;
  const hc = 0.6, offset = fine.pose.pitchDeg - balanceOf(params, hc).pose.pitchDeg; // coarse-vs-fine bias
  const f = (x) => balanceOf({ ...params, wingShiftX: x }, hc).pose.pitchDeg + offset - TARGET_PITCH;
  let x0 = params.wingShiftX, f0 = fine.pose.pitchDeg - TARGET_PITCH, x1 = x0 + 1, f1 = f(x1);
  for (let it = 0; it < 8 && Math.abs(f1) > 0.05; it++) {
    const x2 = x1 - (f1 * (x1 - x0)) / (f1 - f0);
    [x0, f0, x1] = [x1, f1, x2];
    f1 = f(x1);
  }
  params.wingShiftX = r1(x1, 2);
  log(`trimmed wingShiftX -> ${params.wingShiftX}`);
  fine = balanceOf(params, H_PRINT);
  log(`re-meshed: hangs at ${fine.pose.pitchDeg.toFixed(2)}°`);
  return fine;
}

const params = { ...DEFAULT_PARAMS, ...overrides };
const B = trimmed(params);
const model = B.model, mesh = B.mesh;
const full = B.full;
const empty = MP.massProperties(B.pla, model, { balls: false });
const modesFull = MP.rockingModes(full, model.pivot), modesEmpty = MP.rockingModes(empty, model.pivot);
const poseFull = modesFull.pose, poseEmpty = modesEmpty.pose;

// ---------------------------------------------------------------- STL (print coordinates)
const topo = MP.topologyReport(mesh.indices, mesh.positions.length / 3);
if (topo.nonManifoldEdges || topo.boundaryEdges) throw new Error(`mesh is not closed/manifold: ${JSON.stringify(topo)}`);
const BALL_D = model.params.ballDiameter, DENS = r1(PLA * 1000, 3); // for labels
const bb = MP.boundsOf(mesh.positions);
const shift = [-(bb.min[0] + bb.max[0]) / 2, -(bb.min[1] + bb.max[1]) / 2, -bb.min[2]];
const toPrint = (p) => [p[0] + shift[0], p[1] + shift[1], p[2] + shift[2]];
if (want('stl')) {
  const P = new Float32Array(mesh.positions.length);
  for (let i = 0; i < P.length; i++) P[i] = mesh.positions[i] + shift[i % 3];
  writeBinarySTL(path.join(OUT, 'swift.stl'), P, mesh.indices, `Tail-Hung Swift | mm | print belly-down | pause for 2x${BALL_D}mm balls`);
  log(`wrote swift.stl (${topo.faces} triangles, closed 2-manifold, Euler characteristic ${topo.euler})`);
}

// ---------------------------------------------------------------- analysis
const pod = model.pod, ball = model.balls[0];
const zPause = pod.ceilingZ + shift[2];
const zBallTop = ball.center[2] + ball.radius + shift[2];
const ballMass = full.ballMass / 2;
const beakTip = [model.params.beak[0] + model.params.beak[3], 0, model.params.beak[2]];
const under = (p, dz) => [p[0], p[1], p[2] - dz];

function variant(label, { plaScale = 1, ballScale = 1, ballDia = null, balls = [0, 1], extra = [] } = {}) {
  const scalePart = (pt, s) => ({ ...pt, mass: pt.mass * s, S: pt.S.map((r) => r.map((v) => v * s)) });
  const parts = [scalePart(B.pla, plaScale)];
  for (const i of balls) {
    const b = model.balls[i];
    const r = ballDia ? ballDia / 2 : b.radius;
    const c = [b.center[0], b.center[1], pod.z - (pod.pocketRadius - r)]; // resting at the bottom of the bowl
    parts.push(scalePart(MP.spherePart(c, r, STEEL), ballScale));
  }
  for (const e of extra) parts.push({ mass: e.mass, com: e.at, S: [0, 1, 2].map((i) => [0, 1, 2].map((j) => e.mass * e.at[i] * e.at[j])) });
  const all = MP.combine(parts);
  const pose = MP.hangingPose(all.com, model.pivot);
  return { case: label, totalMass_g: r1(all.mass, 1), pitchDeg: r1(pose.pitchDeg), rollDeg: r1(pose.rollDeg), comBelowPivot_mm: r1(pose.depth) };
}
const sensitivity = [
  variant(`nominal: 2 x ${BALL_D} mm steel balls, PLA ${DENS} g/cm3`),
  variant('no balls (empty pearls)', { balls: [] }),
  variant('only one ball (left wing)', { balls: [0] }),
  variant('printed part 5 % heavier (over-extrusion)', { plaScale: 1.05 }),
  variant('printed part 5 % lighter (under-extrusion / gaps)', { plaScale: 0.95 }),
  variant('PETG instead of PLA (1.27 g/cm3)', { plaScale: 1.27 / (PLA * 1000) }),
  variant('stainless balls (7.70 g/cm3)', { ballScale: 7.7 / 7.85 }),
  variant(`${r1(BALL_D - 1, 2)} mm balls instead of ${BALL_D} mm`, { ballDia: BALL_D - 1 }),
  variant('0.5 g Blu-Tack under the beak', { extra: [{ mass: 0.5, at: under(beakTip, 2) }] }),
  variant('0.25 g Blu-Tack under each pearl', { extra: [0, 1].map((i) => ({ mass: 0.25, at: [pod.x, (i ? -1 : 1) * pod.y, pod.bottomZ - 1] })) }),
];
const vec = (v, n = 2) => v.map((x) => r1(x, n));
const analysis = {
  generatedBy: ['node build.js', ...argv].join(' '),
  units: 'mm, g, s, degrees',
  frame: 'design/print frame: x forward (beak), y left wing, z up; print coordinates = design + printShift_mm',
  parameters: params,
  mesh: { cellSize_mm: H_PRINT, triangles: topo.faces, vertices: topo.vertices, closedManifold: true, eulerCharacteristic: topo.euler, shells: 'outer skin (genus 1: thread hole) + 3 sealed voids (body cavity, 2 ball pockets)' },
  printShift_mm: vec(shift),
  printSize_mm: vec([bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]], 1),
  volume_cm3: r1(B.pla.volume / 1000, 2),
  plaMass_g: r1(B.pla.mass, 1),
  ballDiameter_mm: params.ballDiameter,
  ballMassEach_g: r1(ballMass, 2),
  totalMass_g: r1(full.mass, 1),
  hangPoint_mm: vec(model.pivot),
  hangPointPrint_mm: vec(toPrint(model.pivot)),
  withBalls: {
    centreOfMass_mm: vec(full.com), pitchDeg: r1(poseFull.pitchDeg, 2), rollDeg: r1(poseFull.rollDeg, 2), comBelowHangPoint_mm: r1(poseFull.depth),
    rockingPeriods_s: Object.fromEntries(modesFull.modes.map((m) => [m.kind, r1(m.period, 2)])),
  },
  withoutBalls: {
    centreOfMass_mm: vec(empty.com), pitchDeg: r1(poseEmpty.pitchDeg, 1), rollDeg: r1(poseEmpty.rollDeg, 2), comBelowHangPoint_mm: r1(poseEmpty.depth),
    rockingPeriods_s: Object.fromEntries(modesEmpty.modes.map((m) => [m.kind, r1(m.period, 2)])),
  },
  pitchPerMmComShift_deg: r1(180 / Math.PI / poseFull.depth, 2),
  printing: {
    orientation: 'belly down, exactly as exported',
    pauseAtZ_mm: r1(zPause, 2),
    ballTopWhenSeatedZ_mm: r1(zBallTop, 2),
    pocketCeilingBridge_mm: r1(2 * pod.pocketRadius, 1),
    note: 'insert a pause (M601 / "pause at height") before the first layer printed at or above pauseAtZ_mm; both pockets must still be open in the layer preview just below it',
  },
  sensitivity,
};
fs.writeFileSync(path.join(OUT, 'analysis.json'), JSON.stringify(analysis, null, 2) + '\n');
log('wrote analysis.json');
console.log(`
  printed part   ${analysis.plaMass_g} g PLA (${analysis.volume_cm3} cm³, 100 % infill)   + 2 × ${analysis.ballMassEach_g} g steel balls = ${analysis.totalMass_g} g
  print size     ${analysis.printSize_mm.join(' × ')} mm
  with balls     hangs at ${analysis.withBalls.pitchDeg}° pitch, CoM ${analysis.withBalls.comBelowHangPoint_mm} mm below the thread; rocks ${analysis.withBalls.rockingPeriods_s.pitch} s (pitch), ${analysis.withBalls.rockingPeriods_s.roll} s (roll)
  without balls  hangs at ${analysis.withoutBalls.pitchDeg}° (nose down)
  pause at Z =   ${analysis.printing.pauseAtZ_mm} mm (ball tops at ${analysis.printing.ballTopWhenSeatedZ_mm} mm)
`);
for (const s of sensitivity) console.log(`  ${s.case.padEnd(52)} pitch ${String(s.pitchDeg).padStart(6)}°  roll ${String(s.rollDeg).padStart(5)}°  depth ${s.comBelowPivot_mm} mm`);
console.log();

// ---------------------------------------------------------------- rendering helpers
const deg = Math.PI / 180;
const Rz = (a) => [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
/** Rigid placement taking the design-frame point `fixed` to world point `at`, rotated by Rw. */
const placement = (Rw, fixed, at) => ({ R: Rw, t: sub(at, MP.matVec(Rw, fixed)) });
const place = (pl, p) => add(MP.matVec(pl.R, p), pl.t);

const SWIFT_DARK = [0.022, 0.028, 0.048];
const SWIFT_SLATE = [0.085, 0.11, 0.17];
const swiftMaterial = (color) => ({ color, spec: 0.55, shininess: 70, rim: 0.45, softness: 2.2 });
function posed(m, pl, color, extra = {}) {
  return Object.assign(R.transformMesh(m, pl.R, pl.t), swiftMaterial(color), extra);
}
function meshFor(h) {
  const m = h === H_PRINT ? mesh : surfaceNets(model.sdf, model.bounds, h, {});
  m.normals = m.normals || R.computeNormals(m.positions, m.indices);
  return m;
}
const flatBg = (c) => () => c;
const vGrad = (top, bot) => (u, v) => [0, 1, 2].map((i) => top[i] + (bot[i] - top[i]) * v);
const pngDataUri = (img) => 'data:image/png;base64,' + encodePNG(img.width, img.height, img.data, img.channels).toString('base64');
const hex = (img, x, y) => { const o = (y * img.width + x) * 4; return '#' + [0, 1, 2].map((i) => img.data[o + i].toString(16).padStart(2, '0')).join(''); };

function findChrome() {
  for (const c of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    try { execFileSync('which', [c], { stdio: 'pipe' }); return c; } catch (e) { /* try next */ }
  }
  return null;
}
const CHROME = findChrome();
function svgToPng(svgFile, w, h) {
  if (!CHROME) return log(`(no Chrome/Chromium found: kept ${path.basename(svgFile)} only)`);
  const png = svgFile.replace(/\.svg$/, '.png');
  execFileSync(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', `--window-size=${w},${h}`, `--screenshot=${png}`, 'file://' + svgFile], { stdio: 'pipe' });
  log(`wrote ${path.basename(png)}`);
}

// SVG annotation helpers
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const svgText = (x, y, s, o = {}) => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${o.size || 17}" fill="${o.fill || '#1d2330'}" text-anchor="${o.anchor || 'start'}" font-weight="${o.weight || 400}"${o.italic ? ' font-style="italic"' : ''}>${esc(s)}</text>`;
const svgLine = (a, b, o = {}) => `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${o.stroke || '#1d2330'}" stroke-width="${o.width || 1.5}"${o.dash ? ` stroke-dasharray="${o.dash}"` : ''}${o.arrow ? ` marker-end="url(#${o.arrow === true ? 'arrow' : o.arrow})"` : ''}${o.arrows ? ' marker-start="url(#arrowr)" marker-end="url(#arrow)"' : ''}/>`;
const svgPivot = (p) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="5.5" fill="#e0402f" stroke="#fff" stroke-width="2"/>`;
function svgCoM(p, r = 10, fill = '#111') {
  const [x, y] = p;
  return `<g><circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="${fill}" stroke-width="2"/>` +
    `<path d="M${x},${y} L${x + r},${y} A${r},${r} 0 0,1 ${x},${y + r} Z" fill="${fill}"/>` +
    `<path d="M${x},${y} L${x - r},${y} A${r},${r} 0 0,1 ${x},${y - r} Z" fill="${fill}"/></g>`;
}
const svgDefs = `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#1d2330"/></marker>` +
  `<marker id="arrowr" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M10,0 L0,5 L10,10 z" fill="#1d2330"/></marker>` +
  `<marker id="arroww" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#ffffff"/></marker></defs>`;
const svgDoc = (w, h, bg, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Helvetica Neue, Helvetica, Arial, sans-serif">${svgDefs}<rect width="${w}" height="${h}" fill="${bg}"/>${body}</svg>\n`;

// ---------------------------------------------------------------- hero image
if (want('hero')) {
  const m = meshFor(H_RENDER);
  const pivotW = [0, 0, 128], anchorW = [0, 0, 222];
  const yaw = 40 * deg;
  const pl = placement(MP.matMul(Rz(yaw), poseFull.R), model.pivot, pivotW);
  const cam = { eye: [380, -380, 240], target: [-8, 5, 128], fov: 26 };
  const cb = R.basis(cam.eye, cam.target);
  const right = R.normalize([cb.r[0], cb.r[1], 0]), back = R.normalize([cb.f[0], cb.f[1], 0]);
  const postXY = add(mul(right, -150), mul(back, 60));
  const post = [postXY[0], postXY[1]];
  const wood = { color: [0.42, 0.29, 0.17], spec: 0.12, shininess: 20, softness: 2.5 };
  const scene = [
    posed(m, pl, SWIFT_DARK),
    { ...R.cylinderMesh(place(pl, model.pivot), anchorW, 0.45, 10), color: [0.9, 0.88, 0.84], spec: 0.1, castShadow: true },
    { ...R.cylinderMesh([post[0], post[1], 0], [post[0], post[1], 7], 62, 64), ...wood },
    { ...R.cylinderMesh([post[0], post[1], 7], [post[0], post[1], anchorW[2] + 6], 4.5, 32), ...wood },
    { ...R.cylinderMesh([post[0], post[1], anchorW[2] + 3], [anchorW[0], anchorW[1], anchorW[2] + 3], 3.5, 32), ...wood },
    { ...R.sphereMesh([anchorW[0], anchorW[1], anchorW[2] + 1.5], 2.2, 16, 8), color: [0.75, 0.72, 0.66], spec: 0.5, shininess: 60 },
    { ...R.gridMesh([-900, -900], [900, 900], 0, 48), color: [0.72, 0.71, 0.69], castShadow: false, softness: 3.5, fade: { center: [post[0] * 0.5, post[1] * 0.5], r0: 180, r1: 520 } },
  ];
  const W = FAST ? 800 : 1600, H = FAST ? 520 : 1040;
  const img = R.render(scene, {
    width: W, height: H, ss: 2, camera: cam,
    light: { dir: [-0.32, -0.42, 0.85], shadowSize: FAST ? 2048 : 4096, exposure: 1.05, sky: [0.5, 0.53, 0.58], fill: [0.12, 0.13, 0.16] },
    background: vGrad([1.15, 1.17, 1.22], [0.78, 0.77, 0.75]),
  });
  writePNG(path.join(OUT, 'hero.png'), img);
  log('wrote hero.png');
}

// ---------------------------------------------------------------- annotated diagrams
function sideView(mp, pose, color, center, opts = {}) {
  const m = meshFor(H_RENDER);
  const pivotW = [0, 0, 0];
  const pl = placement(pose.R, model.pivot, pivotW);
  const W = opts.width || 680, H = opts.height || 620, half = opts.half || 72;
  const cam = { eye: [center[0], -600, center[2]], target: [center[0], 0, center[2]], ortho: half };
  const img = R.render([posed(m, pl, color)], {
    width: W, height: H, ss: 3, camera: cam,
    light: { dir: [0.25, -0.75, 0.62], shadowSize: 2048, exposure: 1.0, sky: [0.55, 0.58, 0.64], fill: [0.14, 0.15, 0.18] },
    background: flatBg([1.9, 1.9, 1.88]),
  });
  const pr = (p) => img.project(place(pl, p));
  return { img, pl, pr, pxPerMm: H / 2 / half, comPx: img.project(place(pl, mp.com)) };
}

if (want('diagrams')) {
  // --- how it works: hanging side views with and without the balls
  const A = sideView(full, poseFull, SWIFT_SLATE, [18, 0, -14]);
  const Bv = sideView(empty, poseEmpty, SWIFT_SLATE, [12, 0, -40]);
  const pw = A.img.width, ph = A.img.height, top = 96, W = pw * 2 + 60, Hh = ph + top + 150;
  const bg = hex(A.img, 2, 2);
  let s = '';
  s += svgText(W / 2, 44, 'Why the swift hangs level from the tip of its tail', { size: 30, weight: 700, anchor: 'middle' });
  s += svgText(W / 2, 74, `Side views of the toy at rest, computed from the exact printed geometry (PLA ${DENS} g/cm³ + steel)`, { size: 17, anchor: 'middle', fill: '#5a6070' });
  const panel = (V, x0, title, sub, mp, pose, withBalls) => {
    let g = `<image x="${x0}" y="${top}" width="${pw}" height="${ph}" href="${pngDataUri(V.img)}"/>`;
    const P = V.pr(model.pivot), C = V.comPx;
    const off = (p) => [p[0] + x0, p[1] + top];
    const p = off(P), c = off(C);
    g += svgLine([p[0], top + 4], p, { width: 2, stroke: '#7b6a55' });
    g += svgText(p[0] + 10, top + 22, 'thread', { size: 15, fill: '#7b6a55', italic: true });
    g += svgLine(p, [p[0], top + ph - 30], { stroke: '#e0402f', width: 1.4, dash: '7 6' });
    if (withBalls) {
      for (const b of model.balls.slice(0, 1)) {
        const q = off(V.pr(b.center));
        g += `<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="${(b.radius * V.pxPerMm).toFixed(1)}" fill="#9aa3ad" fill-opacity="0.55" stroke="#1d2330" stroke-width="1.6" stroke-dasharray="5 4"/>`;
        const rr = b.radius * V.pxPerMm;
        g += svgLine([q[0] + 6, q[1] + rr + 52], [q[0] + 2, q[1] + rr + 4], { arrow: true });
        g += svgText(q[0] - 40, q[1] + rr + 72, `Ø${BALL_D} mm steel ball sealed`, { size: 15 });
        g += svgText(q[0] - 40, q[1] + rr + 91, 'inside each wing-tip pearl', { size: 15 });
      }
    }
    g += svgCoM(c, 10);
    g += svgPivot(p);
    if (withBalls) {
      g += svgLine([p[0] - 40, p[1] - 44], [p[0] - 7, p[1] - 7], { arrow: true });
      g += svgText(p[0] - 44, p[1] - 50, 'hang point: hole in the tail tip', { size: 15, anchor: 'end' });
    } else {
      g += svgLine([p[0] + 42, p[1] + 4], [p[0] + 9, p[1] + 1], { arrow: true });
      g += svgText(p[0] + 46, p[1] + 8, 'hang point: hole in the tail tip', { size: 15 });
    }
    const right = withBalls;
    const lc = right ? [c[0] + 30, c[1] + 26] : [c[0] - 30, c[1] + 40];
    g += svgLine([lc[0] + (right ? -4 : 4), lc[1] - 5], [c[0] + (right ? 10 : -10), c[1] + 6], { arrow: true });
    g += svgText(lc[0], lc[1], 'centre of mass', { size: 15, weight: 700, anchor: right ? 'start' : 'end' });
    g += svgText(lc[0], lc[1] + 19, `${pose.depth.toFixed(0)} mm straight below the hang point`, { size: 15, anchor: right ? 'start' : 'end' });
    g += svgText(x0 + pw / 2, top + ph + 34, title, { size: 22, weight: 700, anchor: 'middle', fill: withBalls ? '#1f6b3a' : '#a3322a' });
    g += svgText(x0 + pw / 2, top + ph + 60, sub, { size: 16, anchor: 'middle', fill: '#3a4150' });
    return g;
  };
  s += panel(A, 20, `With the balls: hangs level (${poseFull.pitchDeg >= 0 ? '+' : ''}${poseFull.pitchDeg.toFixed(1)}° nose-up)`, `${full.mass.toFixed(1)} g total; the hidden wing-tip weight sits behind and below the tail tip`, full, poseFull, true);
  s += panel(Bv, pw + 40, `Without them: nose-dive (${poseEmpty.pitchDeg.toFixed(0)}°)`, `${empty.mass.toFixed(1)} g; what everyone expects from something hung by its tail`, empty, poseEmpty, false);
  s += svgLine([pw + 30, top + 10], [pw + 30, top + ph + 70], { stroke: '#d5d8de', width: 1.5 });
  s += svgText(W / 2, Hh - 30, 'Anything hung from a point settles with its centre of mass directly below that point. The sweep-back wings carry the weights there.', { size: 16, anchor: 'middle', fill: '#5a6070' });
  const f1 = path.join(OUT, 'how-it-works.svg');
  fs.writeFileSync(f1, svgDoc(W, Hh, bg, s));
  log('wrote how-it-works.svg');
  svgToPng(f1, W, Hh);

  // --- top view (print orientation) with dimensions
  {
    const m = meshFor(H_RENDER);
    const pl = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] };
    const cx = (bb.min[0] + bb.max[0]) / 2;
    const half = 82, Wd = 1100, Hd = 760, foot = 70;
    const img = R.render([posed(m, pl, SWIFT_SLATE)], {
      width: Wd, height: Hd, ss: 2, camera: { eye: [cx + 6, 0, 600], target: [cx + 6, 0, 0], up: [1, 0, 0], ortho: half },
      light: { dir: [0.35, 0.3, 0.88], shadowSize: 2048, exposure: 1.0, sky: [0.55, 0.58, 0.64], fill: [0.14, 0.15, 0.18] },
      background: flatBg([1.9, 1.9, 1.88]),
    });
    const pr = img.project, ppm = Hd / 2 / half;
    let t = `<image x="0" y="0" width="${Wd}" height="${Hd}" href="${pngDataUri(img)}"/>`;
    for (const b of model.balls) {
      const q = pr(b.center);
      t += `<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="${(b.radius * ppm).toFixed(1)}" fill="#9aa3ad" fill-opacity="0.55" stroke="#1d2330" stroke-width="1.6" stroke-dasharray="5 4"/>`;
    }
    const P = pr(model.pivot), C = pr(full.com), Ce = pr(empty.com);
    t += svgCoM(Ce, 8, '#8a909c');
    t += svgCoM(C, 9);
    t += svgPivot(P);
    // labels
    t += svgLine([P[0], P[1] + 50], [P[0], P[1] + 14], { arrow: true });
    t += svgText(P[0], P[1] + 70, 'hang point (thread hole)', { size: 16, anchor: 'middle' });
    t += svgText(P[0], P[1] + 90, 'with the centre of mass right under it', { size: 16, weight: 700, anchor: 'middle' });
    t += svgLine([Ce[0] - 34, Ce[1] + 56], [Ce[0] - 9, Ce[1] + 9], { arrow: true });
    t += svgText(Ce[0] - 30, Ce[1] + 74, 'centre of mass', { size: 15, fill: '#5a6070', anchor: 'end' });
    t += svgText(Ce[0] - 30, Ce[1] + 92, 'without the balls', { size: 15, fill: '#5a6070', anchor: 'end' });
    const q = pr(model.balls[0].center), qr = model.balls[0].radius * ppm;
    t += svgLine([q[0] + 74, q[1] - 34], [q[0] + qr + 4, q[1] - 6], { arrow: true });
    t += svgText(q[0] + 78, q[1] - 36, `Ø${BALL_D} mm steel ball in each pearl`, { size: 16 });
    // dimensions: wingspan (y) and length (x)
    const y0 = bb.min[1], y1 = bb.max[1], x0 = bb.min[0], x1 = bb.max[0];
    const a = pr([x1 + 6, y0, 0]), b2 = pr([x1 + 6, y1, 0]);
    const dl = Math.min(a[1], b2[1]) - 0; void dl;
    const wy = 30;
    t += svgLine([a[0], wy], [b2[0], wy], { arrows: true });
    t += svgLine([a[0], wy - 8], [a[0], a[1]], { stroke: '#b9bec7', width: 1 });
    t += svgLine([b2[0], wy - 8], [b2[0], b2[1]], { stroke: '#b9bec7', width: 1 });
    t += `<rect x="${(a[0] + b2[0]) / 2 - 80}" y="${wy - 13}" width="160" height="24" fill="#f6f6f4"/>`;
    t += svgText((a[0] + b2[0]) / 2, wy + 6, `wingspan ${(y1 - y0).toFixed(0)} mm`, { size: 16, anchor: 'middle' });
    const c0 = pr([x0, y0 - 4, 0]), c1 = pr([x1, y0 - 4, 0]);
    const lxx = Wd - 40;
    t += svgLine([lxx, c1[1]], [lxx, c0[1]], { arrows: true });
    t += svgLine([c1[0] + 8, c1[1]], [lxx + 8, c1[1]], { stroke: '#b9bec7', width: 1 });
    t += svgLine([c0[0] + 8, c0[1]], [lxx + 8, c0[1]], { stroke: '#b9bec7', width: 1 });
    t += `<g transform="translate(${lxx - 8},${(c0[1] + c1[1]) / 2}) rotate(-90)">${svgText(0, 0, `length ${(x1 - x0).toFixed(0)} mm`, { size: 16, anchor: 'middle' })}</g>`;
    t += svgText(Wd / 2, Hd + 30, 'Top view = print orientation (belly down on the bed). The wings sweep back past the tail tip,', { size: 16, fill: '#3a4150', anchor: 'middle' });
    t += svgText(Wd / 2, Hd + 52, `so the hidden balls pull the centre of mass back under the thread hole. Print height ${(bb.max[2] - bb.min[2]).toFixed(0)} mm.`, { size: 16, fill: '#3a4150', anchor: 'middle' });
    const f2 = path.join(OUT, 'top-view.svg');
    fs.writeFileSync(f2, svgDoc(Wd, Hd + foot, hex(img, 2, 2), t));
    log('wrote top-view.svg');
    svgToPng(f2, Wd, Hd + foot);
  }
}

// ---------------------------------------------------------------- the pause step: drop in the balls
if (want('pause')) {
  const cut = pod.ceilingZ;
  const sdfCut = (x, y, z) => Math.max(model.sdf(x, y, z), z - cut);
  const bounds = { min: model.bounds.min, max: [model.bounds.max[0], model.bounds.max[1], Math.min(model.bounds.max[2], cut + 1.5)] };
  const mc = surfaceNets(sdfCut, bounds, FAST ? 0.6 : 0.35, {});
  const pl = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: shift };
  const steel = { color: [0.5, 0.52, 0.56], spec: 1.6, shininess: 140, rim: 0.3, softness: 1.5 };
  const bL = place(pl, model.balls[0].center), bR = add(place(pl, model.balls[1].center), [0, 0, 24]);
  const bedColor = (P) => {
    const gx = Math.abs(((P[0] + 1000) % 20) - 10), gy = Math.abs(((P[1] + 1000) % 20) - 10);
    return gx > 9.8 || gy > 9.8 ? [0.11, 0.1, 0.085] : [0.045, 0.043, 0.04];
  };
  const bed = { ...R.gridMesh([-150, -125], [150, 125], 0, 60), castShadow: false, softness: 2.5, spec: 0.25, shininess: 30, color: bedColor };
  const bedEdge = { ...R.boxMesh([-150, -125, -4], [150, 125, -0.05]), castShadow: false, color: [0.03, 0.03, 0.03] };
  const swiftPart = { ...posed(mc, pl, [0.62, 0.11, 0.07]), rim: 0.25, spec: 0.35, shininess: 50 };
  const scene = [swiftPart, { ...R.sphereMesh(bL, ball.radius, 48, 24), ...steel }, { ...R.sphereMesh(bR, ball.radius, 48, 24), ...steel }, bed, bedEdge];
  // everything above the pause height is still to come: drawn as a translucent ghost by blending
  // a render that has it (opaque) over one that does not
  const sdfUp = (x, y, z) => Math.max(model.sdf(x, y, z), cut - z);
  const mu = surfaceNets(sdfUp, { min: [model.bounds.min[0], model.bounds.min[1], cut - 1.5], max: model.bounds.max }, FAST ? 0.9 : 0.5, {});
  const ghost = { ...posed(mu, pl, [0.3, 0.46, 0.85]), castShadow: false, receiveShadow: false, rim: 0.9, spec: 1.1, shininess: 50 };
  const light = { dir: [-0.25, -0.55, 0.8], shadowSize: 3072, exposure: 1.1, sky: [0.5, 0.52, 0.56], fill: [0.12, 0.13, 0.16] };
  const backdrop = vGrad([0.95, 0.97, 1.0], [0.55, 0.56, 0.58]);
  const HEAD = 112, MW = 860, MH = 620, W = 1300, H = HEAD + MH, ghostAlpha = 0.5;
  const cc = { az: -140, el: 30, dist: 400, target: [-12, -8, 16], fov: 25 };
  const ce = [Math.cos(cc.el * deg) * Math.cos(cc.az * deg), Math.cos(cc.el * deg) * Math.sin(cc.az * deg), Math.sin(cc.el * deg)];
  const cam = { eye: add(cc.target, mul(ce, cc.dist)), target: cc.target, fov: cc.fov };
  const ropts = { width: MW, height: MH, ss: 2, camera: cam, light, background: backdrop };
  const img = R.render(scene, ropts);
  const withGhost = R.render([...scene, ghost], ropts);
  const gm = new Uint8Array(MW * MH);
  for (let k = 0; k < gm.length; k++) {
    const o = 4 * k;
    gm[k] = Math.abs(withGhost.data[o] - img.data[o]) + Math.abs(withGhost.data[o + 1] - img.data[o + 1]) + Math.abs(withGhost.data[o + 2] - img.data[o + 2]) > 6 ? 1 : 0;
  }
  const outline = [190, 208, 242];
  for (let k = 0; k < gm.length; k++) {
    const o = 4 * k, x = k % MW;
    const edge = gm[k] && (x === 0 || x === MW - 1 || !gm[k - 1] || !gm[k + 1] || !gm[k - MW] || !gm[k + MW]);
    for (let c = 0; c < 3; c++) {
      const v = img.data[o + c] + ghostAlpha * (withGhost.data[o + c] - img.data[o + c]);
      img.data[o + c] = Math.round(edge ? v + 0.8 * (outline[c] - v) : v);
    }
  }
  // close-up of the pocket that is still open (no ghost: this is the print as it stands)
  const IS = 400;
  const pocketTop = place(pl, [pod.x, -pod.y, cut]);
  const icam = { eye: add(pocketTop, [38, -30, 52]), target: add(pocketTop, [0, 0, 2]), fov: 40 };
  const ins = R.render(scene, { width: IS, height: IS, ss: 2, camera: icam, light, background: backdrop });
  const ix = MW + 20, iy = HEAD + 14;
  let t = `<rect width="${W}" height="${HEAD}" fill="#ffffff"/>`;
  t += svgText(28, 44, `Pause at Z = ${zPause.toFixed(2)} mm and drop in the balls`, { size: 28, weight: 700 });
  t += svgText(28, 74, `Both pockets are still open at this height. Drop a Ø${(2 * ball.radius).toFixed(0)} mm steel ball into each one, then resume:`, { size: 18, fill: '#3a4150' });
  t += svgText(28, 98, `the next layers bridge the ${(2 * pod.pocketRadius).toFixed(1)} mm openings and seal the balls inside for good.`, { size: 18, fill: '#3a4150' });
  t += `<image x="0" y="${HEAD}" width="${MW}" height="${MH}" href="${pngDataUri(img)}"/>`;
  t += `<rect x="${ix - 3}" y="${iy - 3}" width="${IS + 6}" height="${IS + 6}" fill="#ffffff" stroke="#c9ccd2" rx="5"/>`;
  t += `<image x="${ix}" y="${iy}" width="${IS}" height="${IS}" href="${pngDataUri(ins)}"/>`;
  const pt = img.project(pocketTop);
  t += svgLine([ix - 3, iy + IS * 0.55], [pt[0] + 16, HEAD + pt[1] - 4], { stroke: '#ffffff', width: 1.6, dash: '6 4' });
  const qb = ins.project(add(bR, [0, 0, 0])), qp = ins.project(pocketTop);
  t += svgLine([qb[0] + ix + 78, qb[1] + iy - 10], [qb[0] + ix + 78, qp[1] + iy - 18], { stroke: '#ffffff', width: 3, arrow: 'arroww' });
  t += svgText(ix, iy + IS + 30, 'Close-up: the open pocket at the pause', { size: 16, weight: 700 });
  t += svgText(ix, iy + IS + 52, `Seated, the ball's top is at Z = ${zBallTop.toFixed(2)} mm, just under the roof.`, { size: 15, fill: '#3a4150' });
  const ly = iy + IS + 92;
  t += `<rect x="${ix}" y="${ly - 13}" width="22" height="16" fill="#c9533f" rx="3"/>`;
  t += svgText(ix + 32, ly, 'printed before the pause', { size: 15, fill: '#3a4150' });
  t += `<rect x="${ix}" y="${ly + 13}" width="22" height="16" fill="#7d93bf" fill-opacity="0.75" stroke="#4b5f8c" rx="3"/>`;
  t += svgText(ix + 32, ly + 26, 'printed after it (supports not shown)', { size: 15, fill: '#3a4150' });
  const f3 = path.join(OUT, 'pause-step.svg');
  fs.writeFileSync(f3, svgDoc(W, H, '#f6f6f4', t));
  log('wrote pause-step.svg');
  svgToPng(f3, W, H);
}

// ---------------------------------------------------------------- simulation GIF
if (want('gif')) {
  const m = meshFor(H_ANIM);
  // both held level for `hold` s, then let go; the balanced one gets a tap on the beak at `tapAt`
  const fps = 15, hold = 0.8, seconds = FAST ? 5 : 9, tapAt = hold + 3.2;
  const PW = FAST ? 300 : 400, PH = FAST ? 290 : 400;
  const threadLen = 55;
  const anchor = [0, 0, 0];
  const cam = { eye: [175, -300, -20], target: [8, 0, -75], fov: 38 };
  const yaw0 = Rz(0);
  const body = (mp) => ({ mass: mp.mass, com: mp.com, inertiaCom: mp.inertiaCom, pivot: model.pivot });
  const sims = [full, empty].map((mp) => createSimulation(body(mp), { anchor, threadLength: threadLen, R0: yaw0, angularDrag: 0.5, linearDrag: 0.5 }));
  const light = { dir: [-0.2, -0.55, 0.8], shadowSize: 2048, exposure: 1.0, sky: [0.55, 0.58, 0.64], fill: [0.14, 0.15, 0.18] };
  const frames = [], delays = [];
  const nFrames = Math.round(seconds * fps);
  let tapped = false;
  const arrowDown = (img, x, y0, y1, col) => {
    const put = (px, py) => { if (px < 0 || py < 0 || px >= img.width || py >= img.height) return; const o = (py * img.width + px) * 4; img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; };
    for (let y = y0; y < y1 - 5; y++) { put(x, y); put(x + 1, y); }
    for (let k = 0; k < 7; k++) for (let dx = -6 + k; dx <= 7 - k; dx++) put(x + dx, y1 - 7 + k);
  };
  for (let f = 0; f < nFrames; f++) {
    const t = f / fps, held = t < hold;
    const frame = { width: PW * 2, height: PH, channels: 4, data: new Uint8ClampedArray(PW * 2 * PH * 4) };
    sims.forEach((sim, k) => {
      const P = sim.pose();
      const pl = { R: P.R, t: P.origin };
      const scene = [
        posed(m, pl, SWIFT_SLATE),
        { ...R.cylinderMesh(P.pivot, anchor, 0.55, 8), color: [0.35, 0.3, 0.25], castShadow: false },
        { ...R.boxMesh([-14, -14, 0], [14, 14, 4]), color: [0.4, 0.42, 0.46], castShadow: false },
      ];
      const img = R.render(scene, { width: PW, height: PH, ss: 2, camera: cam, light, background: flatBg([1.75, 1.75, 1.73]) });
      for (let y = 0; y < PH; y++) frame.data.set(img.data.subarray(y * PW * 4, (y + 1) * PW * 4), (y * PW * 2 + k * PW) * 4);
      const lab = k === 0 ? 'WITH STEEL BALLS' : 'EMPTY PEARLS';
      drawText(frame, lab, k * PW + PW / 2, 14, { scale: 2, color: k === 0 ? [31, 107, 58] : [163, 50, 42], outline: null, align: 'center' });
      const readout = held ? 'HELD LEVEL' : `PITCH ${P.pitchDeg >= 0 ? '+' : ''}${P.pitchDeg.toFixed(0)}°`;
      drawText(frame, readout, k * PW + PW / 2, PH - 26, { scale: 2, color: [40, 44, 52], outline: null, align: 'center' });
      if (k === 0 && tapped && t - tapAt < 0.7) {
        const bp = img.project(place(pl, beakTip)), bx = Math.round(bp[0]), by = Math.round(bp[1]);
        drawText(frame, 'TAP!', bx, by - 62, { scale: 3, color: [224, 64, 47], outline: null, align: 'center' });
        arrowDown(frame, bx - 1, by - 36, by - 8, [224, 64, 47]);
      }
    });
    for (let y = 8; y < PH - 8; y++) { const o = (y * PW * 2 + PW) * 4; frame.data[o] = frame.data[o + 1] = frame.data[o + 2] = 205; }
    drawText(frame, held ? 'T = 0.0 S' : `T = ${(t - hold).toFixed(1)} S`, 8, PH - 14, { scale: 1, color: [120, 124, 132], outline: null });
    frames.push(frame);
    delays.push(f % 3 === 2 ? 6 : 7);
    // advance both simulations to the next frame time (they only run after the release)
    const t1 = (f + 1) / fps;
    sims.forEach((sim, k) => {
      let a = Math.max(t, hold);
      if (t1 <= a) return;
      if (k === 0 && a < tapAt && t1 >= tapAt) { sim.advance(tapAt - a); sim.poke(beakTip, [0, 0, -full.mass * 90]); a = tapAt; }
      sim.advance(t1 - a);
    });
    if (t1 >= tapAt) tapped = true;
    if (f % 15 === 0) log(`gif frame ${f + 1}/${nFrames}`);
  }
  const bytes = writeGIF(path.join(OUT, 'hanging-demo.gif'), frames, { delay: delays, ditherAmp: 8 });
  log(`wrote hanging-demo.gif (${(bytes / 1e6).toFixed(2)} MB, ${frames.length} frames)`);
}

log('done');

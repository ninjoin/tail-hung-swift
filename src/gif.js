'use strict';
/*
 * Minimal animated-GIF (GIF89a) encoder, Node only, no dependencies.
 * One global 255-colour palette (median cut over sampled frames) + 1 transparent index; frames after the
 * first only store the bounding box of changed pixels (unchanged pixels -> transparent), with a stable
 * 4x4 ordered dither so static areas do not shimmer.
 */
const fs = require('fs');

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16 - 0.5);
const TRANSPARENT = 255;

function medianCut(samples, maxColors) {
  // samples: Uint8Array RGB triplets
  const n = samples.length / 3;
  const ids = new Uint32Array(n);
  for (let i = 0; i < n; i++) ids[i] = i;
  let boxes = [{ lo: 0, hi: n }];
  const stats = (b) => {
    const mn = [255, 255, 255], mx = [0, 0, 0];
    for (let i = b.lo; i < b.hi; i++) {
      const o = ids[i] * 3;
      for (let a = 0; a < 3; a++) { const v = samples[o + a]; if (v < mn[a]) mn[a] = v; if (v > mx[a]) mx[a] = v; }
    }
    const r = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]];
    const axis = r[1] >= r[0] && r[1] >= r[2] ? 1 : r[0] >= r[2] ? 0 : 2;
    b.axis = axis;
    b.score = r[axis] * Math.sqrt(b.hi - b.lo); // split wide, populated boxes first
  };
  stats(boxes[0]);
  while (boxes.length < maxColors) {
    let best = -1, bs = 0;
    for (let i = 0; i < boxes.length; i++) if (boxes[i].hi - boxes[i].lo > 1 && boxes[i].score > bs) { bs = boxes[i].score; best = i; }
    if (best < 0) break;
    const b = boxes[best], a = b.axis;
    const sub = Array.from(ids.subarray(b.lo, b.hi)).sort((p, q) => samples[p * 3 + a] - samples[q * 3 + a]);
    ids.set(sub, b.lo);
    const mid = (b.lo + b.hi) >> 1;
    const b1 = { lo: b.lo, hi: mid }, b2 = { lo: mid, hi: b.hi };
    stats(b1); stats(b2);
    boxes.splice(best, 1, b1, b2);
  }
  return boxes.map((b) => {
    const s = [0, 0, 0];
    for (let i = b.lo; i < b.hi; i++) for (let a = 0; a < 3; a++) s[a] += samples[ids[i] * 3 + a];
    const m = b.hi - b.lo;
    return [Math.round(s[0] / m), Math.round(s[1] / m), Math.round(s[2] / m)];
  });
}

function makeQuantizer(palette, ditherAmp) {
  const cache = new Int16Array(32768).fill(-1);
  const nearest = (r, g, b) => {
    let best = 0, bd = Infinity;
    for (let i = 0; i < palette.length; i++) {
      const c = palette[i];
      const dr = c[0] - r, dg = c[1] - g, db = c[2] - b;
      const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  };
  return (data, channels, x, y, o) => {
    const t = BAYER4[(y & 3) * 4 + (x & 3)] * ditherAmp;
    const r = Math.max(0, Math.min(255, data[o] + t)), g = Math.max(0, Math.min(255, data[o + 1] + t)), b = Math.max(0, Math.min(255, data[o + 2] + t));
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let v = cache[key];
    if (v < 0) { v = nearest((r & ~7) + 4, (g & ~7) + 4, (b & ~7) + 4); cache[key] = v; }
    return v;
  };
}

/** LZW-compress palette indices into GIF image data sub-blocks (min code size 8). */
function lzw(indices, out) {
  const minSize = 8, clear = 1 << minSize, eoi = clear + 1;
  let next = eoi + 1, size = minSize + 1;
  let acc = 0, nbits = 0;
  let block = [];
  const flushBlock = () => { if (block.length) { out.push(block.length, ...block); block = []; } };
  const emit = (code) => {
    acc |= code << nbits;
    nbits += size;
    while (nbits >= 8) {
      block.push(acc & 255);
      acc >>>= 8;
      nbits -= 8;
      if (block.length === 255) flushBlock();
    }
  };
  out.push(minSize);
  let table = new Map();
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const code = table.get(key);
    if (code !== undefined) { prefix = code; continue; }
    emit(prefix);
    if (next === 4096) {
      emit(clear);
      table = new Map();
      next = eoi + 1;
      size = minSize + 1;
    } else {
      if (next >= 1 << size) size++;
      table.set(key, next++);
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (nbits > 0) { block.push(acc & 255); if (block.length === 255) flushBlock(); }
  flushBlock();
  out.push(0);
}

/**
 * frames: [{ width, height, data (RGBA or RGB), channels }], all the same size.
 * opts: { delay (centiseconds per frame, or array), loop (0 = forever), ditherAmp, sampleStep }
 */
function encodeGIF(frames, opts = {}) {
  const W = frames[0].width, H = frames[0].height;
  const ditherAmp = opts.ditherAmp ?? 10;
  // palette from a sample of all frames
  const step = opts.sampleStep || Math.max(1, Math.round(Math.sqrt((W * H * frames.length) / 400000)));
  const smp = [];
  for (let f = 0; f < frames.length; f += Math.max(1, Math.floor(step / 2))) {
    const { data, channels } = frames[f];
    for (let y = (f * 7) % step; y < H; y += step) for (let x = (f * 3) % step; x < W; x += step) {
      const o = (y * W + x) * channels;
      smp.push(data[o], data[o + 1], data[o + 2]);
    }
  }
  const palette = medianCut(Uint8Array.from(smp), 255);
  while (palette.length < 256) palette.push([0, 0, 0]);
  const quant = makeQuantizer(palette.slice(0, 255), ditherAmp);

  const out = [];
  const push16 = (v) => out.push(v & 255, (v >> 8) & 255);
  out.push(...Buffer.from('GIF89a'));
  push16(W); push16(H);
  out.push(0xf7, 0, 0);
  for (const c of palette) out.push(c[0], c[1], c[2]);
  out.push(0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 0x03, 0x01);
  push16(opts.loop ?? 0);
  out.push(0);

  let prev = null;
  const cur = new Uint8Array(W * H);
  frames.forEach((fr, fi) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = y * W + x;
      cur[k] = quant(fr.data, fr.channels, x, y, k * fr.channels);
    }
    let x0 = 0, y0 = 0, x1 = W - 1, y1 = H - 1;
    if (prev) {
      x0 = W; y0 = H; x1 = -1; y1 = -1;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const k = y * W + x;
        if (cur[k] !== prev[k]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) { x0 = y0 = x1 = y1 = 0; } // identical frame: store one transparent pixel
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const sub = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = (y + y0) * W + x + x0;
      sub[y * w + x] = prev && cur[k] === prev[k] ? TRANSPARENT : cur[k];
    }
    const delay = Array.isArray(opts.delay) ? opts.delay[fi] : opts.delay ?? 5;
    out.push(0x21, 0xf9, 0x04, (1 << 2) | (prev ? 1 : 0));
    push16(delay);
    out.push(TRANSPARENT, 0);
    out.push(0x2c);
    push16(x0); push16(y0); push16(w); push16(h);
    out.push(0);
    lzw(sub, out);
    if (!prev) prev = new Uint8Array(W * H);
    prev.set(cur);
  });
  out.push(0x3b);
  return Buffer.from(out);
}

function writeGIF(file, frames, opts) {
  const buf = encodeGIF(frames, opts);
  fs.writeFileSync(file, buf);
  return buf.length;
}

module.exports = { encodeGIF, writeGIF, medianCut };

'use strict';
/* Binary STL read/write (Node only). */
const fs = require('fs');

function writeBinarySTL(file, pos, idx, header = 'tail-hung swift') {
  const nt = idx.length / 3;
  const buf = Buffer.alloc(84 + nt * 50);
  buf.write(header.slice(0, 79), 0, 'ascii');
  buf.writeUInt32LE(nt, 80);
  let o = 84;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (const val of [nx, ny, nz, pos[a], pos[a + 1], pos[a + 2], pos[b], pos[b + 1], pos[b + 2], pos[c], pos[c + 1], pos[c + 2]]) {
      buf.writeFloatLE(val, o);
      o += 4;
    }
    buf.writeUInt16LE(0, o);
    o += 2;
  }
  fs.writeFileSync(file, buf);
}

/** Read a binary STL back into an indexed mesh (vertices welded by exact position). */
function readBinarySTL(file) {
  const buf = fs.readFileSync(file);
  const nt = buf.readUInt32LE(80);
  if (buf.length !== 84 + nt * 50) throw new Error(`bad STL size: ${buf.length} for ${nt} triangles`);
  const map = new Map();
  const pos = [], idx = [];
  for (let t = 0; t < nt; t++) {
    for (let v = 0; v < 3; v++) {
      const o = 84 + t * 50 + 12 + v * 12;
      const x = buf.readFloatLE(o), y = buf.readFloatLE(o + 4), z = buf.readFloatLE(o + 8);
      const key = `${x},${y},${z}`;
      let id = map.get(key);
      if (id === undefined) { id = pos.length / 3; map.set(key, id); pos.push(x, y, z); }
      idx.push(id);
    }
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

module.exports = { writeBinarySTL, readBinarySTL };

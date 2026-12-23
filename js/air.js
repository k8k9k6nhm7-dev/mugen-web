// Parser for .air animation files.
export function parseAir(text) {
  const anims = new Map();
  let cur = null, defBoxes = {}, pend = {}, target = null;
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  for (let raw of lines) {
    const sc = raw.indexOf(';'); if (sc >= 0) raw = raw.slice(0, sc);
    const line = raw.trim(); if (!line) continue;
    let m = /^\[\s*begin\s+action\s+(-?\d+)\s*\]/i.exec(line);
    if (m) {
      // a repeated action number: the first block wins (Ikemen anim.go), unless it was empty and this one follows it directly
      const last = cur; cur = { id: +m[1], frames: [], loopStart: 0 };
      const old = anims.get(cur.id); if (!old || (old === last && !old.frames.length)) anims.set(cur.id, cur);
      defBoxes = {}; pend = {}; continue;
    }
    if (!cur) continue;
    if (/^loopstart/i.test(line)) { cur.loopStart = cur.frames.length; continue; }
    m = /^clsn([12])(default)?\s*(?:\[\s*(\d+)\s*\])?\s*:\s*(\d+)/i.exec(line);
    if (m) {
      const t = m[1];
      const box = { n: +m[4], boxes: [] };
      if (m[2]) defBoxes[t] = box; else pend[t] = box;
      target = box;
      continue;
    }
    m = /^clsn([12])(default)?\s*\[\s*(\d+)\s*\]\s*=\s*(.*)$/i.exec(line);
    if (m) {
      const v = m[4].split(',').map(x => parseInt(x, 10));
      const t = m[1];
      if (target) target.boxes.push(v);
      continue;
    }
    const p = line.split(',').map(s => s.trim());
    if (p.length >= 5 && /^-?\d+$/.test(p[0])) {
      const f = {
        group: +p[0], number: +p[1], x: +p[2] || 0, y: +p[3] || 0, time: +p[4],
        flip: (p[5] || '').toUpperCase(), trans: (p[6] || '').toUpperCase(),
        clsn1: (pend['1'] || defBoxes['1'] || { boxes: [] }).boxes,
        clsn2: (pend['2'] || defBoxes['2'] || { boxes: [] }).boxes,
      };
      cur.frames.push(f);
      pend = {}; // Clsn boxes without "Default" apply to a single frame
    }
  }
  for (const a of anims.values()) a.total = a.frames.reduce((s, f) => s + (f.time < 0 ? 0 : f.time), 0);
  return anims;
}

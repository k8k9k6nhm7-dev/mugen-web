// CNS/ST/CMD parsing: constants, statedefs with controllers, and command definitions.
import { parseIni } from './ini.js';

const numList = v => v.split(',').map(s => parseFloat(s.trim())).filter(n => !Number.isNaN(n));

// Flatten constant sections into "section.key" -> number[]
export function parseConsts(text, into = {}) {
  for (const s of parseIni(text)) {
    const sec = s.name.toLowerCase();
    if (!['data', 'size', 'velocity', 'movement', 'quotes'].includes(sec)) continue;
    for (const l of s.lines) if (l.key && sec !== 'quotes') into[sec + '.' + l.key] = numList(l.value);
  }
  return into;
}

// Parse statedefs: Map(stateNo -> {no, params:{key: rawString}, controllers:[...]})
export function parseStates(text, into = new Map(), seenFile = false) {
  let cur = null;
  for (const s of parseIni(text)) {
    let m = /^statedef\s+(-?\d+)/i.exec(s.name);
    if (m) {
      // The always-run states (-3, -2, -1) add up across files, as in MUGEN: a second file with its own [Statedef -2] extends the
      // first, it doesn't replace it. A file listed twice (cns = st) is not added twice. Ordinary states are replaced as before.
      if (+m[1] < 0 && into.has(+m[1])) { cur = seenFile ? null : into.get(+m[1]); continue; }
      cur = { no: +m[1], params: {}, controllers: [] };
      for (const l of s.lines) if (l.key) cur.params[l.key] = l.value;
      into.set(cur.no, cur);
      continue;
    }
    if (/^state\s/i.test(s.name) && cur) {
      const c = { name: s.name, type: '', params: {}, varParams: [], triggerAll: [], triggers: {}, persistent: 1, ignoreHitPause: false, cache: {} };
      for (const l of s.lines) {
        if (!l.key) continue;
        const k = l.key;
        if (k === 'type') c.type = l.value.toLowerCase();
        else if (k === 'triggerall') c.triggerAll.push(l.value);
        else if ((m = /^trigger(\d+)$/.exec(k))) (c.triggers[+m[1]] ||= []).push(l.value);
        else if (k === 'persistent') c.persistent = parseInt(l.value, 10);
        else if (k === 'ignorehitpause') c.ignoreHitPause = parseInt(l.value, 10) !== 0;
        else if ((m = /^(f?var|sysf?var)\((.*)\)$/.exec(k))) c.varParams.push({ kind: m[1], index: m[2], value: l.value });
        else c.params[k] = l.value;
      }
      // Triggers must be consecutive starting at 1
      c.triggerLists = [];
      for (let i = 1; c.triggers[i]; i++) c.triggerLists.push(c.triggers[i]);
      cur.controllers.push(c);
    }
  }
  return into;
}

// ---- Commands ----
const DIRS = { U: 1, D: 2, B: 4, F: 8 };
export const BTN = { a: 16, b: 32, c: 64, x: 128, y: 256, z: 512, s: 1024 };
export { DIRS };

function parseSymbol(tok) {
  const m = /^(>?)(~?)(\d*)(\/?)(\$?)(.+)$/.exec(tok.trim());
  if (!m) throw new Error('bad command symbol ' + tok);
  const sym = { nobreak: !!m[1], release: !!m[2], holdTime: m[3] ? +m[3] : 1, hold: !!m[4], fourway: !!m[5], dir: 0, btn: 0, raw: tok.trim() };
  for (const part of m[6].split('+')) {
    if (BTN[part] !== undefined) sym.btn |= BTN[part];
    else {
      let d = 0; const up = part.toUpperCase();
      if (!/^(U|D|B|F|UB|UF|DB|DF)$/.test(up)) throw new Error('bad command key ' + part);
      for (const ch of up) d |= DIRS[ch];
      sym.dir |= d;
    }
  }
  return sym;
}

export function parseCommands(text) {
  const secs = parseIni(text);
  let defTime = 15, defBuf = 1;
  const cmds = [];
  const get = (s, k) => { const l = s.lines.find(x => x.key === k); return l ? l.value : undefined; };
  for (const s of secs) {
    if (/^defaults$/i.test(s.name)) { defTime = parseInt(get(s, 'command.time') ?? defTime, 10); defBuf = parseInt(get(s, 'command.buffer.time') ?? defBuf, 10); }
  }
  for (const s of secs) {
    if (!/^command$/i.test(s.name)) continue;
    const name = (get(s, 'name') || '').replace(/^"|"$/g, ''), raw = get(s, 'command');
    if (!name || !raw) continue;
    try {
      let seq = raw.split(',').map(parseSymbol);
      // "F, F" style successive identical plain direction presses need a release between them
      const out = [];
      for (let i = 0; i < seq.length; i++) {
        const a = seq[i], p = out[out.length - 1];
        if (p && a.dir && !a.btn && p.dir === a.dir && !p.btn && !a.release && !p.release && !p.hold && !a.hold) {
          out.push({ ...p, nobreak: true, release: true, hold: false, holdTime: 1 });
          out.push({ ...a, nobreak: true });
        } else out.push(a);
      }
      cmds.push({ name, seq: out, time: parseInt(get(s, 'time') ?? defTime, 10), buf: Math.max(1, parseInt(get(s, 'buffer.time') ?? defBuf, 10)) });
    } catch (e) { console.warn('Command', name, e.message); }
  }
  return cmds;
}

const symOk = (s, m) => {
  if (s.dir) { const d = m & 15; if (s.fourway ? (d & s.dir) !== s.dir : d !== s.dir) return false; }
  return (m & s.btn) === s.btn;
};
function event(s, h, i) {
  const now = symOk(s, h[i] ?? 0);
  if (s.hold) return now;
  const before = symOk(s, h[i + 1] ?? 0);
  if (s.release) {
    if (now || !before) return false;
    let n = 0; for (let j = i + 1; j < h.length && symOk(s, h[j]); j++) n++;
    return n >= s.holdTime;
  }
  return now && !before;
}
function matchAt(c, h, e) {
  const q = c.seq; let t = e;
  if (!event(q[q.length - 1], h, t)) return false;
  for (let k = q.length - 2; k >= 0; k--) {
    const s = q[k], cur = q[k + 1];
    let found = -1;
    for (let u = (s.hold || s.release) ? t : t + 1; u < h.length && u - e < c.time; u++) {
      if (cur.nobreak) { let ok = true; for (let j = t + 1; j < u; j++) if ((h[j] ?? 0) !== (h[j + 1] ?? 0)) { ok = false; break; } if (!ok) break; }
      if (event(s, h, u)) { found = u; break; }
    }
    if (found < 0) return false;
    t = found;
  }
  return t - e < c.time || q.length === 1;
}
// h[0] = current tick's input mask (facing-relative), h[1] = previous tick, ...
export function activeCommands(cmds, h) {
  const out = new Set();
  for (const c of cmds) for (let b = 0; b < c.buf; b++) if (matchAt(c, h, b)) { out.add(c.name); break; }
  return out;
}

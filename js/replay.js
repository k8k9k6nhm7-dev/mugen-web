// Replays: a fight is rebuilt from its starting setup and the buttons of every tick. The engine is deterministic apart from
// the random seed, which the CPU also draws from between ticks, so the seed is recorded whenever it changed from outside.
const KEY = 'mugenweb.replays.v1', KEEP = 10, CHECK = 120, LIMIT = 60 * 60 * 20;

let memory = [];
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return memory; } };
const store = list => { memory = list; try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; } };

export const saved = () => load();
export const plain = r => JSON.parse(JSON.stringify(r, (k, v) => (k.startsWith('_') ? undefined : v)));
// newest first; the oldest ones make room. False when the browser has no space (or storage is blocked).
export function keep(rec) {
  const list = [plain(rec), ...load().filter(r => r.at !== rec.at)].slice(0, KEEP);
  while (list.length) { if (store(list)) return true; if (list.length === 1) break; list.pop(); }
  return false;
}
export const remove = at => store(load().filter(r => r.at !== at));

// the same starting point for the recording and for the playback (call before the fighters are set up)
export function prepare(g, seed) {
  g.seed = seed; g.tickCount = 0; g.camera.x = 0; g.zoom = 1; g.focus = [0, -70]; g.cine = null; g.shake = null; g.pause = null;
  g.envColor = null; g.allPalFX = null; g.bgPalFX = null; g.tagPrev = [0, 0]; g.skipPress = false;
}
const checksum = g => g.players.reduce((s, p) => (s * 31 + Math.round(p.life) * 7 + Math.round(p.pos[0]) + p.stateNo) | 0, 0);
// a round restarted or a fighter swapped from outside the fight (Restart, F4, loading a file): the record can't follow that
const moved = (g, r) => g.round !== r._round || g.round.starts !== r._starts || g.players.length !== r._count;
const mark = (g, r) => { r._seed = g.seed; r._round = g.round; r._starts = g.round.starts; r._count = g.players.length; };

export function begin(g, info) {
  const rec = { v: 1, at: Date.now(), ...info, opts: JSON.parse(JSON.stringify(g.opts)), matchNo: g.round.matchNo, seed: info.seed, len: 0, frames: [], seeds: [], sums: [] };
  mark(g, rec); rec._seed = info.seed; rec._done = false;
  return rec;
}
// call just before game.tick(ins), once the CPU has chosen its buttons
export function record(g, rec, ins) {
  if (rec._done || rec.len >= LIMIT) return;
  if (moved(g, rec)) { rec._done = true; return; }
  if (g.seed !== rec._seed) rec.seeds.push([rec.len, g.seed]);
  const f = [ins.map(v => v || 0), g.players.map(p => p.cpuPress || 0), [...(g.aiLevels || [])], g.players.map(p => p.partnerLvl || 0), g.skipPress ? 1 : 0];
  const line = JSON.stringify(f), last = rec.frames[rec.frames.length - 1];
  if (line === rec._line && last) last[0]++; else { rec.frames.push([1, ...f]); rec._line = line; }
}
export function recorded(g, rec) {
  if (rec._done) return;
  if (++rec.len % CHECK === 0) rec.sums.push(checksum(g));
  mark(g, rec);
}

// playback: next() sets the tick up and returns its buttons (null when the record is over); done() follows game.tick
export class Playback {
  constructor(g, rec) { this.rec = rec; this.i = 0; this.f = 0; this.n = 0; this.s = 0; this.off = false; g.round.matchNo = rec.matchNo; g.seed = rec.seed; mark(g, this); }
  next(g) {
    const r = this.rec;
    if (this.i >= r.len || moved(g, this)) return null;
    const frame = r.frames[this.f]; if (!frame) return null;
    const [count, ins, press, levels, partner, skip] = frame;
    if (r.seeds[this.s] && r.seeds[this.s][0] === this.i) g.seed = r.seeds[this.s++][1];
    g.aiLevels = levels.slice(); g.skipPress = !!skip;
    g.players.forEach((p, k) => { p.cpuPress = press[k] || null; p.partnerLvl = partner[k] || 0; });
    if (++this.n >= count) { this.n = 0; this.f++; }
    return ins.slice();
  }
  done(g) {
    if (++this.i % CHECK === 0 && this.rec.sums[this.i / CHECK - 1] !== checksum(g)) this.off = true;
    mark(g, this);
  }
}
export const label = r => r.sel.map(sd => sd.picks.map(p => p.name).join(' + ')).join('  vs  ');
export const when = r => { const d = new Date(r.at), two = n => String(n).padStart(2, '0'); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + d.getHours() + ':' + two(d.getMinutes()); };

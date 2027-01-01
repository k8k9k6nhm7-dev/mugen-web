import { drawStunBars } from './stun.js';
// MUGEN fight.def lifebar: sprites, animations, bitmap fonts and the [Lifebar]/[Powerbar]/[Face]/[Name]/[Time]/
// [Round]/[WinIcon]/[Combo] sections. Draw order and bar-fill maths follow Ikemen GO's fightscreen.go.
import { parseIni, iniGet } from './ini.js';
import { parseSff, spriteToImageData } from './sff.js';
import { parseAir } from './air.js';
import { parseSnd } from './snd.js';
import { parseCombo } from './combo.js';

const dec = b => new TextDecoder('latin1').decode(b);
const nums = s => (s === undefined ? [] : String(s).split(',').map(x => parseFloat(x.trim())).map(x => (Number.isNaN(x) ? 0 : x)));

// ---- bitmap font (.fnt v1: PCX image + text map)
export class Fnt {
  constructor(bytes) {
    const d = bytes, u32 = o => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;
    if (dec(d.subarray(0, 11)) !== 'ElecbyteFnt') throw new Error('Not a font');
    const po = u32(16), pl = u32(20), to = u32(24), tl = u32(28);
    const w = (d[po + 8] | (d[po + 9] << 8)) - (d[po + 4] | (d[po + 5] << 8)) + 1, h = (d[po + 10] | (d[po + 11] << 8)) - (d[po + 6] | (d[po + 7] << 8)) + 1;
    const bpl = d[po + 66] | (d[po + 67] << 8);
    const px = new Uint8Array(w * h);
    let i = po + 128; const end = po + pl - 768;
    for (let y = 0; y < h; y++) {
      let x = 0;
      while (x < bpl && i < end) { let n = 1, v = d[i++]; if (v >= 0xc0) { n = v & 0x3f; v = d[i++]; } for (; n > 0 && x < bpl; n--, x++) if (x < w) px[y * w + x] = v; }
    }
    this.w = w; this.h = h; this.px = px;
    this.pal = new Uint32Array(256);
    for (let c = 0; c < 256; c++) { const o = end + c * 3; this.pal[c] = c === 0 ? 0 : ((255 << 24) | (d[o + 2] << 16) | (d[o + 1] << 8) | d[o]) >>> 0; }
    const ini = parseIni(dec(d.subarray(to, to + tl)));
    const def = ini.find(s => s.name.toLowerCase() === 'def') || { lines: [] };
    const g = k => { const l = def.lines.find(x => x.key === k); return l ? l.value : undefined; };
    this.size = nums(g('size')); this.spacing = nums(g('spacing')); this.offset = nums(g('offset'));
    this.colors = parseInt(g('colors') || '1', 10);
    this.glyphs = new Map();
    const map = ini.find(s => s.name.toLowerCase() === 'map');
    let ofs = 0;
    for (const l of (map ? map.lines : [])) {
      const parts = l.raw.split(/\s+/);
      let ch = parts[0];
      let code = /^0x/i.test(ch) ? parseInt(ch.slice(2), 16) : ch.charCodeAt(0);
      if (parts[1] !== undefined && parts[1] !== '') ofs = parseInt(parts[1], 10);
      let gw = this.size[0];
      if (parts[2] !== undefined) { gw = parseInt(parts[2], 10); }
      this.glyphs.set(code, { x: ofs, w: gw });
      ofs += gw;
    }
    this.banks = new Map();
  }
  bank(n) {
    let c = this.banks.get(n); if (c) return c;
    const cols = Math.min(255, Math.ceil(this.colors / 16) * 16), nb = Math.floor(255 / cols);
    const b = Math.min(n, nb - 1);
    const pal = new Uint32Array(256);
    pal.set(this.pal.subarray(0, 256 - cols), 0); pal.set(this.pal.subarray(256 - cols * (b + 1), 256 - cols * b), 256 - cols);
    const id = new ImageData(this.w, this.h), out = new Uint32Array(id.data.buffer);
    for (let i = 0; i < this.px.length; i++) out[i] = this.px[i] ? pal[this.px[i]] : 0;
    c = document.createElement('canvas'); c.width = this.w; c.height = this.h; c.getContext('2d').putImageData(id, 0, 0);
    this.banks.set(n, c); return c;
  }
  width(text, sc) { let w = 0; for (const ch of text) { const g = this.glyphs.get(ch.charCodeAt(0)); w += (g ? g.w : this.size[0] * 0.6) + this.spacing[0]; } return w * sc; }
  draw(ctx, text, x, y, bank, align, sx, sy) {
    const wd = this.width(text, sx);
    x -= align === 0 ? wd / 2 : align < 0 ? wd : 0;
    const img = this.bank(bank);
    for (const ch of text) {
      const g = this.glyphs.get(ch.charCodeAt(0));
      if (g) { if (g.w > 0 && ch !== ' ') ctx.drawImage(img, g.x, 0, g.w, this.h, x + (this.offset[0] || 0) * sx, y + (this.offset[1] || 0) * sy, g.w * sx, this.h * sy); x += (g.w + this.spacing[0]) * sx; }
      else x += (this.size[0] * 0.6 + this.spacing[0]) * sx;
    }
  }
}

// A head-and-shoulders square cut from the standing sprite, for characters that ship no small portrait
export function faceShot(sff) {
  const sp = sff.sprites.get('0,0'); if (!sp || !sp.w) return null;
  const id = spriteToImageData(sp), W = id.width, H = id.height;
  let top = -1, sum = 0, n = 0;
  // the head: the horizontal middle of the opaque pixels in the first rows of the figure
  for (let y = 0; y < H && (top < 0 || y < top + H * 0.16); y++) for (let x = 0; x < W; x++) if (id.data[(y * W + x) * 4 + 3]) { if (top < 0) top = y; sum += x; n++; }
  if (!n) return null;
  const size = Math.max(8, Math.round((H - top) * 0.3)), full = document.createElement('canvas'); full.width = W; full.height = H; full.getContext('2d').putImageData(id, 0, 0);
  const out = document.createElement('canvas'); out.width = out.height = size;
  out.getContext('2d').drawImage(full, Math.round(sum / n - size / 2), Math.max(0, top - 1), size, size, 0, 0, size, size);
  out.fit = true;
  return out;
}

// ---- animation runner for lifebar actions
class Anim {
  constructor(def) { this.def = def; this.reset(); }
  reset() { this.t = 0; this.elem = 0; this.elemT = 0; this.done = false; }
  frame() { return this.def && this.def.frames[this.elem]; }
  tick() {
    const d = this.def; if (!d || !d.frames.length) { this.done = true; return; }
    const f = d.frames[this.elem]; this.t++;
    if (f.time < 0) return;
    if (++this.elemT >= f.time) {
      this.elemT = 0;
      if (this.elem + 1 >= d.frames.length) { if (d.loopStart < d.frames.length && d.total > 0 && d.loops) this.elem = d.loopStart; else this.done = true; }
      else this.elem++;
    }
  }
}

export class Lifebar {
  static async load(files, defKey) {
    const lb = new Lifebar();
    const dir = defKey.includes('/') ? defKey.slice(0, defKey.lastIndexOf('/') + 1) : '';
    const get = async name => { if (!name) return null; const a = name.replace(/\\/g, '/').toLowerCase(); const k = files.has(dir + a) ? dir + a : [...files.keys()].find(x => x.endsWith('/' + a) || x === a); return k ? files.get(k)() : null; };
    const text = dec(await files.get(defKey)());
    lb.ini = parseIni(text);
    const F = k => iniGet(lb.ini, 'Files', k);
    const sffB = await get(F('sff')); if (!sffB) throw new Error('Lifebar is missing ' + F('sff'));
    lb.sff = await parseSff(sffB);
    const fxB = await get(F('fightfx.sff')); lb.fxSff = fxB ? await parseSff(fxB) : null;
    const fxA = await get(F('fightfx.air')); lb.fxAir = fxA ? parseAir(dec(fxA)) : new Map();
    const csB = await get(F('common.snd')); lb.commonSnd = csB ? parseSnd(csB) : new Map();
    const sndB = await get(F('snd')); lb.snd = sndB ? parseSnd(sndB) : new Map();
    lb.air = parseAir(text);
    lb.fonts = new Map();
    for (let i = 1; i <= 9; i++) { const b = await get(F('font' + i)); if (b) { try { lb.fonts.set(i, new Fnt(b)); } catch (e) { /* skip bad font */ } } }
    lb.cache = new Map();
    lb.anims = new Map();
    lb.parse();
    return lb;
  }
  sec(name) { const s = this.ini.find(x => x.name.toLowerCase() === name.toLowerCase()); const m = new Map(); if (s) for (const l of s.lines) if (l.key) m.set(l.key, l.value); return m; }
  // element helper: reads "<pre>.<n>.spr|anim|offset|facing|layerno|scale"
  elem(m, pre) {
    const spr = m.get(pre + '.spr'), anim = m.get(pre + '.anim');
    if (spr === undefined && anim === undefined) return null;
    const sc = nums(m.get(pre + '.scale')); const off = nums(m.get(pre + '.offset'));
    return { spr: spr !== undefined ? nums(spr) : null, anim: anim !== undefined ? parseInt(anim, 10) : null, off: [off[0] || 0, off[1] || 0], facing: parseInt(m.get(pre + '.facing') || '1', 10), layer: parseInt(m.get(pre + '.layerno') || '0', 10), sc: [sc[0] || 1, sc[1] || sc[0] || 1], run: null };
  }
  font(m, key) { const v = nums(m.get(key)); return v.length ? { no: v[0], bank: v[1] || 0, align: v.length > 2 ? v[2] : 0 } : null; }
  parse() {
    const L = this.sec('Lifebar'), P = this.sec('Powerbar'), Fc = this.sec('Face'), N = this.sec('Name'), T = this.sec('Time'), C = this.sec('Combo'), R = this.sec('Round'), W = this.sec('WinIcon');
    const pos = (m, k) => { const v = nums(m.get(k)); return [v[0] || 0, v[1] || 0]; };
    // Single / Simul / Turns variants of life, face and name tables, indexed by player number (P1..P4)
    const has = n => this.ini.some(x => x.name.toLowerCase() === n.toLowerCase());
    const lifeOf = (M, i) => { const p = 'p' + i; return { has: M.has(p + '.pos'), pos: pos(M, p + '.pos'), bg0: this.elem(M, p + '.bg0'), bg1: this.elem(M, p + '.bg1'), bg2: this.elem(M, p + '.bg2'), mid: this.elem(M, p + '.mid'), front: this.elem(M, p + '.front'), range: nums(M.get(p + '.range.x')) }; };
    const faceOf = (M, i) => { const p = 'p' + i; return { has: M.has(p + '.pos'), pos: pos(M, p + '.pos'), bg: this.elem(M, p + '.bg'), face: this.elem(M, p + '.face'), tm: { has: M.has(p + '.teammate.pos'), pos: pos(M, p + '.teammate.pos'), sp: pos(M, p + '.teammate.spacing'), bg: this.elem(M, p + '.teammate.bg'), face: this.elem(M, p + '.teammate.face'), ko: this.elem(M, p + '.teammate.ko') } }; };
    const nameOf = (M, i) => { const p = 'p' + i; return { has: M.has(p + '.pos'), pos: pos(M, p + '.pos'), font: this.font(M, p + '.name.font'), off: pos(M, p + '.name.offset'), bg: this.elem(M, p + '.bg') }; };
    const kindOf = (l, f, n) => (has(l) ? { life: [1, 2, 3, 4].map(i => lifeOf(this.sec(l), i)), face: [1, 2, 3, 4].map(i => faceOf(this.sec(f), i)), name: [1, 2, 3, 4].map(i => nameOf(this.sec(n), i)) } : null);
    const single = kindOf('Lifebar', 'Face', 'Name');
    this.kinds = { single, simul: kindOf('Simul Lifebar', 'Simul Face', 'Simul Name') || single, turns: kindOf('Turns Lifebar', 'Turns Face', 'Turns Name') || single };
    this.life = single.life.slice(0, 2);
    this.power = [1, 2].map(i => { const p = 'p' + i; return { pos: pos(P, p + '.pos'), bg0: this.elem(P, p + '.bg0'), bg1: this.elem(P, p + '.bg1'), front: this.elem(P, p + '.front'), range: nums(P.get(p + '.range.x')), font: this.font(P, p + '.counter.font'), foff: pos(P, p + '.counter.offset') }; });
    this.face = single.face.slice(0, 2); this.name = single.name.slice(0, 2);
    this.time = { pos: pos(T, 'pos'), font: this.font(T, 'counter.font'), off: pos(T, 'counter.offset'), fpc: parseInt(T.get('framespercount') || '60', 10) };
    // lifebar fonts draw from the glyph top; the combo counter positions text by its baseline
    const comboFonts = new Map([...this.fonts].map(([n, f]) => [n, { size: f.size, width: (t, sc) => f.width(t, sc), draw: (c, t, x, y, bank, al, sx, sy) => f.draw(c, t, x, y - (f.size[1] - 1) * sy, bank, al, sx, sy) }]));
    this.combo = parseCombo(C, 320, comboFonts);
    const gi = (k, d) => (R.has(k) ? parseInt(R.get(k), 10) : d);
    this.cfg = {
      matchWins: gi('match.wins', 2), maxDraws: gi('match.maxdrawgames', 1), startWait: gi('start.waittime', 30), ctrlTime: gi('ctrl.time', 30),
      slowTime: gi('slow.time', 60), overWait: gi('over.waittime', 45), overHit: gi('over.hittime', 10), overWin: gi('over.wintime', 45), overTime: gi('over.time', 210), shutterTime: gi('shutter.time', 15), roundTime: gi('round.time', 0),
      fightTime: gi('fight.time', 15), fightSndTime: gi('fight.sndtime', 15), roundSndTime: gi('round.sndtime', 0), koTime: gi('ko.time', 0), koSndTime: gi('ko.sndtime', 0), winTime: gi('win.time', 60),
    };
    this.rnd = R; this.round = {
      round: [...Array(9)].map((_, i) => this.elem(R, 'round' + (i + 1))), fight: this.elem(R, 'fight'), ko: this.elem(R, 'ko'),
      snd: k => { const v = nums(R.get(k)); return v.length === 2 ? v : null; },
      text: k => ({ font: this.font(R, k + '.font'), text: (R.get(k + '.text') || '').replace(/^"|"$/g, ''), off: pos(R, k + '.offset'), display: parseInt(R.get(k + '.displaytime') || '60', 10) }),
    };
    this.wi = { p: [1, 2].map(i => ({ pos: pos(W, 'p' + i + '.pos'), io: pos(W, 'p' + i + '.iconoffset'), font: this.font(W, 'p' + i + '.counter.font'), foff: pos(W, 'p' + i + '.counter.offset'), icons: Object.fromEntries(['n', 's', 'h', 'throw', 'c', 't', 'suicide', 'teammate', 'perfect'].map(k => [k, this.elem(W, 'p' + i + '.' + k)])) })), upto: parseInt(W.get('useiconupto') || '4', 10) };
    this.fontScale = (this.life[0].bg0 && this.life[0].bg0.sc[0]) || 1;
    this.reset();
  }

  // ---- state
  reset() {
    this.roundT = -1; this.endT = 0; this.shownKO = false; this.sndDone = new Set();
    this.mid = Array(8).fill(1); this.top = Array(8).fill(1); this.midHold = Array(8).fill(0); this.runners = new Map();
  }
  runner(key, animId) { let r = this.runners.get(key); if (!r) { r = new Anim(this.air.get(animId)); this.runners.set(key, r); } return r; }
  playSnd(g, v) { if (v && g.audio) g.audio.play(this.snd, v[0], v[1], { owner: 'lifebar' }); }

  // called once per game tick
  tick(g) {
    const R = g.round; if (!R) return;
    const c = this.cfg;
    if (R.intro > R.cfg.startWait + R.cfg.ctrlTime) { if (this.roundT !== -1 || this.endT) this.reset(); }
    // make sure announcement runners start exactly on their trigger tick
    if (this.roundT + 1 === c.roundTime && R.intro <= R.cfg.ctrlTime) { const el = this.round.round[Math.min(9, R.roundNo) - 1] || this.round.round[0]; if (el) this.runner('round' + R.roundNo, el.anim); }
    if (this.roundT + 1 === 60 + c.fightTime && this.round.fight) this.runner('fight', this.round.fight.anim);
    if (R.finish && this.endT + 1 === c.koTime && R.finish === 'KO' && this.round.ko) this.runner('ko', this.round.ko.anim);
    for (const r of this.runners.values()) r.tick();
    if (R.intro <= R.cfg.ctrlTime && R.intro >= 0 && this.roundT >= -1 && !R.finish) this.roundT++;
    const rt = this.roundT;
    const once = (k, fn) => { if (!this.sndDone.has(k)) { this.sndDone.add(k); fn(); } };
    if (rt >= 0) {
      if (rt === c.roundSndTime) once('r', () => this.playSnd(g, this.round.snd('round' + Math.min(9, R.roundNo) + '.snd')));
      if (rt === 60 + c.fightSndTime) once('f', () => this.playSnd(g, this.round.snd('fight.snd')));
    }
    // outro
    if (R.finish) {
      this.endT++;
      if (this.endT === c.koSndTime + 1 && (R.finish === 'KO')) this.playSnd(g, this.round.snd('ko.snd'));
      if (this.endT === 1 && R.finish === 'DKO') this.playSnd(g, this.round.snd('dko.snd'));
      if (this.endT === 1 && (R.finish === 'TO' || R.finish === 'TODraw')) this.playSnd(g, this.round.snd('to.snd'));
    } else this.endT = 0;
    // life bars: trail follows after a short delay
    g.players.forEach((p, idx) => {
      if (p.minion) return;
      const i = g.teams ? p.pn : idx, lm = p.consts('data.life')[0], v = Math.max(0, p.life) / lm;
      this.top[i] = v;
      if (v < this.mid[i]) { if (p.moveType === 'H' || p.life <= 0) this.midHold[i] = 24; else if (this.midHold[i] > 0) this.midHold[i]--; else this.mid[i] = Math.max(v, this.mid[i] - 0.006); }
      else this.mid[i] = v;
    });
  }

  // ---- drawing helpers
  img(sff, g, n) {
    const k = (sff === this.sff ? 'a' : sff === this.fxSff ? 'f' : 'c' + (sff.__id || (sff.__id = Math.random()))) + g + ',' + n;
    let e = this.cache.get(k);
    if (e === undefined) {
      const sp = sff.sprites.get(g + ',' + n);
      if (!sp || !sp.w) e = null;
      else { const id = spriteToImageData(sp); const c = document.createElement('canvas'); c.width = id.width; c.height = id.height; c.getContext('2d').putImageData(id, 0, 0); e = { c, sp }; }
      this.cache.set(k, e);
    }
    return e;
  }
  blit(ctx, sff, g, n, x, y, facing, sx, sy, fx, fy, trans) {
    const e = this.img(sff, g, n); if (!e) return;
    ctx.save(); ctx.translate(x, y); ctx.scale(facing * sx * (fx ? -1 : 1), sy * (fy ? -1 : 1));
    if (trans) {
      const m = /^AS(\d+)D(\d+)$/.exec(trans);
      if (m) { const sa = Math.min(256, +m[1]) / 256, da = Math.min(256, +m[2]) / 256; ctx.globalAlpha = sa; ctx.globalCompositeOperation = da >= 0.99 ? 'lighter' : 'source-over'; }
      else if (trans === 'A1') { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.5; }
      else if (trans[0] === 'A') ctx.globalCompositeOperation = 'lighter';
      else if (trans === 'S') { ctx.globalCompositeOperation = 'difference'; ctx.globalAlpha = 0.5; }
    }
    ctx.drawImage(e.c, -e.sp.ox, -e.sp.oy); ctx.restore();
  }
  // draw an element (sprite or animation) at base+offset; clip = [x0,x1] optional horizontal clip rect in screen coords
  drawElem(ctx, el, bx, by, clip, sff = this.sff, anim) {
    if (!el) return;
    const x = bx + el.off[0], y = by + el.off[1];
    const c = clip ? () => { ctx.save(); ctx.beginPath(); ctx.rect(clip[0], 0, Math.max(0, clip[1] - clip[0]), 240); ctx.clip(); } : null;
    if (c) c();
    if (el.spr) this.blit(ctx, sff, el.spr[0], el.spr[1], x, y, el.facing, el.sc[0], el.sc[1]);
    else if (el.anim !== null) {
      const r = anim || this.runner('e' + el.anim + '@' + el.layer + '@' + bx + ',' + by, el.anim); const f = r.frame();
      if (f) this.blit(ctx, sff, f.group, f.number, x + f.x * el.sc[0], y + f.y * el.sc[1], el.facing, el.sc[0], el.sc[1], f.flip.includes('H'), f.flip.includes('V'), f.trans);
    }
    if (c) ctx.restore();
  }
  // Ikemen calcBarFillRect for x ranges
  fillRect(pos, range, fill) {
    const desc = range[0] > range[1], r0 = desc ? range[1] : range[0], r1 = desc ? range[0] : range[1];
    const size = (r1 - r0 + 1) * fill;
    const start = desc ? pos + r1 + 1 - size : pos + r0;
    return [start, start + size];
  }
  text(ctx, f, str, x, y, sc) {
    if (!f) return; const fnt = this.fonts.get(f.no); if (!fnt) return;
    fnt.draw(ctx, str, x, y, f.bank, f.align, sc, sc);
  }

  // a character's face sprite at (x, y), scaled like the lifebar says and by the character's own resolution
  drawFace(ctx, g, p, face, x, y, sc = face.sc) {
    const sp = p.c.sff.sprites.get(face.spr[0] + ',' + face.spr[1]), small = face.spr[0] === 9000 && face.spr[1] === 0;
    // the small portrait is 25x25 by convention: stand in a face shot when there is none, shrink one drawn much bigger
    const std = 25, big = small && sp && sp.w && (sp.w * (p.c.ls || 1) > std * 1.3 || sp.h * (p.c.ls || 1) > std * 1.3);
    if (small && (!sp || !sp.w || big)) {
      const key = 'fit' + p.c.name + p.id; let im = this.cache.get(key);
      if (im === undefined) { if (big) { const id = spriteToImageData(sp, this.g_pal(g, p, sp)); im = document.createElement('canvas'); im.width = id.width; im.height = id.height; im.getContext('2d').putImageData(id, 0, 0); } else im = faceShot(p.c.sff); this.cache.set(key, im); }
      if (im) { const w = std * Math.abs(sc[0]), h = std * Math.abs(sc[1]); ctx.save(); ctx.translate(x + face.off[0], y + face.off[1]); ctx.scale(face.facing, 1); ctx.drawImage(im, 0, 0, w, h); ctx.restore(); }
      return;
    }
    if (!sp || !sp.w) return;
    const key = 'face' + p.id + ':' + p.palSel; let e = this.cache.get(key + face.spr);
    if (e === undefined) { const id = spriteToImageData(sp, this.g_pal(g, p, sp)); const c = document.createElement('canvas'); c.width = id.width; c.height = id.height; c.getContext('2d').putImageData(id, 0, 0); e = { c, sp }; this.cache.set(key + face.spr, e); }
    ctx.save(); ctx.translate(x + face.off[0], y + face.off[1]); ctx.scale(face.facing * sc[0] * (p.c.ls || 1), sc[1] * (p.c.ls || 1)); ctx.drawImage(e.c, -sp.ox, -sp.oy); ctx.restore();
  }
  // fighters beyond the screenpack's four bars (3rd member and up): a thin bar with the name beside it, so even 8 a side stay small
  drawExtra(ctx, p, v, W) {
    const w = 54, left = p.side === 0, x = left ? 8 : W - 8 - w, y = 70 + (p.slot - 2) * 7;
    ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(x - 0.5, y - 0.5, w + 1, 4);
    ctx.fillStyle = '#e6c317'; const fw = Math.round(w * v); ctx.fillRect(left ? x : x + w - fw, y, fw, 3);
    ctx.font = '5px sans-serif'; ctx.textAlign = left ? 'left' : 'right'; ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(0,0,0,.8)';
    const tx = left ? x + w + 3 : x - 3; ctx.strokeText(p.c.name, tx, y + 3.5); ctx.fillStyle = '#fff'; ctx.fillText(p.c.name, tx, y + 3.5); ctx.textAlign = 'left';
  }
  draw(ctx, g) {
    const R = g.round, ps = g.players; if (ps.length < 2) return;
    const kinds = [0, 1].map(s => this.kinds[g.lbKind ? g.lbKind(s) : 'single']), fs = this.fontScale, W = 320;
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const bare = g.opts && g.opts.demo && !g.opts.demo.bars;   // the demo fight: announcements only, no bars or clock
    for (let layer = 0; layer <= 2; layer++) {
      (bare ? [] : ps).forEach((p, idx) => {
        if (p.minion) return;
        const i = g.teams ? p.pn : idx, K = kinds[i & 1], lb = K.life[i];
        if (!lb || !lb.has) { if (layer === 2) this.drawExtra(ctx, p, this.top[i] ?? 0, W); return; }
        const v = this.top[i];
        for (const k of ['bg0', 'bg1', 'bg2']) if (lb[k] && lb[k].layer === layer) this.drawElem(ctx, lb[k], lb.pos[0], lb.pos[1]);
        if (lb.range.length === 2) {
          const top = this.fillRect(lb.pos[0], lb.range, v), mid = this.fillRect(lb.pos[0], lb.range, Math.max(v, this.mid[i]));
          const desc = lb.range[0] > lb.range[1];
          const midClip = desc ? [mid[0], top[0]] : [top[1], mid[1]];
          if (lb.mid && lb.mid.layer === layer) this.drawElem(ctx, lb.mid, lb.pos[0], lb.pos[1], midClip);
          if (lb.front && lb.front.layer === layer) this.drawElem(ctx, lb.front, lb.pos[0], lb.pos[1], top);
          if (layer === 2 && p.stun) {   // dizzy / guard meters just under this life bar
            const fr = lb.front, sp = fr && fr.spr && this.sff.sprites.get(fr.spr[0] + ',' + fr.spr[1]), full = this.fillRect(lb.pos[0], lb.range, 1);
            const y = lb.pos[1] + (fr ? fr.off[1] : 0) + (sp && sp.h ? (sp.h - sp.oy) * fr.sc[1] : 10) + 1;
            drawStunBars(g, ctx, p, full[0], full[1], y, desc);
          }
        }
        if (!g.teams || p.slot === 0) {
          const pb = this.power[p.side] || this.power[idx], mx = p.consts('data.power')[0] || 3000, lvMax = Math.floor(mx / 1000);
          for (const k of ['bg0', 'bg1']) if (pb[k] && pb[k].layer === layer) this.drawElem(ctx, pb[k], pb.pos[0], pb.pos[1]);
          const lv = Math.min(lvMax, Math.floor(p.power / 1000)), fill = p.power >= mx ? 1 : (p.power % 1000) / 1000;
          if (pb.front && pb.front.layer === layer && pb.range.length === 2) this.drawElem(ctx, pb.front, pb.pos[0], pb.pos[1], this.fillRect(pb.pos[0], pb.range, fill));
          if (pb.font && layer === 2) this.text(ctx, pb.font, String(lv), pb.pos[0] + pb.foff[0], pb.pos[1] + pb.foff[1], fs);
        }
        const fc = K.face[i];
        if (fc && fc.has) {
          if (fc.bg && fc.bg.layer === layer) this.drawElem(ctx, fc.bg, fc.pos[0], fc.pos[1]);
          if (fc.face && fc.face.layer === layer) this.drawFace(ctx, g, p, fc.face, fc.pos[0], fc.pos[1]);
        }
        const nm = K.name[i];
        if (nm && nm.has && nm.font && layer === 2) this.text(ctx, nm.font, p.c.name, nm.pos[0] + nm.off[0], nm.pos[1] + nm.off[1], fs);
      });
      // Turns: the faces of the team-mates still waiting (and the defeated ones, crossed out)
      if (g.teams) g.teams.forEach((t, side) => {
        const fc = kinds[side].face[side]; if ((t.mode !== 'turns' && t.mode !== 'tag') || t.n < 2 || !fc || !fc.tm.has) return;
        const tm = fc.tm, squeeze = Math.min(1, 3 / (t.n - 1)); let q = 0;   // more than 3 waiting: pack them closer
        t.members.forEach((m, j) => {
          if (j === Math.min(t.idx, t.n - 1) && t.idx < t.n) return;   // the one fighting
          const x = tm.pos[0] + tm.sp[0] * q * squeeze, y = tm.pos[1] + tm.sp[1] * q * squeeze; q++;
          if (tm.bg && tm.bg.layer === layer) this.drawElem(ctx, tm.bg, x, y);
          if (tm.face && tm.face.layer === layer) this.drawFace(ctx, g, m, tm.face, x, y);
          if ((m.out || (t.mode === 'tag' && m.life <= 0)) && tm.ko && tm.ko.layer === layer) this.drawElem(ctx, tm.ko, x, y);
          if (t.mode === 'tag' && layer === 2 && m.life > 0) {   // Tag: how much life each waiting member has
            const w = Math.max(6, Math.min(14, (Math.abs(tm.sp[0]) * squeeze || 15) - 1)), mx = m.consts('data.life')[0], bx = x + (tm.face ? tm.face.off[0] : 0) - w / 2, by = y + (tm.face ? tm.face.off[1] : 0) + 9;
            ctx.fillStyle = 'rgba(0,0,0,.7)'; ctx.fillRect(bx - 0.5, by - 0.5, w + 1, 3); ctx.fillStyle = '#e6c317'; ctx.fillRect(bx, by, w * Math.max(0, m.life) / mx, 2);
          }
        });
      });
      if (layer === 2) this.drawCenter(ctx, g, R, fs, W);
    }
    ctx.restore();
  }
  g_pal(g, p, sp) { return g.palette ? g.palette(p, sp) : null; }

  drawCenter(ctx, g, R, fs, W) {
    const t = this.time;
    const bare = g.opts && g.opts.demo && !g.opts.demo.bars;
    if (t.font && !bare) this.text(ctx, t.font, R ? (R.curTime < 0 ? '' : String(Math.max(0, Math.ceil(R.curTime / t.fpc)))) : '99', t.pos[0] + t.off[0], t.pos[1] + t.off[1], fs);
    if (!R) return;
    // win icons
    if (!bare) this.wi.p.forEach((wp, i) => {
      const w = R.wins[i], n = Math.min(w, this.wi.upto), key = (R.winTypes && R.winTypes[i]) || [];
      for (let k = 0; k < n; k++) { const ty = key[k] || 'n'; const el = wp.icons[ty] || wp.icons.n; if (el) this.drawElem(ctx, el, wp.pos[0] + wp.io[0] * k, wp.pos[1] + wp.io[1] * k); }
      if (w > this.wi.upto && wp.font) this.text(ctx, wp.font, String(w), wp.pos[0] + wp.foff[0], wp.pos[1] + wp.foff[1], fs);
    });
    // round / fight / KO announcements
    const rt = this.roundT, rd = this.round, c = this.cfg;
    if (rt >= c.roundTime && rt >= 0 && !R.finish && R.intro > 0) {
      const el = rd.round[Math.min(9, R.roundNo) - 1] || rd.round[0];
      if (el) { const r = this.runner('round' + R.roundNo, el.anim); if (!r.done || true) this.drawElem(ctx, el, 0, 0, null, this.sff, r); }
    }
    if (rt >= 60 + c.fightTime && !R.finish && R.fightShown < 120) {
      const el = rd.fight; if (el) { const r = this.runner('fight', el.anim); if (!r.done) this.drawElem(ctx, el, 0, 0, null, this.sff, r); }
    }
    if (R.finish === 'KO' && this.endT >= c.koTime) { const el = rd.ko; if (el) { const r = this.runner('ko', el.anim); if (!r.done) this.drawElem(ctx, el, 0, 0, null, this.sff, r); } }
    const say = (key, sub) => { const x = rd.text(key); if (x.font && this.endT < x.display + 30) this.text(ctx, x.font, sub || x.text, x.off[0], x.off[1], fs); };
    if (R.finish === 'DKO' && this.endT > 0) say('dko');
    if ((R.finish === 'TO' || R.finish === 'TODraw') && this.endT > 0) say('to');
    if (R.finish && this.endT >= c.winTime) {
      const ps = g.players;
      if (R.winTeam < 0) say('draw'); else say('win', rd.text('win').text.replace('%s', g.sideName ? g.sideName(R.winTeam) : ps[R.winTeam].c.name));
    }
  }
}

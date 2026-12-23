// MUGEN screenpack ("motif") loader: system.def-style definition, sprites, sounds, fonts (FNT v1 and v2), animations and
// background layers. Behaviour follows Ikemen GO (font.go DrawText / LoadFntSff, motif.go) where noted.
import { parseIni } from './ini.js';
import { parseSff, spriteToImageData } from './sff.js';
import { parseAir } from './air.js';
import { parseSnd } from './snd.js';
import { Fnt } from './lifebar.js';
import { parseCombo } from './combo.js';
import { AnimRunner } from './entities.js';
import { blendOf } from './stage.js';

const dec = b => new TextDecoder('latin1').decode(b);
export const nums = s => (s === undefined || s === '' ? [] : String(s).split(',').map(x => parseFloat(x.trim())).map(x => (Number.isNaN(x) ? 0 : x)));
const strv = s => (s === undefined ? '' : String(s).replace(/^"(.*)"$/, '$1'));

// ---- path resolution inside a loaded file map (lowercased keys; folder loads strip the first segment, zips keep it)
function norm(p) { const out = []; for (const s of p.replace(/\\/g, '/').split('/')) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); } return out.join('/'); }
export function makeResolver(files) {
  const keys = [...files.keys()];
  const find = (rel, ...dirs) => {
    if (!rel) return null;
    const r = rel.replace(/\\/g, '/').toLowerCase();
    for (const d of dirs) { const k = norm((d || '') + '/' + r); if (files.has(k)) return k; }
    const k0 = norm(r); if (files.has(k0)) return k0;
    for (const d of dirs) { const k = norm((d || '') + '/' + r); const m = keys.find(x => x.endsWith('/' + k)); if (m) return m; }
    const m = keys.find(x => x.endsWith('/' + k0)); if (m) return m;
    const base = k0.split('/').pop(); return keys.find(x => x.split('/').pop() === base) || null;
  };
  return { find, get: k => (k ? files.get(k)() : null), keys };
}

// ---- FNT v2: a .def pointing at an SFF whose group-0 sprites are the glyphs (sprite number = character code)
export class FntV2 {
  constructor(def, sff) {
    const d = parseIni(def).find(s => s.name.toLowerCase() === 'def') || { lines: [] };
    const g = k => { const l = d.lines.find(x => x.key === k); return l ? l.value : ''; };
    const sz = nums(g('size')), sp = nums(g('spacing')), of = nums(g('offset'));
    this.size = [sz[0] || 0, sz[1] || 0]; this.spacing = [sp[0] || 0, sp[1] || 0]; this.offset = [of[0] || 0, of[1] || 0];
    this.bankType = g('banktype').toLowerCase(); this.sff = sff; this.cache = new Map();
    this.glyphs = new Map();
    for (const s of sff.sprites.values()) if (s.group === 0 && s.w) this.glyphs.set(s.number, s);
  }
  palette(sp, bank) { return this.sff.palMap.get('0,' + bank) || sp.pal; }
  img(code, bank) {
    const sp = this.glyphs.get(code); if (!sp) return null;
    const b = this.bankType === 'sprite' ? 0 : bank, k = code + ',' + b;
    let c = this.cache.get(k); if (c !== undefined) return c;
    const id = spriteToImageData(sp, sp.rgba ? null : this.palette(sp, b));
    c = document.createElement('canvas'); c.width = id.width; c.height = id.height; c.getContext('2d').putImageData(id, 0, 0); c.sp = sp;
    this.cache.set(k, c); return c;
  }
  cw(code) { if (code === 32) return this.size[0]; const s = this.glyphs.get(code); return s ? s.w : 0; }
  width(text, sx = 1) { let w = 0, n = 0; for (const ch of text) { const cw = this.cw(ch.codePointAt(0)); if (cw + this.spacing[0] > 0) { w += cw; if (n < text.length - 1) w += this.spacing[0]; } n++; } return w * sx; }
  // y is the text baseline reference exactly as Ikemen's DrawText: glyph top = y + offset.y - size.y + 1
  draw(ctx, text, x, y, bank, align, sx = 1, sy = 1) {
    x += this.offset[0] * sx; y += (this.offset[1] - this.size[1] + 1) * sy;
    const wd = this.width(text, sx);
    if (align === 0) x -= wd / 2; else if (align < 0) x -= wd;
    for (const ch of text) {
      const code = ch.codePointAt(0);
      if (code === 32) { x += (this.size[0] + this.spacing[0]) * sx; continue; }
      const im = this.img(code, bank);
      if (!im) { x += (this.size[0] + this.spacing[0]) * sx; continue; }
      const sp = im.sp;
      ctx.drawImage(im, x - sp.ox * sx, y - sp.oy * sy, im.width * sx, im.height * sy);
      x += (sp.w + this.spacing[0]) * sx;
    }
  }
}
// v1 .fnt wrapper so both kinds share draw(ctx, text, x, y, bank, align, sx, sy) with Ikemen's y convention
class FntV1 {
  constructor(f) { this.f = f; this.size = f.size; }
  width(t, sx = 1) { return this.f.width(t, sx); }
  draw(ctx, text, x, y, bank, align, sx = 1, sy = 1) { this.f.draw(ctx, text, x, y - (this.f.size[1] - 1) * sy, bank, align, sx, sy); }
}

export class Motif {
  static async load(files, defKey) {
    const m = new Motif(); const R = makeResolver(files); m.R = R;
    const dir = defKey.includes('/') ? defKey.slice(0, defKey.lastIndexOf('/')) : '';
    const text = dec(await files.get(defKey)()); m.text = text;
    m.ini = parseIni(text);
    m.defKey = defKey; m.dir = dir;
    const info = m.sec('Info'); const lc = nums(info.get('localcoord')); m.W = lc[0] || 320; m.H = lc[1] || 240; m.name = strv(info.get('name'));
    const F = m.sec('Files');
    const fp = (name, ...dd) => R.find(strv(name), dir, ...dd);
    const sprK = fp(F.get('spr'), 'data'); if (!sprK) throw new Error('Screenpack sprite file missing: ' + F.get('spr'));
    m.sff = await parseSff(await R.get(sprK));
    const sndK = fp(F.get('snd'), 'data'); m.snd = sndK ? parseSnd(await R.get(sndK)) : new Map();
    m.anims = parseAir(text);
    m.fonts = new Map();
    const loadFonts = async (files2, dir2, into) => {
      for (let i = 1; i <= 9; i++) {
        const name = strv(files2.get('font' + i)); if (!name) continue;
      const k = R.find(name, dir2, 'data', 'font', 'data/font');
      if (!k) continue;
      try {
        if (/\.fnt$/i.test(k)) into.set(i, new FntV1(new Fnt(await R.get(k))));
        else {
          const dtext = dec(await R.get(k));
          if (/type\s*=\s*truetype/i.test(dtext)) continue;                       // TrueType fonts are not supported (only the infobox uses one)
          const fileLine = /^\s*file\s*=\s*(.+?)\s*(;.*)?$/im.exec(dtext);
          const kd = k.includes('/') ? k.slice(0, k.lastIndexOf('/')) : '';
          const sk = fileLine && R.find(fileLine[1].trim(), kd, 'data', 'font');
          if (sk) into.set(i, new FntV2(dtext, await parseSff(await R.get(sk))));
        }
      } catch (e) { console.warn('font ' + name, e); }
      }
    };
    await loadFonts(F, dir, m.fonts);
    // the pack's own lifebar ([Files] fight): only its combo counter is taken from it
    const fightK = fp(F.get('fight'), 'data');
    if (fightK) {
      try {
        const ini = parseIni(dec(await R.get(fightK)));
        const sec = n => { const x = ini.find(s => s.name.toLowerCase() === n), mp = new Map(); if (x) for (const l of x.lines) if (l.key) mp.set(l.key, l.value); return mp; };
        const fonts = new Map(); await loadFonts(sec('files'), fightK.includes('/') ? fightK.slice(0, fightK.lastIndexOf('/')) : '', fonts);
        m.combo = parseCombo(sec('combo'), nums(sec('info').get('localcoord'))[0] || 320, fonts);
      } catch (e) { console.warn('screenpack lifebar', e); }
    }
    m.cache = new Map(); m.runners = new Map();
    m.title = m.sec('Title Info'); m.select = m.sec('Select Info');
    m.music = { title: m.bgm('title'), select: m.bgm('select'), vs: m.bgm('vs') };
    m.titleBG = m.bgList('TitleBG'); m.selectBG = m.bgList('SelectBG');
    m.versusBG = m.bgList('VersusBG'); m.versusClear = nums(m.sec('VersusBGdef').get('bgclearcolor'));
    m.victoryBG = m.bgList('VictoryBG'); m.victoryClear = nums(m.sec('VictoryBGdef').get('bgclearcolor'));
    m.titleClear = nums(m.sec('TitleBGdef').get('bgclearcolor')); m.selectClear = nums(m.sec('SelectBGdef').get('bgclearcolor'));
    return m;
  }
  sec(name) { const s = this.ini.find(x => x.name.toLowerCase() === name.toLowerCase()); const mp = new Map(); if (s) for (const l of s.lines) if (l.key) mp.set(l.key, l.value); return mp; }
  bgm(pre) {
    const m = this.sec('Music'); const p = strv(m.get(pre + '.bgm')); if (!p) return null;
    return { path: p, vol: parseFloat(m.get(pre + '.bgm.volume') || '100') / 100, loop: m.get(pre + '.bgm.loop') !== '0' };
  }
  async musicUrl(m) {
    if (!m) return null; const k = this.R.find(m.path, ''); if (!k) return null;
    if (!m.url) { const ext = (k.split('.').pop() || '').toLowerCase(); const mime = { mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav' }[ext] || 'audio/mpeg'; m.url = URL.createObjectURL(new Blob([await this.R.get(k)], { type: mime })); }
    return m.url;
  }
  bgList(prefix) {
    const out = [];
    for (const s of this.ini) {
      const n = s.name.toLowerCase();
      if (!n.startsWith(prefix.toLowerCase() + ' ') || n.startsWith(prefix.toLowerCase() + 'def')) continue;
      const g = {}; for (const l of s.lines) if (l.key) g[l.key] = l.value;
      const type = (g.type || 'normal').toLowerCase(); if (type === 'dummy') continue;
      const tile = nums(g.tile), ts = nums(g.tilespacing), vel = nums(g.velocity), st = nums(g.start), win = nums(g.window), delta = nums(g.delta), sprn = nums(g.spriteno), al = nums(g.alpha), sc = nums(g.xscale), scy = nums(g.yscale);
      out.push({
        type, spr: sprn.length ? sprn : null, action: g.actionno !== undefined ? parseInt(g.actionno, 10) : null, layer: parseInt(g.layerno || '0', 10), start: [st[0] || 0, st[1] || 0],
        tile: [tile[0] || 0, tile[1] || 0], spacing: [ts[0] || 0, ts[1] || 0], vel: [vel[0] || 0, vel[1] || 0], window: win.length >= 4 ? win : null, trans: (g.trans || '').toLowerCase(), alpha: al.length ? al : null,
        delta: [delta[0] ?? 1, delta[1] ?? 1], scale: [sc[0] || 1, scy[0] || 1], order: out.length,
      });
    }
    out.forEach(b => { if (b.type === 'anim') b.runner = new AnimRunner(this.anims), b.runner.set(b.action); });
    return out.sort((a, b) => a.layer - b.layer || a.order - b.order);
  }

  // ---- drawing helpers (all coordinates in the motif's own localcoord space)
  img(sff, g, n, mode = 'n') {
    let c = this.cache.get(sff); if (!c) this.cache.set(sff, c = new Map());
    const k = g + ',' + n + ',' + mode; if (c.has(k)) return c.get(k);
    const sp = sff.sprites.get(g + ',' + n); let cv = null;
    if (sp && sp.w) {
      const id = spriteToImageData(sp, null);
      if (mode === 'sil') { const d = id.data; for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 0; }
      if (mode === 'sub') { const d = id.data; for (let i = 0; i < d.length; i += 4) { d[3 + i] = Math.round(Math.max(d[i], d[i + 1], d[i + 2]) * d[i + 3] / 255); d[i] = d[i + 1] = d[i + 2] = 0; } }
      cv = document.createElement('canvas'); cv.width = id.width; cv.height = id.height; cv.getContext('2d').putImageData(id, 0, 0); cv.sp = sp;
    }
    c.set(k, cv); return cv;
  }
  // draw a sprite with its axis at (x, y). opts: sx, sy, facing, trans, alpha
  sprite(ctx, g, n, x, y, o = {}) {
    const bl = o.blend || { m: null, a: 1 };
    const im = this.img(o.sff || this.sff, g, n, bl.m === 'sub' ? 'sub' : 'n'); if (!im) return null;
    const sp = im.sp;
    ctx.save(); ctx.translate(x, y); ctx.scale((o.facing || 1) * (o.sx ?? 1), o.sy ?? 1);
    if (bl.m === 'dim') { const sil = this.img(o.sff || this.sff, g, n, 'sil'); ctx.globalAlpha = (o.alpha ?? 1) * bl.dim; if (sil) ctx.drawImage(sil, -sp.ox, -sp.oy); }   // pass 1: darken what is behind
    if (bl.m === 'add' || bl.m === 'dim') ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = (o.alpha ?? 1) * bl.a;
    ctx.drawImage(im, -sp.ox, -sp.oy); ctx.restore(); return im;
  }
  runner(key, no) { let r = this.runners.get(key); if (!r) { r = new AnimRunner(this.anims); r.set(no); this.runners.set(key, r); } return r; }
  tickRunners() { for (const r of this.runners.values()) { r.tick(); if (r.ended) { r.ended = false; r.elem = r.def ? r.def.loopStart : 0; r.elemTime = 0; } } }
  anim(ctx, key, no, x, y, o = {}) {
    const r = this.runner(key, no), f = r.frame(); if (!f) return;
    this.sprite(ctx, f.group, f.number, x + (f.x || 0) * (o.sx ?? 1) * (o.facing || 1), y + (f.y || 0) * (o.sy ?? 1), { ...o, sx: (o.sx ?? 1) * (f.flip.includes('H') ? -1 : 1), blend: blendOf({}, f) });
  }
  font(ctx, spec, text, x, y, sx = 1, sy = 1) {
    const f = this.fonts.get(spec[0]); if (!f || !text) return;
    f.draw(ctx, text, x, y, spec[1] || 0, spec[2] ?? 0, sx, sy);
  }
  fontWidth(spec, text) { const f = this.fonts.get(spec[0]); return f ? f.width(text, 1) : 0; }

  tickBG(list) {
    for (const b of list) {
      b.t = (b.t || 0) + 1;
      if (b.runner) { b.runner.tick(); if (b.runner.ended) { b.runner.ended = false; b.runner.elem = b.runner.def ? b.runner.def.loopStart : 0; b.runner.elemTime = 0; } }
    }
  }
  resetBG(list) { for (const b of list) b.t = 0; }
  drawBG(ctx, list, layer) {
    const W = this.W, H = this.H;
    for (const b of list) {
      if (b.layer !== layer) continue;
      let g, n, fr = { trans: '', x: 0, y: 0, flip: '' };
      if (b.type === 'anim') { const f = b.runner && b.runner.frame(); if (!f) continue; g = f.group; n = f.number; fr = f; } else if (b.spr) { g = b.spr[0]; n = b.spr[1]; } else continue;
      let bl;
      if (b.trans === 'add' || b.trans === 'add1' || b.trans === 'addalpha') bl = { m: 'add', a: b.trans === 'add1' ? 0.5 : (b.alpha ? Math.min(1, b.alpha[0] / 256) : 1) };
      else if (b.trans === 'sub') bl = { m: 'sub', a: 1 };
      else bl = blendOf({}, fr);
      const im = this.img(this.sff, g, n, bl.m === 'sub' ? 'sub' : 'n'); if (!im) continue;
      const sp = im.sp, sx = b.scale[0], sy = b.scale[1];
      const t = b.t || 0;
      const px = W / 2 + b.start[0] + b.vel[0] * t + (fr.x || 0), py = b.start[1] + b.vel[1] * t + (fr.y || 0);
      const w = im.width * sx, h = im.height * sy, pw = w + b.spacing[0] * sx, ph = h + b.spacing[1] * sy;
      ctx.save();
      if (b.window) { ctx.beginPath(); ctx.rect(b.window[0], b.window[1], b.window[2] - b.window[0] + 1, b.window[3] - b.window[1] + 1); ctx.clip(); }
      const sil = bl.m === 'dim' ? this.img(this.sff, g, n, 'sil') : null;
      const left = px - sp.ox * sx, top = py - sp.oy * sy;
      const tx = b.tile[0], ty = b.tile[1];
      let x0 = left, nx = 1, y0 = top, ny = 1;
      if (tx) { const k = Math.floor((0 - left) / pw) ; x0 = left + k * pw; nx = tx === 1 ? Math.ceil((W - x0) / pw) + 1 : tx; if (tx !== 1) x0 = left; }
      if (ty) { const k = Math.floor((0 - top) / ph); y0 = top + k * ph; ny = ty === 1 ? Math.ceil((H - y0) / ph) + 1 : ty; if (ty !== 1) y0 = top; }
      const ow = tx ? 1 : 0, oh = ty ? 1 : 0;   // overlap tiles by a unit so scaling never leaves seams
      const paint = () => { for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) ctx.drawImage(ctx.__src, Math.floor(x0 + i * pw), Math.floor(y0 + j * ph), w + ow, h + oh); };
      if (sil) { ctx.globalAlpha = bl.dim; ctx.__src = sil; paint(); }
      if (bl.m === 'add' || bl.m === 'dim') ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = bl.a; ctx.__src = im; paint();
      ctx.restore();
    }
  }
}

// Character storyboards (the intro and ending cutscenes of arcade mode): MUGEN's [SceneDef] / [Scene n] format, timed as
// Ikemen GO's storyboard.lua does it. A scene runs end.time + 1 ticks; layers are shown from starttime to endtime; clearcolor
// and layerall.pos carry over to later scenes, layers, fades and backgrounds don't; a scene without bgm keeps the music.
import { parseIni } from './ini.js';
import { parseSff } from './sff.js';
import { parseAir } from './air.js';
import { Motif, makeResolver, FntV2, nums } from './motif.js';
import { Fnt } from './lifebar.js';
import { AnimRunner } from './entities.js';
import { blendOf } from './stage.js';

const dec = b => new TextDecoder('latin1').decode(b);
const strv = s => String(s ?? '').trim().replace(/^"([\s\S]*?)"$/, '$1');
const MIME = { mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav' };

async function loadFont(R, name, dir) {
  const k = R.find(strv(name), dir, 'font', 'data', 'data/font'); if (!k) return null;
  try {
    if (/\.fnt$/i.test(k)) { const f = new Fnt(await R.get(k)); return { size: f.size, draw: (c, t, x, y, bank, al) => f.draw(c, t, x, y - (f.size[1] - 1), bank, al), width: t => f.width(t, 1) }; }
    const text = dec(await R.get(k)), line = /^\s*file\s*=\s*(.+?)\s*(;.*)?$/im.exec(text), kd = k.includes('/') ? k.slice(0, k.lastIndexOf('/')) : '';
    const sk = line && R.find(line[1].trim(), kd); return sk && !/type\s*=\s*truetype/i.test(text) ? new FntV2(text, await parseSff(await R.get(sk))) : null;
  } catch (e) { console.warn('storyboard font ' + name, e); return null; }
}

export class Storyboard {
  // null when the file isn't there or has no scenes
  static async load(files, path, dir = '') {
    const R = makeResolver(files), key = R.find(strv(path), dir); if (!key) return null;
    const text = dec(await R.get(key)), ini = parseIni(text), here = key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : '';
    const sec = n => new Map((ini.find(s => s.name.toLowerCase() === n)?.lines || []).filter(l => l.key).map(l => [l.key, l.value]));
    const def = sec('scenedef'), lc = nums(sec('info').get('localcoord'));
    const m = new Motif();                               // borrows the screenpack's sprite and background drawing
    m.ini = ini; m.anims = parseAir(text); m.W = lc[0] || 320; m.H = lc[1] || 240; m.cache = new Map(); m.runners = new Map();
    const sprK = R.find(strv(def.get('spr')), here, dir); if (!sprK) return null;
    m.sff = await parseSff(await R.get(sprK));
    const sb = new Storyboard(); sb.m = m; sb.W = m.W; sb.H = m.H; sb.fonts = new Map(); sb.urls = [];
    for (let i = 0; i <= 9; i++) if (def.get('font' + i)) { const f = await loadFont(R, def.get('font' + i), here); if (f) sb.fonts.set(i, f); }
    sb.scenes = []; let clear = [0, 0, 0], all = [0, 0];
    for (const s of ini) {
      if (!/^scene(\s+\d+|_\S+)?$/i.test(s.name)) continue;
      const g = new Map(s.lines.filter(l => l.key).map(l => [l.key, l.value]));
      if (g.has('clearcolor')) clear = nums(g.get('clearcolor'));
      if (g.has('layerall.pos')) all = nums(g.get('layerall.pos'));
      const end = parseInt(g.get('end.time') || '0', 10) || 0, layers = [];
      for (let n = 0; n <= 20; n++) {
        const p = 'layer' + n + '.', raw = g.get(p + 'text'), action = g.get(p + 'anim');
        if (raw === undefined && action === undefined) continue;
        const off = nums(g.get(p + 'offset')), st = parseInt(g.get(p + 'starttime') || '0', 10) || 0, et = g.get(p + 'endtime');
        const l = { start: st, end: et === undefined ? end : parseInt(et, 10), x: (all[0] || 0) + (off[0] || 0), y: (all[1] || 0) + (off[1] || 0) };
        if (raw !== undefined) { l.text = strv(raw).replace(/\\n/g, '\n'); l.font = String(g.get(p + 'font') || '').split(',').map(x => x.trim()); l.delay = parseInt(g.get(p + 'textdelay') ?? '2', 10) || 0; }
        else { l.action = parseInt(action, 10); l.runner = new AnimRunner(m.anims); }
        layers.push(l);
      }
      const bg = g.has('bg.name') ? m.bgList(strv(g.get('bg.name'))) : [];
      let music = null;
      if (g.has('bgm')) {
        const name = strv(g.get('bgm')), k = name && R.find(name, here, dir, 'sound');
        if (k) { const url = URL.createObjectURL(new Blob([await R.get(k)], { type: MIME[k.split('.').pop()] || 'audio/mpeg' })); sb.urls.push(url); music = { url, loop: g.get('bgm.loop') !== '0' }; }
      }
      sb.scenes.push({ clear, end, layers, bg, music, fadeIn: parseInt(g.get('fadein.time') || '0', 10) || 0, inCol: nums(g.get('fadein.col')), fadeOut: parseInt(g.get('fadeout.time') || '0', 10) || 0, outCol: nums(g.get('fadeout.col')) });
    }
    if (!sb.scenes.length) return null;
    sb.first = Math.max(0, Math.min(sb.scenes.length - 1, parseInt(def.get('startscene') || '0', 10) || 0));
    sb.enter(sb.first);
    return sb;
  }
  enter(n) {
    this.n = n; this.i = 0; const s = this.scenes[n]; if (!s) { this.done = true; return; }
    for (const l of s.layers) if (l.runner) l.runner.set(l.action);
    this.m.resetBG(s.bg);
    if (s.music || n === this.first) this.music = { spec: s.music };       // picked up (and cleared) by the player of the storyboard
  }
  tick() {
    const s = this.scenes[this.n]; if (!s || this.done) { this.done = true; return; }
    this.m.tickBG(s.bg);
    for (const l of s.layers) if (l.runner && this.i > l.start && this.i <= l.end) l.runner.tick();
    if (++this.i > s.end) this.enter(this.n + 1);
  }
  dispose() { for (const u of this.urls) URL.revokeObjectURL(u); this.urls = []; }
  // drawn into a w x h space, keeping the storyboard's own shape
  draw(ctx, w, h) {
    const s = this.scenes[Math.min(this.n, this.scenes.length - 1)], m = this.m, k = Math.min(w / this.W, h / this.H);
    ctx.save(); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    ctx.translate((w - this.W * k) / 2, (h - this.H * k) / 2); ctx.scale(k, k);
    ctx.beginPath(); ctx.rect(0, 0, this.W, this.H); ctx.clip();
    const rgb = c => `rgb(${c[0] || 0},${c[1] || 0},${c[2] || 0})`;
    ctx.fillStyle = rgb(s.clear); ctx.fillRect(0, 0, this.W, this.H);
    m.drawBG(ctx, s.bg, 0);
    for (const l of s.layers) {
      if (this.i < l.start || this.i > l.end) continue;
      if (l.text !== undefined) { this.drawText(ctx, l, this.i - l.start); continue; }
      const f = l.runner.frame(); if (f) m.sprite(ctx, f.group, f.number, l.x + (f.x || 0), l.y + (f.y || 0), { sx: f.flip.includes('H') ? -1 : 1, sy: f.flip.includes('V') ? -1 : 1, blend: blendOf({}, f) });
    }
    m.drawBG(ctx, s.bg, 1);
    const inA = s.fadeIn && this.i < s.fadeIn ? 1 - this.i / s.fadeIn : 0, outAt = s.end - s.fadeOut, outA = s.fadeOut && this.i >= outAt ? Math.min(1, (this.i - outAt) / s.fadeOut) : 0;
    if (inA > 0 || outA > 0) { ctx.globalAlpha = outA > 0 ? outA : inA; ctx.fillStyle = rgb(outA > 0 ? s.outCol : s.inCol); ctx.fillRect(0, 0, this.W, this.H); }
    ctx.restore();
  }
  drawText(ctx, l, t) {
    const [no, bank = '0', align = '1', r, g, b] = l.font, font = this.fonts.get(parseInt(no, 10));
    const shown = l.delay > 0 ? Math.floor(t / l.delay) + 1 : l.text.length, al = parseInt(align, 10) || 0;
    const px = Math.max(8, Math.round(this.H * 0.036));
    ctx.save(); ctx.font = 'bold ' + px + 'px sans-serif';
    const width = s => (font ? font.width(s) : ctx.measureText(s).width), max = al > 0 ? this.W - l.x - 4 : al < 0 ? l.x - 4 : 2 * Math.min(l.x, this.W - l.x) - 8;
    const lines = [];
    for (const para of l.text.split('\n')) {
      let line = '';
      for (const word of para.split(' ')) { const next = line ? line + ' ' + word : word; if (line && max > 40 && width(next.trim()) > max) { lines.push(line.trim()); line = word; } else line = next; }
      lines.push(line.trim());
    }
    const step = font ? font.size[1] * 1.15 : px * 1.35;
    let left = shown;
    lines.forEach((line, i) => {
      if (left <= 0) return;
      const part = line.slice(0, left); left -= line.length + 1;
      const y = l.y + i * step;
      // the line keeps its place while it is being typed out
      const x = al > 0 ? l.x : al < 0 ? l.x - width(line) : l.x - width(line) / 2;
      if (font) { font.draw(ctx, part, x, y, parseInt(bank, 10) || 0, 1); return; }
      ctx.textAlign = 'left'; ctx.lineJoin = 'round'; ctx.lineWidth = px / 5; ctx.strokeStyle = '#000';
      ctx.fillStyle = r === undefined || r === '' ? '#fff' : `rgb(${+r},${+g},${+b})`;
      ctx.strokeText(part, x, y); ctx.fillText(part, x, y);
    });
    ctx.restore();
  }
}

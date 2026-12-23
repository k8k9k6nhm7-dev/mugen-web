// MUGEN stage: [Camera]/[PlayerInfo]/[Bound]/[StageInfo]/[Shadow] plus BG layers (normal, anim, parallax).
// Camera and background maths follow Ikemen GO's camera.go (Camera.action) and stage.go (backGround.draw).
// Single resolution only: the game world is 320x240, so a stage's own localcoord is folded into `ls`.
import { parseIni } from './ini.js';
import { parseSff, spriteToImageData } from './sff.js';
import { parseAir } from './air.js';

const dec = b => new TextDecoder('latin1').decode(b);
const nums = s => (s === undefined ? [] : String(s).split(',').map(x => parseFloat(x.trim())));
const sec = (ini, name) => ini.find(s => s.name.toLowerCase() === name.toLowerCase());
const val = (s, k) => { const l = s && s.lines.find(x => x.key === k); return l ? l.value.replace(/^"(.*)"$/, '$1') : undefined; };
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

// Effective blend of a BG: its own trans= line, else the current AIR frame's flags (A, A1, S, AS<s>D<d>)
export function blendOf(b, fr) {
  const t = b.trans;
  if (t === 'add' || t === 'add1' || t === 'subadd') return { m: 'add', a: t === 'add1' ? 0.5 : (b.alpha ? clamp(b.alpha[0] / 256, 0, 1) : 1) };
  if (t === 'addalpha') return { m: 'add', a: b.alpha ? clamp(b.alpha[0] / 256, 0, 1) : 1 };
  if (t === 'sub') return { m: 'sub', a: 1 };
  const f = (fr.trans || '').toUpperCase();
  if (!f) return { m: null, a: 1 };
  if (f === 'A') return { m: 'add', a: 1 };
  if (f === 'A1') return { m: 'add', a: 0.5 };
  if (f === 'S') return { m: 'sub', a: 1 };
  const m = /^AS(\d+)D(\d+)$/.exec(f);
  // AS<s>D<d> = dest * d/256 + source * s/256 (Ikemen render.go: darken the dest by d, then add the source by s). A true crossfade (s + d = 256) is a plain alpha blend.
  if (m) { const sa = +m[1] / 256, da = +m[2]; if (da >= 256) return { m: 'add', a: clamp(sa, 0, 1) }; return Math.abs(sa * 256 + da - 256) <= 4 ? { m: 'alpha', a: clamp(sa, 0, 1) } : { m: 'dim', a: clamp(sa, 0, 1), dim: clamp(1 - da / 256, 0, 1) }; }
  return { m: null, a: 1 };
}

export class Stage {
  static async load(files, defKey) {
    const st = new Stage();
    const ini = parseIni(dec(await files.get(defKey)()));
    const dir = defKey.includes('/') ? defKey.slice(0, defKey.lastIndexOf('/') + 1) : '';
    const find = name => {
      if (!name) return null;
      const alt = name.replace(/\\/g, '/').toLowerCase();
      for (const c of [dir + alt, alt]) if (files.has(c)) return files.get(c);
      const base = alt.split('/').pop();
      const k = [...files.keys()].find(x => x.endsWith('/' + alt) || x === alt || x.split('/').pop() === base);
      return k ? files.get(k) : null;
    };
    const num = (s, k, d) => { const v = nums(val(sec(ini, s), k)); return v.length && !Number.isNaN(v[0]) ? v[0] : d; };
    const pair = (s, k, d) => { const v = nums(val(sec(ini, s), k)); return v.length ? [Number.isNaN(v[0]) ? d[0] : v[0], v.length > 1 && !Number.isNaN(v[1]) ? v[1] : (v.length === 1 ? d[1] : d[1])] : d; };
    st.name = val(sec(ini, 'Info'), 'displayname') || val(sec(ini, 'Info'), 'name') || defKey;
    st.info = Object.fromEntries(['name', 'displayname', 'author'].map(k => ['info.' + k, String(val(sec(ini, 'Info'), k) || '').replace(/^"|"$/g, '')]));   // for StageVar()
    st.warnings = [];
    // localcoord: world is 320 wide
    const lc = pair('StageInfo', 'localcoord', [320, 240]);
    st.ls = 320 / lc[0];
    const ls = st.ls;
    // Ikemen camera.go aspectcorrection: a stage wider than the screen's 4:3 (1280x720) is shorter than 240 here, so floor and
    // backgrounds move down together, by half the gap plus whatever overdrawlow doesn't cover.
    const gap = lc[1] * ls - 240;
    st.shiftY = gap < 0 ? -Math.min(0, gap + Math.min(-gap / 2, num('Camera', 'overdrawlow', 0) * ls)) : 0;
    st.zoffset = num('StageInfo', 'zoffset', 0) * ls + st.shiftY;
    st.autoturn = num('StageInfo', 'autoturn', 1) !== 0;
    st.hires = num('StageInfo', 'hires', 0) !== 0;
    st.scale = [num('StageInfo', 'xscale', 1), num('StageInfo', 'yscale', 1)];
    if (st.hires) st.scale = st.scale.map(v => v * 2);   // Ikemen: hires doubles the stage scale (BG positions/deltas are halved at draw)
    const cam = st.cam = {
      startx: num('Camera', 'startx', 0) * ls, starty: num('Camera', 'starty', 0) * ls,
      boundleft: num('Camera', 'boundleft', 0) * ls, boundright: num('Camera', 'boundright', 0) * ls,
      boundhigh: num('Camera', 'boundhigh', 0) * ls, boundlow: num('Camera', 'boundlow', 0) * ls,
      verticalfollow: num('Camera', 'verticalfollow', 0.2), floortension: num('Camera', 'floortension', 0) * ls,
      tension: num('Camera', 'tension', 50) * ls, tensionvel: clamp(num('Camera', 'tensionvel', 1), 0, 20),
      zoomin: num('Camera', 'zoomin', 1), zoomout: num('Camera', 'zoomout', 1), startzoom: num('Camera', 'startzoom', 1),
      zoomindelay: num('Camera', 'zoomindelay', 0), zoominspeed: num('Camera', 'zoominspeed', 1), zoomoutspeed: num('Camera', 'zoomoutspeed', 1),
      boundhighzoomdelta: num('Camera', 'boundhighzoomdelta', 0), verticalfollowzoomdelta: num('Camera', 'verticalfollowzoomdelta', 0),
      yscrollspeed: num('Camera', 'yscrollspeed', 1),
    };
    cam.boundlow = Math.max(cam.boundhigh, cam.boundlow);
    const pi = k => pair('PlayerInfo', k, [0, 0]);
    st.p = [
      { x: num('PlayerInfo', 'p1startx', -70) * ls, y: num('PlayerInfo', 'p1starty', 0) * ls, facing: num('PlayerInfo', 'p1facing', 1) },
      { x: num('PlayerInfo', 'p2startx', 70) * ls, y: num('PlayerInfo', 'p2starty', 0) * ls, facing: num('PlayerInfo', 'p2facing', -1) },
    ];
    st.leftbound = num('PlayerInfo', 'leftbound', -1000) * ls; st.rightbound = num('PlayerInfo', 'rightbound', 1000) * ls;
    st.screenleft = num('Bound', 'screenleft', 15) * ls; st.screenright = num('Bound', 'screenright', 15) * ls;
    const sh = sec(ini, 'Shadow');
    st.shadow = { intensity: sh ? num('Shadow', 'intensity', 128) : 128, color: sh && val(sh, 'color') ? nums(val(sh, 'color')) : [0, 0, 0], yscale: sh ? num('Shadow', 'yscale', 0.4) : 0.4 };
    st.musicName = val(sec(ini, 'Music'), 'bgmusic'); st.musicVol = num('Music', 'bgmvolume', 100);
    const mf = find(st.musicName);
    if (mf) st.music = URL.createObjectURL(new Blob([await mf()], { type: /\.ogg$/i.test(st.musicName) ? 'audio/ogg' : 'audio/mpeg' }));

    const sffRead = find(val(sec(ini, 'BGdef'), 'spr'));
    if (!sffRead) throw new Error('Missing stage sprite file: ' + val(sec(ini, 'BGdef'), 'spr'));
    st.sff = await parseSff(await sffRead());
    st.anims = parseAir(dec(await files.get(defKey)()));
    st.bgs = [];
    for (const s of ini) {
      if (!/^bg\s/i.test(s.name) || /^bgdef$/i.test(s.name)) continue;
      const g = k => val(s, k), f2 = (k, d) => { const v = nums(g(k)); return v.length ? [Number.isNaN(v[0]) ? d[0] : v[0], v.length > 1 && !Number.isNaN(v[1]) ? v[1] : (v.length === 1 && k !== 'start' ? v[0] : d[1])] : d; };
      const type = (g('type') || 'normal').toLowerCase();
      if (type === 'dummy') continue;
      const bg = { name: s.name, type, layer: parseInt(g('layerno') || '0', 10), actionno: g('actionno') !== undefined ? parseInt(g('actionno'), 10) : -1 };
      const sn = nums(g('spriteno')); bg.spr = sn.length ? [sn[0], sn[1] || 0] : null;
      bg.start = f2('start', [0, 0]); bg.delta = f2('delta', [1, 1]);
      bg.scalestart = f2('scalestart', [1, 1]); bg.scaledelta = f2('scaledelta', [0, 0]);
      const zd = nums(g('zoomdelta')); bg.zoomdelta = zd.length ? [zd[0], zd.length > 1 ? zd[1] : zd[0]] : null;
      bg.vel = f2('velocity', [0, 0]); bg.mask = g('mask') === undefined ? 1 : parseInt(g('mask'), 10);
      bg.tile = (() => { const v = nums(g('tile')); return v.length ? [v[0] < 0 ? 1 : (v[0] || 0), v.length > 1 ? (v[1] < 0 ? 1 : v[1] || 0) : 0] : [0, 0]; })();
      bg.spacing = (() => { const v = nums(g('tilespacing')); return v.length ? [v[0] || 0, v.length > 1 ? v[1] || 0 : v[0] || 0] : [0, 0]; })();
      bg.width = g('width') !== undefined ? f2('width', [0, 0]) : [0, 0];
      bg.xscale = g('xscale') !== undefined ? f2('xscale', [1, 1]) : [1, 1];
      bg.yscalestart = parseFloat(g('yscalestart') || '100'); bg.yscaledelta = parseFloat(g('yscaledelta') || '0');
      const tr = (g('trans') || 'none').toLowerCase(); bg.trans = tr;
      const al = nums(g('alpha')); bg.alpha = al.length ? al : null;
      bg.sin = [nums(g('sin.x')), nums(g('sin.y'))];
      // runtime state
      bg.pos = [0, 0]; bg.t = [0, 0]; bg.offset = [0, 0];
      for (const i of [0, 1]) { const q = bg.sin[i]; if (q.length >= 2 && q[1] > 0) bg.t[i] = Math.floor(((q[2] || 0) * q[1] / 360)) % q[1]; }
      if (bg.actionno >= 0) { bg.anim = st.anims.get(bg.actionno); bg.ai = 0; bg.at = 0; }
      st.bgs.push(bg);
    }
    st.bgs.forEach((b, i) => { b.order = i; });
    st.bgs.sort((a, b) => a.layer - b.layer || a.order - b.order);
    st.imgs = new Map();
    st.reset();
    return st;
  }

  reset() {
    for (const b of this.bgs) {
      b.pos = [0, 0]; b.offset = [0, 0];
      for (const i of [0, 1]) { const q = b.sin[i]; b.t[i] = q.length >= 2 && q[1] > 0 ? Math.floor(((q[2] || 0) * q[1] / 360)) % q[1] : 0; }
      if (b.anim) { b.ai = 0; b.at = 0; }
    }
  }
  tick() {
    for (const b of this.bgs) {
      for (const i of [0, 1]) {
        b.pos[i] += b.vel[i];
        const q = b.sin[i];
        if (q.length >= 2 && q[1] > 0) { b.offset[i] = b.pos[i] + q[0] * Math.sin(2 * Math.PI * b.t[i] / q[1]); b.t[i] = (b.t[i] + 1) % q[1]; } else b.offset[i] = b.pos[i];
      }
      if (b.anim && b.anim.frames.length) {
        const fr = b.anim.frames[b.ai];
        if (fr.time >= 0 && ++b.at >= fr.time) { b.at = 0; b.ai++; if (b.ai >= b.anim.frames.length) b.ai = b.anim.loopStart || 0; }
      }
    }
  }
  frameOf(b) {
    if (b.anim) { const f = b.anim.frames[b.ai]; return f ? { g: f.group, n: f.number, x: f.x, y: f.y, flip: f.flip, trans: f.trans } : null; }
    return b.spr ? { g: b.spr[0], n: b.spr[1], x: 0, y: 0, flip: '', trans: '' } : null;
  }
  // sprite as a canvas; 'sub' layers become black with alpha from brightness
  image(g, n, mode) {
    const k = g + ',' + n + ',' + mode;
    let c = this.imgs.get(k); if (c !== undefined) return c;
    const sp = this.sff.sprites.get(g + ',' + n);
    if (!sp || !sp.w) { this.imgs.set(k, null); return null; }
    const id = spriteToImageData(sp, null);
    if (mode === 'sub') { const d = id.data; for (let i = 0; i < d.length; i += 4) { d[3 + i] = Math.round(Math.max(d[i], d[i + 1], d[i + 2]) * d[i + 3] / 255); d[i] = d[i + 1] = d[i + 2] = 0; } }
    c = document.createElement('canvas'); c.width = id.width; c.height = id.height; c.getContext('2d').putImageData(id, 0, 0);
    c.sp = sp; this.imgs.set(k, c); return c;
  }

  // Draw every BG in a layer. cx, cy = camera position (Ikemen's Pos), scl = camera zoom, ctx in 320x240 screen space.
  draw(ctx, layer, cx, cy, scl, shakeY = 0) {
    const bgscl = this.hires ? 0.5 : 1, ls = this.ls, sc = this.scale;
    const zoff = this.zoffset;
    for (const b of this.bgs) {
      if (b.layer !== layer) continue;
      const fr = this.frameOf(b); if (!fr) continue;
      const bl = blendOf(b, fr);
      if (bl.a <= 0) continue;
      const img = this.image(fr.g, fr.n, bl.m === 'sub' ? 'sub' : 'n'); if (!img) continue;
      const sp = img.sp, sx = sc[0] * ls, sy = sc[1] * ls;       // stage scale * localcoord scale
      const parallax = b.type === 'parallax';
      let xscale0 = b.xscale[0], xscale1 = b.xscale[1], xofs = 0, xras = 0;
      const scalestartX = b.scalestart[0];
      if (parallax && (b.width[0] || b.width[1])) {
        xscale0 = b.width[0] / sp.w; xscale1 = b.width[1] / sp.w;
        xofs = Math.abs(scalestartX) * (-b.width[0] / 2 + sp.ox * xscale0);
      } else if (parallax) { xras = (xscale1 - xscale0) / xscale0; xscale1 = xscale0; }
      const dX = Math.max(0, b.delta[0] * bgscl), dY = Math.max(0, b.delta[1] * bgscl);
      let zoomX, zoomY;
      if (b.zoomdelta) { zoomX = scl + (1 - scl) * (1 - b.zoomdelta[0]); zoomY = scl + (1 - scl) * (1 - b.zoomdelta[1]); }
      else { zoomX = Math.max(0, scl + (1 - scl) * (1 - dX)); zoomY = Math.max(0, scl + (1 - scl) * (1 - dY)); }
      let x = (b.start[0] + xofs - cx / sx * b.delta[0] + b.offset[0]) * bgscl;
      const yscroll = cy / scl / sy * b.delta[1];
      let y = b.start[1] - yscroll + b.offset[1];
      const ysd = b.yscalestart + b.yscaledelta * cy; const ys = (100 / (ysd || 100)) * b.scalestart[1] * bgscl;
      const xsAdd = b.scaledelta[0] * cx * b.delta[0] * bgscl / sx;
      y = y * bgscl + ((zoff - shakeY) / zoomY - zoff) / sy;
      const sclx = zoomX * sx, scly = zoomY * sy;
      // pixel scale on screen
      const px = xscale0 * bgscl * (scalestartX + xsAdd) * sclx, py = ys * scly;
      if (!(px > 0) || !(py > 0)) continue;
      // axis position on screen (frame offsets from the AIR data move it too)
      let ax = 160 + sclx * (x + fr.x * 0), ay = scly * y;   // bg x, y are in sprite-scale units
      ax = 160 + sclx * x; ay = scly * y + (this.shiftY || 0);
      ax += fr.x * px; ay += fr.y * py;
      ctx.save();
      ctx.imageSmoothingEnabled = px < 1 || py < 1;
      if (bl.m === 'add') ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = bl.a;
      const flipH = fr.flip.includes('H') ? -1 : 1;
      if (parallax) this.drawParallax(ctx, b, img, sp, ax, ay, px, py, xscale0, xscale1, xras, bgscl, sclx);
      else this.drawNormal(ctx, b, img, sp, ax, ay, px, py, flipH);
      ctx.restore();
    }
  }
  drawNormal(ctx, b, img, sp, ax, ay, px, py, flipH) {
    const w = sp.w * px, h = sp.h * py;
    const tx = b.tile[0], ty = b.tile[1];
    const pw = b.spacing[0] + sp.w, ph = b.spacing[1] + sp.h;          // period in sprite pixels (Ikemen adds the size)
    const perX = (pw > 0 ? pw : sp.w) * px, perY = (ph > 0 ? ph : sp.h) * py;
    const left0 = ax - sp.ox * px, top0 = ay - sp.oy * py;
    let xs = [0], ys = [0];
    if (tx === 1 && perX > 0) { const first = -Math.ceil((left0 + w) / perX), last = Math.ceil((320 - left0) / perX); xs = []; for (let i = first; i <= last; i++) xs.push(i); }
    else if (tx > 1) { xs = []; for (let i = 0; i < Math.min(tx, 64); i++) xs.push(i); }
    if (ty === 1 && perY > 0) { const first = -Math.ceil((top0 + h) / perY), last = Math.ceil((240 - top0) / perY); ys = []; for (let i = first; i <= last; i++) ys.push(i); }
    else if (ty > 1) { ys = []; for (let i = 0; i < Math.min(ty, 64); i++) ys.push(i); }
    for (const iy of ys) for (const ix of xs) {
      const l = left0 + ix * perX, t = top0 + iy * perY;
      if (l > 320 || l + w < 0 || t > 240 || t + h < 0) continue;
      if (flipH < 0) { ctx.save(); ctx.translate(l + w, t); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0, w, h); ctx.restore(); }
      else ctx.drawImage(img, l, t, w, h);
    }
  }
  // Parallax: scale each sprite row horizontally from the top (xscale0) to the bottom (xscale1 / raster shear)
  drawParallax(ctx, b, img, sp, ax, ay, px, py, xs0, xs1, xras, bgscl, sclx) {
    const top = ay - sp.oy * py, rowH = py;
    const first = Math.max(0, Math.floor((0 - top) / rowH)), last = Math.min(sp.h, Math.ceil((240 - top) / rowH));
    if (last <= first) return;
    const step = Math.max(1, Math.round(1 / rowH));
    const ratio1 = xs0 ? xs1 / xs0 : 1;
    for (let r = first; r < last; r += step) {
      const f = sp.h > 1 ? r / (sp.h - 1) : 0;
      let k = 1 + (ratio1 - 1) * f;                               // width ramp (Width=)
      let center = ax;                                             // axis x
      if (xras) { const rs = 1 + xras * f; k *= rs; center = 160 + (ax - 160) * rs; }  // raster ramp (xscale=) also spreads position
      const w = sp.w * px * k, left = center - sp.ox * px * k;
      const dy = top + r * rowH, dh = Math.max(rowH * step, 1);
      const rw = w;
      if (b.tile[0]) {
        const per = ((b.spacing[0] > 0 ? b.spacing[0] : 0) + sp.w) * px * k;
        if (per <= 0) continue;
        let l = left - Math.ceil((left + rw) / per) * per; l = left - Math.ceil((left - 0) / per) * per - per;
        for (; l < 320; l += per) if (l + rw > 0) ctx.drawImage(img, 0, r, sp.w, Math.min(step, sp.h - r), l, dy, rw, dh);
      } else ctx.drawImage(img, 0, r, sp.w, Math.min(step, sp.h - r), left, dy, rw, dh);
    }
  }
}

// ---- Camera: a direct port of Ikemen's Camera.action for the fighting view (no Z axis, 320x240 world)
export class StageCamera {
  constructor(st) {
    this.st = st; const c = st.cam;
    this.c = c; this.half = 160;
    this.c.zoomin = Math.max(c.zoomin, c.zoomout);
    const xmin = 320 / (320 - (c.boundleft) + c.boundright);
    this.minScale = Math.max(c.zoomout, Math.min(c.zoomin, xmin));
    this.maxRight = c.boundright + this.half / c.zoomout; this.minLeft = c.boundleft - this.half / c.zoomout;
    this.zoomEnabled = c.zoomin !== 1 || c.zoomout !== 1;
    this.init();
  }
  init() {
    const c = this.c;
    this.x = c.startx; this.y = c.starty; this.scale = c.startzoom; this.ywb = this.y;
    this.zoomDelay = c.zoomindelay; this.skip = true;
    this.leftest = this.rightest = 0; this.highest = 0; this.lowest = 0; this.lvel = this.rvel = 0;
    this.update([], true);
  }
  get screenLeft() { return this.x - this.half / this.scale; }
  get screenTop() { return this.y - this.st.zoffset / this.scale; }
  groundLevel() { return this.st.zoffset; }
  // players -> tracking, then the camera step
  update(players, snap) {
    const c = this.c, half = this.half;
    let l = Infinity, r = -Infinity, hi = Infinity, lo = -Infinity, lv = 0, rv = 0;
    for (const p of players) {
      if (!p || p.assert && p.assert.has('noautoturn') && false) continue;
      const front = (p.consts('size.screen.front') || [p.widthFront()])[0] || p.widthFront(), back = (p.consts('size.screen.back') || [p.widthBack()])[0] || p.widthBack();
      let el = -back, er = front; if (p.facing < 0) { el = -front; er = back; }
      const vel = p.vel[0] * p.facing;
      if (p.pos[0] + el < l) { l = p.pos[0] + el; lv = vel; }
      if (p.pos[0] + er > r) { r = p.pos[0] + er; rv = vel; }
      hi = Math.min(hi, p.pos[1]); lo = Math.max(lo, p.pos[1]);
    }
    if (l === Infinity) { l = this.leftest; r = this.rightest; hi = this.highest; lo = this.lowest; lv = this.lvel; rv = this.rvel; }
    this.leftest = l; this.rightest = r; this.highest = hi; this.lowest = lo; this.lvel = lv; this.rvel = rv;
    const scale = this.scale; let newX = this.x, newY = this.y / scale, newScale = scale;
    const oldY = this.y / scale;
    const tension = Math.max(0, c.tension);
    const oldLeft = this.x - half / scale, oldRight = this.x + half / scale;
    let tl = oldLeft, tr = oldRight;
    if (this.leftest < tl + tension) { const diff = tl - Math.max(this.leftest - tension, this.minLeft); tl = Math.max(this.leftest - tension, this.minLeft); tr = Math.max(oldRight - diff, Math.min(this.rightest + tension, this.maxRight)); }
    else if (this.rightest > tr - tension) { const diff = tr - Math.min(this.rightest + tension, this.maxRight); tr = Math.min(this.rightest + tension, this.maxRight); tl = Math.min(oldLeft - diff, Math.max(this.leftest - tension, this.minLeft)); }
    if (half * 2 / (tr - tl) < c.zoomout) {
      const rL = Math.max(tl + tension - this.leftest, 0), rR = Math.max(this.rightest - (tr - tension), 0);
      let diff = 2 * ((tr - tl) / 2 - half / c.zoomout);
      if (rL > rR) { const d2 = rL - rR; tr -= Math.min(d2, diff); diff -= Math.min(d2, diff); }
      else if (rR > rL) { const d2 = rR - rL; tl += Math.min(d2, diff); diff -= Math.min(d2, diff); }
      tl += diff / 2; tr -= diff / 2;
      const sl = this.st.screenleft, sr = this.st.screenright;
      if (this.leftest - tl < sl) {
        let d = Math.min(sl - (this.leftest - tl), tl - this.minLeft);
        if (tr - this.rightest < sr) d -= Math.min(sr - (tr - this.rightest), this.maxRight - tr);
        tl -= d; tr -= d;
      } else if (tr - this.rightest < sr) { const d = Math.min(sr - (tr - this.rightest), this.maxRight - tr); tl += d; tr += d; }
    }
    const maxScale = c.zoomin;
    if (half * 2 / (tr - tl) < maxScale) {
      if (this.zoomDelay > 0) this.zoomDelay--;
      else {
        let dl = Math.max(this.leftest - tension - tl, 0), dr = Math.min(this.rightest + tension - tr, 0);
        if (half * 2 / ((tr + dr) - (tl + dl)) > maxScale) {
          const span = (tr + dr) - (tl + dl) - half * 2 / maxScale, den = dl - dr || 1;
          const t1 = dl / den * span, t2 = dr / den * span; dl += t1; dr += t2;
        }
        if (half * 2 / ((tr + dr) - (tl + dl)) > scale) { tl += dl; tr += dr; } else this.zoomDelay = c.zoomindelay;
      }
    } else this.zoomDelay = c.zoomindelay;
    const targetX = (tl + tr) / 2, targetScale = Math.min(half * 2 / (tr - tl), maxScale);
    const vf = Math.max(c.verticalfollow, 0) + (targetScale - c.zoomout) * Math.max(c.verticalfollowzoomdelta, 0);
    const targetY = (this.highest + c.floortension) * vf;
    let ywb = this.ywb;
    if (this.skip) { ywb = targetY; newY = ywb; }
    else {
      for (let i = 0; i < 3; i++) {
        ywb = ywb * 0.85 + targetY * 0.15; if (Math.abs(targetY - ywb) < 1) ywb = targetY;
        if (Math.abs(newY - ywb) < 5.5) newY = ywb;
        else if (newY > ywb) { newY -= 0.5; newY -= (newY - ywb) * vf / 10; } else { newY += 0.5; newY += (ywb - newY) * vf / 10; }
      }
    }
    this.ywb = ywb;
    let nl = oldLeft, nr = oldRight;
    if (this.skip) { nl = tl; nr = tr; }
    else {
      const diff = 320 / 3200, tv = c.tensionvel;
      for (let i = 0; i < 3; i++) {
        nl += (tl - nl) * 0.05 * tv; nr += (tr - nr) * 0.05 * tv;
        const dL = tl - nl, dR = tr - nr;
        if (Math.abs(dL) <= diff * tv) nl = tl; else nl += dL > 0 ? diff * tv : -diff * tv;
        if (nl - oldLeft > 0 && nl - oldLeft < this.rvel) nl = Math.min(oldLeft + this.rvel, tl); else if (nl - oldLeft < 0 && nl - oldLeft > this.lvel) nl = Math.max(oldLeft + this.lvel, tl);
        if (Math.abs(dR) <= diff * tv) nr = tr; else nr += dR > 0 ? diff * tv : -diff * tv;
        if (nr - oldRight > 0 && nr - oldRight < this.rvel) nr = Math.min(oldRight + this.rvel, tr); else if (nr - oldRight < 0 && nr - oldRight > this.lvel) nr = Math.max(oldRight + this.lvel, tr);
      }
    }
    newScale = Math.min(half * 2 / (nr - nl), c.zoomin);
    // hard limits (zoom speed reduction only applies when a zoom speed < 1 is set)
    nl = Math.max(nl, this.minLeft); nr = Math.min(nr, this.maxRight);
    newScale = Math.max(Math.min(half * 2 / (nr - nl), c.zoomin), c.zoomout);
    newX = (nl + nr) / 2;
    const yd = newY - oldY; if (!(Math.abs(yd) < 5e-5 || c.yscrollspeed < 0 || c.yscrollspeed >= 1)) newY = oldY + yd * c.yscrollspeed;
    newY = Math.min(Math.max(newY, c.boundhigh), c.boundlow) * newScale;
    this.x = newX; this.y = newY; this.scale = newScale; this.skip = false;
  }
  // player horizontal limits for this frame
  limits() {
    const lo = this.screenLeft + this.st.screenleft, hi = this.screenLeft + 320 / this.scale - this.st.screenright;
    let a = lo, b = hi; if (a > b) { a = b = (a + b) / 2; }
    if (Math.abs(this.maxRight - b) < 1e-4) b = this.maxRight; if (Math.abs(this.minLeft - a) < 1e-4) a = this.minLeft;
    return [a, b];
  }
}

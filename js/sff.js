// SFF v1/v2 sprite file decoder. Formats follow Ikemen GO's image.go.
const u16 = (d, o) => d[o] | (d[o + 1] << 8);
const u32 = (d, o) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;
const s16 = (d, o) => (u16(d, o) << 16) >> 16;

function rlePcx(src, w, h, bpl) {
  const out = new Uint8Array(w * h);
  let i = 0;
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < bpl && i < src.length) {
      let n = 1, d = src[i++];
      if (d >= 0xc0) { n = d & 0x3f; d = src[i++]; }
      for (; n > 0 && x < bpl; n--, x++) if (x < w) out[y * w + x] = d;
    }
  }
  return out;
}
function rle8(src, w, h) {
  const out = new Uint8Array(w * h);
  let i = 0, j = 0;
  while (j < out.length && i < src.length) {
    let n = 1, d = src[i++];
    if ((d & 0xc0) === 0x40) { n = d & 0x3f; d = src[i++]; }
    for (; n > 0 && j < out.length; n--) out[j++] = d;
  }
  return out;
}
function rle5(src, w, h) {
  const out = new Uint8Array(w * h);
  let i = 0, j = 0;
  const last = src.length - 1;
  while (j < out.length && i <= last) {
    let rl = src[i]; if (i < last) i++;
    let dl = src[i] & 0x7f, c = 0;
    if (src[i] >> 7) { if (i < last) i++; c = src[i]; }
    if (i < last) i++;
    for (;;) {
      if (j < out.length) out[j++] = c;
      if (--rl < 0) {
        if (--dl < 0) break;
        c = src[i] & 0x1f; rl = src[i] >> 5;
        if (i < last) i++;
      }
    }
  }
  return out;
}
function lz5(src, w, h) {
  const out = new Uint8Array(w * h);
  const last = src.length - 1;
  let i = 0, j = 0, n = 0;
  let ct = src[i], cts = 0, rb = 0, rbc = 0;
  if (i < last) i++;
  while (j < out.length && i <= last) {
    let d = src[i]; if (i < last) i++;
    if (ct & (1 << cts)) {
      if ((d & 0x3f) === 0) {
        d = ((d << 2) | src[i]) + 1; if (i < last) i++;
        n = src[i] + 2; if (i < last) i++;
      } else {
        rb |= (d & 0xc0) >> rbc; rbc += 2;
        n = d & 0x3f;
        if (rbc < 8) { d = src[i] + 1; if (i < last) i++; }
        else { d = rb + 1; rb = 0; rbc = 0; }
      }
      for (;;) {
        if (j < out.length) { out[j] = j - d >= 0 ? out[j - d] : 0; j++; }
        if (--n < 0) break;
      }
    } else {
      if ((d & 0xe0) === 0) { n = src[i] + 8; if (i < last) i++; }
      else { n = d >> 5; d &= 0x1f; }
      for (; n > 0; n--) if (j < out.length) out[j++] = d;
    }
    if (++cts >= 8) { ct = src[i]; cts = 0; if (i < last) i++; }
  }
  return out;
}

// Decode a PNG sprite (SFFv2 formats 10-12) with the browser. Returns {rgba} or {pix,pal}.
async function decodePng(bytes) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
  return { w: bmp.width, h: bmp.height, rgba: g.getImageData(0, 0, bmp.width, bmp.height).data };
}

// Indexed (8-bit) PNG: return the raw palette indices, because SFF v2 supplies the palette separately.
async function decodePng8(bytes) {
  const u32b = o => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
  let o = 8, w = 0, h = 0, depth = 8, ctype = 3; const idat = [];
  while (o + 8 <= bytes.length) {
    const len = u32b(o), type = String.fromCharCode(bytes[o + 4], bytes[o + 5], bytes[o + 6], bytes[o + 7]);
    if (type === 'IHDR') { w = u32b(o + 8); h = u32b(o + 12); depth = bytes[o + 16]; ctype = bytes[o + 17]; }
    else if (type === 'IDAT') idat.push(bytes.subarray(o + 8, o + 8 + len));
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (ctype !== 3 && ctype !== 0) return null;
  const tot = idat.reduce((a, b) => a + b.length, 0), all = new Uint8Array(tot); let q = 0; for (const c of idat) { all.set(c, q); q += c.length; }
  const raw = new Uint8Array(await new Response(new Blob([all]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const bpl = Math.ceil(w * depth / 8), pix = new Uint8Array(w * h), prev = new Uint8Array(bpl), cur = new Uint8Array(bpl);
  let r = 0;
  for (let y = 0; y < h; y++) {
    const ft = raw[r++];
    for (let x = 0; x < bpl; x++) {
      const v = raw[r++], a = x ? cur[x - 1] : 0, b = prev[x], c = x ? prev[x - 1] : 0;
      let pr = 0;
      if (ft === 1) pr = a; else if (ft === 2) pr = b; else if (ft === 3) pr = (a + b) >> 1;
      else if (ft === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[x] = (v + pr) & 255;
    }
    for (let x = 0; x < w; x++) pix[y * w + x] = depth === 8 ? cur[x] : (cur[(x * depth) >> 3] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
    prev.set(cur);
  }
  return { w, h, pix };
}

const pack = (r, g, b, a) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0; // little-endian RGBA in a Uint32

export async function parseSff(buf) {
  const d = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const sig = String.fromCharCode(...d.subarray(0, 11));
  if (sig !== 'ElecbyteSpr') throw new Error('Not an SFF file');
  const ver = d[15];
  const sff = { version: ver, sprites: new Map(), palettes: [], palKeys: [], palMap: new Map(), list: [] };
  const key = (g, n) => g + ',' + n;
  if (ver === 1) {
    const num = u32(d, 20);
    let ofs = u32(d, 24), prev = null;
    for (let i = 0; i < num && ofs + 32 <= d.length; i++) {
      const next = u32(d, ofs), size = u32(d, ofs + 4);
      const sp = { group: u16(d, ofs + 12), number: u16(d, ofs + 14), ox: s16(d, ofs + 8), oy: s16(d, ofs + 10) };
      const link = u16(d, ofs + 16), same = d[ofs + 18];
      if (size === 0) {
        const src = sff.list[link];
        if (src) Object.assign(sp, { w: src.w, h: src.h, pix: src.pix, pal: src.pal });
        else { sp.w = sp.h = 0; sp.pix = new Uint8Array(0); sp.pal = new Uint32Array(256); }
      } else {
        const start = ofs + 32, hdr = start;
        const w = u16(d, hdr + 8) - u16(d, hdr + 4) + 1, h = u16(d, hdr + 10) - u16(d, hdr + 6) + 1;
        const enc = d[hdr + 2], bpl = u16(d, hdr + 66);
        const blockEnd = next > ofs ? next : ofs + 32 + size;
        const first = !prev || (sp.group === 0 && sp.number === 0);
        const dataStart = hdr + 128;
        let palOfs = -1;
        if (same && prev) palOfs = blockEnd;
        else {
          for (let p = blockEnd - 769; p >= dataStart; p--) if (d[p] === 0x0c) { palOfs = p; break; }
          if (palOfs < 0) palOfs = blockEnd - 769;
        }
        const rleEnd = same && prev ? blockEnd : palOfs;
        const raw = d.subarray(dataStart, Math.max(dataStart, rleEnd));
        sp.w = w; sp.h = h;
        sp.pix = enc === 1 ? rlePcx(raw, w, h, bpl) : raw.slice(0, w * h);
        if (same && prev) sp.pal = prev.pal;
        else {
          const pal = new Uint32Array(256);
          const po = palOfs + 1;
          for (let c = 0; c < 256; c++) pal[c] = pack(d[po + c * 3], d[po + c * 3 + 1], d[po + c * 3 + 2], c === 0 ? 0 : 255);
          sp.pal = pal;
        }
        prev = sp;
      }
      sff.list.push(sp);
      const k = key(sp.group, sp.number);
      if (!sff.sprites.has(k)) sff.sprites.set(k, sp);
      ofs = next;
      if (next === 0) break;
    }
  } else if (ver === 2) {
    const sofs = u32(d, 36), num = u32(d, 40), pofs = u32(d, 44), npal = u32(d, 48), lofs = u32(d, 52), tofs = u32(d, 60);
    const forceAlpha = d[13] === 0;
    for (let i = 0; i < npal; i++) {
      const h = pofs + i * 16;
      const link = u16(d, h + 6), po = u32(d, h + 8), psz = u32(d, h + 12);
      const pkey = u16(d, h) + ',' + u16(d, h + 2);
      sff.palKeys.push(pkey);
      if (psz === 0) { const lp = sff.palettes[link] || new Uint32Array(256); sff.palettes.push(lp); if (!sff.palMap.has(pkey)) sff.palMap.set(pkey, lp); continue; }
      const cnt = Math.min(256, Math.max(16, psz >> 2));
      const pal = new Uint32Array(256);
      for (let c = 0; c < Math.min(cnt, psz >> 2); c++) {
        const o = lofs + po + c * 4;
        const a = forceAlpha ? (c === 0 ? 0 : 255) : d[o + 3];
        pal[c] = pack(d[o], d[o + 1], d[o + 2], a);
      }
      sff.palettes.push(pal);
      if (!sff.palMap.has(pkey)) sff.palMap.set(pkey, pal);
    }
    const jobs = [];
    for (let i = 0; i < num; i++) {
      const h = sofs + i * 28;
      const sp = { group: u16(d, h), number: u16(d, h + 2), w: u16(d, h + 4), h: u16(d, h + 6), ox: s16(d, h + 8), oy: s16(d, h + 10) };
      const link = u16(d, h + 12), fmt = d[h + 14];
      const ofs = u32(d, h + 16) + ((u16(d, h + 26) & 1) ? tofs : lofs), size = u32(d, h + 20), palIdx = u16(d, h + 24);
      sp.palIdx = palIdx; sp.pal = sff.palettes[palIdx] || new Uint32Array(256);
      if (size === 0) {
        const src = sff.list[link];
        sp._link = link;
        if (src) Object.assign(sp, { w: src.w, h: src.h, pix: src.pix, rgba: src.rgba, pal: sp.pal.some(v => v) ? sp.pal : src.pal, palIdx: src.palIdx });
        else sp.pix = new Uint8Array(0);
      } else if (fmt === 0) sp.pix = d.slice(ofs, ofs + size);
      else if (fmt >= 2 && fmt <= 4) {
        const src = d.subarray(ofs + 4, ofs + size);
        sp.pix = fmt === 2 ? rle8(src, sp.w, sp.h) : fmt === 3 ? rle5(src, sp.w, sp.h) : lz5(src, sp.w, sp.h);
      } else if (fmt >= 10 && fmt <= 12) {
        jobs.push((fmt === 10 ? decodePng8(d.subarray(ofs + 4, ofs + size)).then(r => (r ? { w: r.w, h: r.h, pix: r.pix } : decodePng(d.subarray(ofs + 4, ofs + size)))) : decodePng(d.subarray(ofs + 4, ofs + size))).then(r => { sp.w = r.w; sp.h = r.h; sp.rgba = r.rgba || null; sp.pix = r.pix || null; }).catch(() => { sp.pix = new Uint8Array(sp.w * sp.h); }));
      } else sp.pix = new Uint8Array(sp.w * sp.h);
      sff.list.push(sp);
      const k = key(sp.group, sp.number);
      if (!sff.sprites.has(k)) sff.sprites.set(k, sp);
    }
    await Promise.all(jobs);
    for (const sp of sff.list) if (sp._link !== undefined) { const src = sff.list[sp._link]; if (src && !sp.pix && !sp.rgba) Object.assign(sp, { w: src.w, h: src.h, pix: src.pix, rgba: src.rgba }); delete sp._link; }
  } else throw new Error('Unsupported SFF version ' + ver);
  return sff;
}

// Build ImageData for a sprite. palOverride (Uint32Array 256) replaces the sprite palette.
export function spriteToImageData(sp, palOverride) {
  const w = Math.max(1, sp.w), h = Math.max(1, sp.h);
  const img = new ImageData(w, h);
  if (sp.rgba) { img.data.set(sp.rgba); return img; }
  const out = new Uint32Array(img.data.buffer), pal = palOverride || sp.pal;
  for (let i = 0; i < sp.pix.length && i < out.length; i++) { const c = sp.pix[i]; out[i] = c === 0 ? 0 : pal[c]; }
  return img;
}

// Parse a 768-byte .act palette (stored in reverse order) into a 256-entry palette
export function parseAct(bytes) {
  const pal = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { const o = (255 - i) * 3; pal[i] = pack(bytes[o], bytes[o + 1], bytes[o + 2], i === 0 ? 0 : 255); }
  return pal;
}

import { parseSff, spriteToImageData, parseAct } from './sff.js';
import { parseIni, iniGet } from './ini.js';
import { parseAir } from './air.js';
import { readZip } from './zip.js';

const $ = id => document.getElementById(id);
const log = m => { $('log').textContent = m; };
const cv = $('view'), ctx = cv.getContext('2d');
let files = null, sff = null, anims = null, palettes = [], palIdx = 0, cur = null, fi = 0, ft = 0;
const imgCache = new Map();

async function load(map, label) {
  files = map;
  const defs = [...files.keys()].filter(k => k.endsWith('.def') && !k.includes('/stages/'));
  // Prefer a .def whose [Files] section references an sff
  let def = null, ini = null, dir = '';
  for (const k of defs) {
    const text = new TextDecoder('latin1').decode(await files.get(k)());
    const s = parseIni(text);
    if (iniGet(s, 'Files', 'sprite')) { def = k; ini = s; dir = k.includes('/') ? k.slice(0, k.lastIndexOf('/') + 1) : ''; break; }
  }
  if (!def) return log('No character .def with a [Files] section found.');
  const find = async name => {
    const want = (dir + name.replace(/\\/g, '/')).toLowerCase();
    const alt = name.replace(/\\/g, '/').toLowerCase();
    const k = files.has(want) ? want : [...files.keys()].find(x => x.endsWith('/' + alt) || x === alt);
    return k ? files.get(k)() : null;
  };
  const sprName = iniGet(ini, 'Files', 'sprite'), animName = iniGet(ini, 'Files', 'anim');
  const sb = await find(sprName);
  if (!sb) return log('Missing sprite file ' + sprName);
  const t0 = performance.now();
  sff = await parseSff(sb);
  const ab = await find(animName || '');
  anims = ab ? parseAir(new TextDecoder('latin1').decode(ab)) : new Map();
  palettes = [{ name: 'Embedded', pal: null }];
  for (let i = 1; i <= 12; i++) {
    const p = iniGet(ini, 'Files', 'pal' + i); if (!p) continue;
    const b = await find(p); if (b && b.length >= 768) palettes.push({ name: 'pal' + i + ' (' + p + ')', pal: parseAct(b) });
  }
  $('pal').innerHTML = palettes.map((p, i) => `<option value="${i}">${p.name}</option>`).join('');
  palIdx = 0; imgCache.clear();
  $('name').textContent = (iniGet(ini, 'Info', 'displayname') || iniGet(ini, 'Info', 'name') || label) + ` | SFF v${sff.version}, ${sff.list.length} sprites, ${anims.size} anims, ${(performance.now() - t0) | 0}ms`;
  log('Loaded ' + def);
  $('list').innerHTML = '';
  for (const id of [...anims.keys()].sort((a, b) => a - b)) {
    const d = document.createElement('div'); d.textContent = 'Action ' + id + ' (' + anims.get(id).frames.length + ' frames)';
    d.onclick = () => { cur = anims.get(id); fi = 0; ft = 0; };
    $('list').append(d);
  }
  cur = anims.get(0) || anims.values().next().value; fi = 0; ft = 0;
}

function frameImage(sp) {
  const k = sp.group + ',' + sp.number + ':' + palIdx;
  let im = imgCache.get(k);
  if (!im) {
    const id = spriteToImageData(sp, palettes[palIdx] && palettes[palIdx].pal);
    const c = document.createElement('canvas'); c.width = id.width; c.height = id.height;
    c.getContext('2d').putImageData(id, 0, 0); im = c; imgCache.set(k, im);
  }
  return im;
}

function tick() {
  ctx.clearRect(0, 0, cv.width, cv.height);
  const gx = cv.width / 2, gy = cv.height - 60, S = 2;
  ctx.strokeStyle = '#555'; ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(cv.width, gy); ctx.moveTo(gx, 0); ctx.lineTo(gx, cv.height); ctx.stroke();
  if (cur && cur.frames.length) {
    const f = cur.frames[fi], sp = sff.sprites.get(f.group + ',' + f.number);
    if (sp && sp.w) {
      const flipH = f.flip.includes('H'), flipV = f.flip.includes('V');
      ctx.save(); ctx.translate(gx + f.x * S, gy + f.y * S); ctx.scale(flipH ? -S : S, flipV ? -S : S);
      ctx.drawImage(frameImage(sp), -sp.ox, -sp.oy); ctx.restore();
    }
    if ($('boxes').checked) {
      const draw = (bx, col) => { ctx.strokeStyle = col; for (const [x1, y1, x2, y2] of bx) ctx.strokeRect(gx + x1 * S, gy + y1 * S, (x2 - x1) * S, (y2 - y1) * S); };
      draw(f.clsn2, '#4af'); draw(f.clsn1, '#f44');
    }
    ctx.fillStyle = '#ccc'; ctx.fillText(`Action ${cur.id}  frame ${fi + 1}/${cur.frames.length}  sprite ${f.group},${f.number}`, 8, 14);
    if (f.time >= 0 && ++ft >= f.time) { ft = 0; fi++; if (fi >= cur.frames.length) fi = cur.loopStart; }
  }
  requestAnimationFrame(tick);
}
// Frames advance once per rendered frame (about 60/s); a real engine will use a fixed 60Hz clock.
requestAnimationFrame(tick);

$('pal').onchange = e => { palIdx = +e.target.value; imgCache.clear(); };
$('zip').onchange = async e => { const f = e.target.files[0]; if (f) { log('Reading zip...'); try { await load(await readZip(await f.arrayBuffer()), f.name); } catch (x) { log('Error: ' + x.message); } } };
$('dir').onchange = async e => {
  const m = new Map();
  for (const f of e.target.files) { const p = f.webkitRelativePath.split('/').slice(1).join('/').toLowerCase(); m.set(p, async () => new Uint8Array(await f.arrayBuffer())); }
  try { await load(m, 'folder'); } catch (x) { log('Error: ' + x.message); }
};
window.mugenLoad = load;

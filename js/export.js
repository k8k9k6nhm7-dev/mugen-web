// "Export game": everything loaded in this visit (screenpack, characters, stages, lifebar) and the engine itself, written
// into one .html file that opens straight on the title screen. Files are stored compressed and unpacked only when read.
const RANK = { char: 0, stage: 1, lifebar: 2, screenpack: 3 };

const b64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
const pack = async bytes => b64(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).blob());
const json = v => JSON.stringify(v).replace(/</g, '\\u003c');
const text = async url => { const r = await fetch(url); if (!r.ok) throw new Error('Could not read ' + url); return r.text(); };

// the engine's modules, found by following the imports from play.js
async function modules() {
  const out = {}, todo = ['play.js'];
  while (todo.length) {
    const name = todo.pop(); if (out[name] !== undefined) continue;
    out[name] = await text('js/' + name);
    for (const m of out[name].matchAll(/^import [^\n]*?from '\.\/([\w.-]+\.js)'/gm)) todo.push(m[1]);
  }
  return out;
}

// runs in the exported file: give each module an address, then start the game
function boot() {
  const read = id => JSON.parse(document.getElementById(id).textContent);
  const code = read('mw-code'), map = {};
  for (const name in code) map['mw/' + name] = URL.createObjectURL(new Blob([code[name].replace(/^(import [^\n]*?from )'\.\/([\w.-]+\.js)'/gm, "$1'mw/$2'")], { type: 'text/javascript' }));
  const im = document.createElement('script'); im.type = 'importmap'; im.textContent = JSON.stringify({ imports: map }); document.head.appendChild(im);
  const unpack = async i => {
    const bin = atob(document.getElementById('f' + i).textContent), a = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) a[k] = bin.charCodeAt(k);
    return new Uint8Array(await new Response(new Blob([a]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  };
  const data = read('mw-data');
  window.MUGENWEB_PACK = {
    common: data.common,
    items: data.items.map(it => ({ kind: it.kind, name: it.name, files: Object.assign(new Map(it.files.map(([path, i]) => [path, () => unpack(i)])), { stored: true }) })),
  };
  const s = document.createElement('script'); s.type = 'module'; s.textContent = "import 'mw/play.js';"; document.body.appendChild(s);
}

// held: what play.js has loaded; stage: the one on screen now (loaded last, so it is the default again)
export async function exportGame(held, stage, progress) {
  const items = [...held].sort((a, b) => RANK[a.kind] - RANK[b.kind] || (a.name === stage ? 1 : b.name === stage ? -1 : 0));
  if (!items.some(i => i.kind === 'screenpack')) throw new Error('Load a screenpack first: the exported game starts on its title screen.');
  if (!items.some(i => i.kind === 'char')) throw new Error('Load at least one character first.');
  const page = new DOMParser().parseFromString(await text('play.html'), 'text/html');
  page.querySelectorAll('script').forEach(s => s.remove());
  const code = await modules(), common = await text('common/common1.cns');
  const files = [], list = []; let n = 0;
  const total = items.reduce((t, i) => t + i.files.size, 0);
  for (const it of items) {
    const entry = { kind: it.kind, name: it.name, files: [] };
    for (const [path, get] of it.files) {
      // one Blob per file, so the whole game is never held as one string
      files.push(new Blob(['<script type="text/plain" id="f' + n + '">', await pack(await get()), '</scr' + 'ipt>\n']));
      entry.files.push([path, n++]);
      if (n % 10 === 0 || n === total) progress(n, total);
    }
    list.push(entry);
  }
  return new Blob(['<!DOCTYPE html>\n<html lang="en"><head>', page.head.innerHTML, '</head><body class="exported">', page.body.innerHTML, '\n',
    ...files,
    '<script type="application/json" id="mw-code">', json(code), '</scr' + 'ipt>\n',
    '<script type="application/json" id="mw-data">', json({ common, items: list }), '</scr' + 'ipt>\n',
    '<script>(' + boot.toString() + ')();</scr' + 'ipt>\n</body></html>\n'], { type: 'text/html' });
}

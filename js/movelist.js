// The pause menu's move list. Moves come from the character's own [Statedef -1]: each ChangeState that tests a command
// gives the move (named by the author's "[State -1, Name]" label), its input (from the command file) and its meter cost.
const IGNORE = /^(hold|cpu|ai|dummy|recovery|s$|start)/i;
const ARROW = { 1: '↑', 2: '↓', 4: '←', 8: '→', 9: '↗', 10: '↘', 5: '↖', 6: '↙' };
const BUTTONS = [['X', 128], ['Y', 256], ['Z', 512], ['A', 16], ['B', 32], ['C', 64], ['START', 1024]];
const names = b => BUTTONS.filter(([, v]) => b & v).map(([k]) => k).join('+');

// command -> { motion, button }: everything before the last button press, and that press (so X/Y/Z versions can be merged)
export function notation(seq) {
  const parts = [];
  for (let i = 0; i < seq.length; i++) {
    const s = seq[i], next = seq[i + 1];
    if (s.release && s.nobreak && next && next.dir === s.dir) continue;      // the release the parser puts between F, F
    const d = ARROW[s.dir & 15] || '', b = names(s.btn);
    let t = d && b ? d + ' + ' + b : d || b;
    if (!t) continue;
    if (s.hold && b && !d) t = 'hold ' + t;
    else if (s.release && b) t = 'release ' + t;
    else if (s.release && s.holdTime >= 10) t = 'charge ' + t;
    const last = parts[parts.length - 1];
    if (!b && last && last.t === t) continue;
    parts.push({ t, d, b, plain: t === d + (d && b ? ' + ' : '') + b });
  }
  if (!parts.length) return null;
  const end = parts[parts.length - 1];
  if (!end.b || !end.plain) return { motion: parts.map(p => p.t).join(' '), button: '' };
  const head = parts.slice(0, -1).map(p => p.t);
  if (end.d) head.push(end.d);
  return { motion: head.join(' '), button: end.b };
}

const isNormal = seq => seq.filter(s => !s.release).length <= 1 && !seq.some(s => { const b = s.btn & 0x3f0; return b & (b - 1); });
const clean = s => String(s || '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 34);

export function moveList(ch) {
  if (ch._moveList) return ch._moveList;
  const cmds = new Map();
  for (const c of ch.cmds || []) { const k = c.name.toLowerCase(); if (!cmds.has(k)) cmds.set(k, []); cmds.get(k).push(c); }
  const usable = n => !IGNORE.test(n) && (cmds.get(n) || []).some(c => c.seq.length && !isNormal(c.seq) && c.seq.some(s => s.btn));
  const found = [], listed = new Set();
  // [Statedef -1] holds the moves; -2 and -3 sometimes add special ones (a custom super, say)
  const ctrls = [-1, -2, -3].flatMap(n => (ch.states.get(n) || {}).controllers || []);
  const linesOf = c => c.triggerAll.concat(...Object.values(c.triggers || {})).map(String);
  const commandsIn = c => new Set(linesOf(c).flatMap(t => [...t.matchAll(/(?<![a-z])command\s*=\s*"([^"]+)"/gi)].map(m => m[1].toLowerCase())).filter(usable));
  const cpuOnly = c => c.triggerAll.some(t => /^\s*\(?\s*ailevel\b(?!\s*=\s*0)/i.test(String(t)));
  const costOf = c => Math.max(0, ...c.triggerAll.map(t => { const m = /(?:^|&&)\s*power\s*>=\s*(\d+)/i.exec(String(t)); return m && !String(t).includes('||') ? +m[1] : 0; }));
  const airOf = c => c.triggerAll.some(t => /^\s*\(?\s*statetype\s*=\s*A\b/i.test(String(t)) && !String(t).includes('||'));
  const labelOf = c => {
    const l = clean(c.name.includes(',') ? c.name.slice(c.name.indexOf(',') + 1).replace(/\]$/, '') : '').replace(/:\s*(player|human)$/i, '');
    return /[a-z]{3}/i.test(l) && /^[\x20-\x7e]+$/.test(l) && !/^(var ?set|state|change ?state)\b/i.test(l) ? l : '';
  };
  const nameOf = n => (/[a-z]{3}/i.test(n) ? clean(n) : 'Special');
  const add = (name, used, cost, air, lines) => {
    // an EX version written as (command = "..EX" && power >= 500 && ...) inside a shared entry has its own cost
    const byCost = new Map();
    for (const n of used) {
      const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      let own = 0;
      for (const t of lines) { const m = new RegExp('command\\s*=\\s*"' + esc + '"[^|]*?power\\s*>=\\s*(\\d+)', 'i').exec(t); if (m) own = Math.max(own, +m[1]); }
      const k = Math.max(cost, own); if (!byCost.has(k)) byCost.set(k, []); byCost.get(k).push(n);
      listed.add(n);
    }
    for (const [k, list] of byCost) {
      const inputs = new Map();                                    // motion -> buttons
      for (const n of list) for (const cmd of cmds.get(n)) {
        if (isNormal(cmd.seq) || !cmd.seq.some(s => s.btn)) continue;
        const x = notation(cmd.seq); if (!x) continue;
        if (!inputs.has(x.motion)) inputs.set(x.motion, new Set());
        inputs.get(x.motion).add(x.button);
      }
      if (!inputs.size) continue;
      const base = name || nameOf(list[0]);
      found.push({ name: base + (byCost.size > 1 && k > cost ? ' (EX)' : ''), inputs, cost: k, air });
    }
  };
  for (const c of ctrls) {
    if ((c.type !== 'changestate' && c.type !== 'selfstate') || cpuOnly(c)) continue;
    const used = commandsIn(c);
    if (used.size && !/\b(run|dash)\b/i.test(labelOf(c))) add(labelOf(c), used, costOf(c), airOf(c), linesOf(c));
  }
  // characters that only note the command in a variable and change state elsewhere: take the name and cost from the
  // ChangeState that goes to the state number the variable is given
  for (const c of ctrls) {
    if (c.type !== 'varset' || cpuOnly(c)) continue;
    const given = c.varParams.map(v => String(v.value)).concat(c.params.value || '').join(' ').match(/\b\d{3,4}\b/g) || [];
    const target = ctrls.find(t => t.type === 'changestate' && given.includes(String(t.params.value || '').trim()));
    const used = new Set([...commandsIn(c)].filter(n => !listed.has(n) && !/(^|\s)(run|dash|superjump|longjump)/i.test(n)));
    if (used.size) add(target ? labelOf(target) : '', used, target ? costOf(target) : 0, airOf(c), linesOf(c));
  }
  if ((ch.cmds || []).some(c => c.name === 'mugenweb.summon')) {
    const x = notation(cmds.get('mugenweb.summon')[0].seq);
    if (x) found.push({ name: 'Summon captive', inputs: new Map([[x.motion, new Set([x.button])]]), cost: 1000, air: false });
  }
  // "release the button after the motion" versions are only worth showing when there is no ordinary press
  const text = inputs => [...inputs].filter(([m], i, all) => !/release/.test(m) || all.every(([o]) => /release/.test(o))).slice(0, 2).map(([motion, set]) => [motion, [...set].filter(Boolean).join(' / ')].filter(Boolean).join(' + ')).join('  or  ');
  // one row per move: the light/medium/heavy copies of a move are joined, and so are identical ground and air entries
  const rows = [];
  for (const m of found) {
    let r = m.name !== 'Special' && rows.find(o => o.name === m.name && o.cost === m.cost && o.air === m.air);
    if (!r) { rows.push(m); continue; }
    for (const [motion, set] of m.inputs) { if (!r.inputs.has(motion)) r.inputs.set(motion, new Set()); for (const b of set) r.inputs.get(motion).add(b); }
  }
  // the same input listed twice (variants picked by the character's own variables): keep one, preferring a plain name
  const seen = new Map();
  for (const m of rows) {
    m.input = text(m.inputs);
    const key = m.input + '|' + m.cost + '|' + m.air, old = seen.get(key);
    if (!old || (/^(alt\b|special$)/i.test(old.name) && !/^(alt\b|special$)/i.test(m.name))) seen.set(key, m);
  }
  let out = [...seen.values()];
  const air = out.filter(m => m.air);
  for (const a of air) {
    const g = out.find(m => !m.air && m.input === a.input && m.cost === a.cost && (m.name === a.name || a.name === 'Air ' + m.name));
    if (g) { g.alsoAir = true; out = out.filter(m => m !== a); }
  }
  out.sort((a, b) => a.cost - b.cost);
  // some characters run their own input system (Goku Z2 buffers inputs inside its states): show the command file's motions
  if (!out.length) {
    const inputs = new Map();
    for (const [n, list] of cmds) {
      if (!usable(n)) continue;
      for (const cmd of list) {
        if (isNormal(cmd.seq) || cmd.seq.filter(s => s.dir).length < 2 || !cmd.seq.some(s => s.btn & 0x3f0)) continue;
        const x = notation(cmd.seq); if (!x) continue;
        if (!inputs.has(x.motion)) inputs.set(x.motion, new Set());
        inputs.get(x.motion).add(x.button);
      }
    }
    out = [...inputs].map(m => ({ name: 'Motion', input: text([m]), cost: 0, air: false, guess: true }));
  }
  return (ch._moveList = out);
}

export const barsText = cost => (cost >= 1000 ? Math.round(cost / 100) / 10 + (cost >= 2000 ? ' bars' : ' bar') : cost > 0 ? (cost === 500 ? '½ bar' : Math.round(cost / 10) + '% bar') : '');

// The overlay. api: fighters() -> players, keys() -> [[label, name], ...] for the legend, done() when closed.
export function createMoveList(api) {
  let box = null, body = null, who = 0;
  const add = (tag, text, css, parent) => { const e = document.createElement(tag); e.textContent = text; e.style.cssText = css; parent.appendChild(e); return e; };
  const btn = 'font:inherit;min-width:44px;min-height:40px;border:1px solid #667;border-radius:8px;background:#223;color:#fff;cursor:pointer';
  function draw() {
    const list = api.fighters(); who = (who + list.length) % list.length;
    const p = list[who], moves = moveList(p.c);
    box.textContent = '';
    const head = add('div', '', 'display:flex;align-items:center;gap:8px', box);
    add('button', '◀', btn, head).onclick = () => turn(-1);
    add('div', 'P' + (p.side + 1) + '  ' + p.c.name, 'flex:1;text-align:center;font-weight:bold;white-space:nowrap;overflow:hidden;text-overflow:ellipsis', head);
    add('button', '▶', btn, head).onclick = () => turn(1);
    body = add('div', '', 'flex:1;min-height:0;overflow:auto;margin:8px 0;-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain', box);
    let group = null;
    if (moves.length && moves[0].guess) add('div', 'This character reads inputs its own way. These are the motions in its command file.', 'padding:6px 2px;color:#aab', body);
    for (const m of moves) {
      const g = m.cost >= 1000 ? 'SUPERS' : 'SPECIALS';
      if (g !== group) { group = g; add('div', g, 'color:#fd4;font-weight:bold;letter-spacing:2px;margin:8px 0 2px', body); }
      const row = add('div', '', 'display:flex;flex-wrap:wrap;gap:2px 12px;justify-content:space-between;padding:5px 2px;border-bottom:1px solid #334', body);
      add('span', m.name, 'flex:1 1 45%', row);
      add('span', (m.air ? '(in the air)  ' : '') + m.input + (m.alsoAir ? '  (air too)' : '') + (m.cost ? '  · ' + barsText(m.cost) : ''), 'color:#9df;font-weight:bold', row);
    }
    if (!moves.length) add('div', 'This character’s moves can’t be read from its files. It may handle inputs in its own way.', 'padding:16px;text-align:center', body);
    add('div', 'Arrows are for facing right.  ' + api.keys(p.side).map(([k, v]) => k + ' = ' + v).join('   '), 'font-size:13px;color:#aab;white-space:pre-wrap', box);
    add('button', 'Back', btn + ';display:block;margin:8px auto 0;padding:0 24px', box).onclick = close;
  }
  const turn = d => { who += d; draw(); };
  const scroll = d => { if (body) body.scrollTop += d; };
  function open() {
    if (box || !api.fighters().length) return;
    who = 0; box = document.createElement('div'); box.className = 'movelist';
    box.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:10000;width:min(94vw,520px);height:min(88vh,640px);display:flex;flex-direction:column;box-sizing:border-box;padding:12px;border:1px solid #778;border-radius:12px;background:rgba(10,12,22,0.97);color:#fff;font:16px sans-serif;touch-action:manipulation';
    document.body.appendChild(box); draw();
  }
  function close() { if (!box) return; box.remove(); box = body = null; api.done(); }
  return { open, close, turn, scroll, isOpen: () => !!box };
}

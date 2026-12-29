// Loads a MUGEN character from a Map(lowercased path -> async () => Uint8Array).
import { parseSff } from './sff.js';
import { parseIni, iniGet } from './ini.js';
import { parseAir } from './air.js';
import { parseConsts, parseStates, parseCommands } from './cns.js';
import { parseSnd } from './snd.js';
import { spatialConst } from './engine.js';

const dec = b => new TextDecoder('latin1').decode(b);

export async function loadCharacter(files, defKey, commonText) {
  const bytes = await files.get(defKey)();
  const ini = parseIni(dec(bytes));
  const dir = defKey.includes('/') ? defKey.slice(0, defKey.lastIndexOf('/') + 1) : '';
  const find = async name => {
    if (!name) return null;
    const alt = name.replace(/\\/g, '/').toLowerCase();
    const want = dir + alt;
    const k = files.has(want) ? want : [...files.keys()].find(x => x.endsWith('/' + alt) || x === alt);
    return k ? files.get(k)() : null;
  };
  const get = (k) => iniGet(ini, 'Files', k);
  const ch = { name: iniGet(ini, 'Info', 'displayname') || iniGet(ini, 'Info', 'name') || defKey, warnings: [] };
  ch.mugen1 = /^\s*1\./.test(iniGet(ini, 'Info', 'mugenversion') || '');
  // [Quotes] victoryN = "text" (N 0..99), picked by the VictoryQuote controller
  ch.quotes = new Map();
  // [Arcade] intro / ending storyboards: only the paths here, they are read when arcade mode plays them
  const sbPath = k => String(iniGet(ini, 'Arcade', k) || '').trim().replace(/^"|"$/g, '');
  ch.story = { files, dir: dir.replace(/\/$/, ''), intro: sbPath('intro.storyboard'), ending: sbPath('ending.storyboard') };
  // MUGEN characters usually keep [Quotes] in one of their CNS files rather than in the .def, so both are read
  const addQuotes = sections => { for (const s of sections) if (s.name.toLowerCase() === 'quotes') for (const l of s.lines) { const m = /^victory(\d+)$/i.exec(l.key || ''); const t = m && String(l.value).trim().replace(/^"|"$/g, '').replace(/\\n/g, '\n'); if (t && !ch.quotes.has(+m[1])) ch.quotes.set(+m[1], t); } };
  addQuotes(ini);
  for (const k of ['cns', 'st', 'st0', 'st1', 'st2', 'st3', 'st4', 'st5', 'st6', 'st7', 'st8', 'st9']) { const f = await find(get(k)); if (f && /\[\s*quotes\s*\]/i.test(dec(f))) addQuotes(parseIni(dec(f))); }
  const sb = await find(get('sprite'));
  if (!sb) throw new Error('Missing sprite file: ' + get('sprite'));
  ch.sff = await parseSff(sb);
  const ab = await find(get('anim'));
  ch.anims = ab ? parseAir(dec(ab)) : new Map();
  ch.consts = {};
  ch.states = new Map();
  const cnsFile = await find(get('cns'));
  if (cnsFile) parseConsts(dec(cnsFile), ch.consts);
  const parsed = new Set(), states = (f, nm) => { const k = String(nm || '').trim().replace(/\\/g, '/').toLowerCase(); parseStates(dec(f), ch.states, parsed.has(k)); parsed.add(k); };
  for (let i = -1; i <= 9; i++) {
    const nm = i < 0 ? get('st') : get('st' + i);
    const f = await find(nm);
    if (f) states(f, nm);
  }
  if (cnsFile) states(cnsFile, get('cns')); // CNS may hold states too; earlier st files win
  const cmdFile = await find(get('cmd'));
  if (cmdFile) { const t = dec(cmdFile); ch.cmds = parseCommands(t); parseStates(t, ch.states, parsed.has(String(get('cmd')).trim().replace(/\\/g, '/').toLowerCase())); } else ch.cmds = [];
  const sndFile = await find(get('sound'));
  ch.snd = sndFile ? parseSnd(sndFile) : new Map();
  ch.common = new Map();
  const scFile = await find(get('stcommon'));
  if (scFile) parseStates(dec(scFile), ch.common);
  if (commonText) { const fb = new Map(); parseStates(commonText, fb); for (const [k, v] of fb) if (!ch.common.has(k)) ch.common.set(k, v); }
  graftStockExits(ch);
  applyLocomotionShim(ch);
  ch.palFiles = [];
  for (let i = 1; i <= 12; i++) { const p = get('pal' + i); if (p) { const b = await find(p); if (b) ch.palFiles[i] = b; } }
  ch.palDefaults = (iniGet(ini, 'Info', 'pal.defaults') || '1').split(',').map(x => parseInt(x, 10));
  const lc = iniGet(ini, 'Info', 'localcoord');
  ch.localcoord = ch.consts['size.localcoord'] || (lc ? String(lc).split(';')[0].split(',').map(Number) : [320, 240]);
  // localcoord: rescale this character's own units into the 320-wide world
  ch.ls = ch.localcoord[0] > 0 ? 320 / ch.localcoord[0] : 1;
  if (Math.abs(ch.ls - 1) > 1e-6) {
    for (const k of Object.keys(ch.consts)) if (spatialConst(k)) ch.consts[k] = ch.consts[k].map(v => v * ch.ls);
    const seen = new WeakSet();
    for (const a of ch.anims.values()) for (const f of a.frames) {
      f.x *= ch.ls; f.y *= ch.ls;
      for (const list of [f.clsn1, f.clsn2]) if (!seen.has(list)) { seen.add(list); for (const b of list) for (let i = 0; i < b.length; i++) b[i] *= ch.ls; }
    }
    ch.warnings.push('localcoord ' + ch.localcoord.join('x') + ': scaled by ' + ch.ls);
  }
  return ch;
}

export function findDefs(files) {
  return [...files.keys()].filter(k => k.endsWith('.def'));
}

// Some characters rely on the engine's stock common states for walk/crouch/jump entry. If the character never
// transitions into state 20 (walk), append the standard transitions to its states 0/20/21/11 so it is playable.
const SHIM = `
[Statedef 0]
[State 0, jump]
type = ChangeState
value = 40
triggerall = ctrl
trigger1 = command = "holdup"
[State 0, crouch]
type = ChangeState
value = 10
triggerall = ctrl
trigger1 = command = "holddown"
[State 0, walk]
type = ChangeState
value = 20
triggerall = ctrl
trigger1 = command = "holdfwd"
trigger2 = command = "holdback"
[Statedef 20]
[State 20, jump]
type = ChangeState
value = 40
trigger1 = command = "holdup"
[State 20, crouch]
type = ChangeState
value = 10
trigger1 = command = "holddown"
[State 20, stop]
type = ChangeState
value = 0
trigger1 = command != "holdfwd"
trigger1 = command != "holdback"
[Statedef 11]
[State 11, stand]
type = ChangeState
value = 12
trigger1 = command != "holddown"
`;
// A character can redefine a stock state (e.g. Goku Z2 overrides walk, state 20) to add sounds or velocity but leave out
// the exits, relying on the stock controllers still running. If its version has no ChangeState/SelfState at all while the
// stock one does, append the stock controllers so the state can end (walk -> idle, idle -> jump, etc.).
function graftStockExits(ch) {
  const exits = sd => (sd.controllers || []).some(c => c.type === 'changestate' || c.type === 'selfstate');
  for (const [no, sd] of ch.states) {
    if (no < 0) continue;
    const stock = ch.common.get(no);
    if (!stock || exits(sd) || !exits(stock)) continue;
    sd.controllers.push(...stock.controllers);
    ch.warnings.push('State ' + no + ' has no exits; appended the stock controllers.');
  }
}
function applyLocomotionShim(ch) {
  // only the states actually in play count: a character's own Statedef 0 replaces the stock one, walk exit and all
  // (MUGEN has walking, crouching and jumping built in, so such a character still moves there)
  const all = [...ch.states.values(), ch.states.get(0) || ch.common.get(0)].filter(Boolean);
  const hasWalk = all.some(sd => (sd.controllers || []).some(c => c.type === 'changestate' && String(c.params.value || '').trim() === '20'));
  const hasWalkCmd = (ch.cmds || []).length && ch.states.get(-1) && (ch.states.get(-1).controllers || []).some(c => c.type === 'changestate' && String(c.params.value || '').trim() === '20');
  if (hasWalk || hasWalkCmd) return;
  if (!(ch.states.has(20) || ch.common.has(20))) return;
  const tmp = new Map(); parseStates(SHIM, tmp);
  for (const [no, sd] of tmp) {
    const dst = ch.states.get(no) || ch.common.get(no);
    if (dst) dst.controllers.push(...sd.controllers);
  }
  ch.warnings.push('Applied default walk/crouch/jump transitions (character defines none).');
}

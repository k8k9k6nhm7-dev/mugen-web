// Captive minions (an extension of this game). A fighter with [Data] `mugenweb.capture = 1` keeps a roster of whoever it has
// knocked out this match, and can spend a bar of meter to call one back for a while: weaker, green, run by the CPU, and no part
// of the round's win or loss. Humans use the character's `mugenweb.summon` command; the CPU does it on its own.
import { Player } from './engine.js';
import { cpuInput } from './ai.js';

const COST = 1000, LIFE = 600, LIFE_PCT = 0.3, LEVEL = 5;
export const MINION_ATTACK = 0.4;

const minions = game => game.players.filter(p => p.minion);
const roster = game => (game.roster || []).filter(r => r.match === (game.round ? game.round.matchNo : 0));

export function recordCaptive(game, by, p) {
  const list = (game.roster = roster(game));
  if (!list.some(r => r.src === p)) list.push({ by, src: p, match: game.round ? game.round.matchNo : 0 });
}

function puff(game, x, y) { (game.puffs ||= []).push({ x, y, t: 0, size: 0.6 }); }

export function summon(game, owner) {
  const R = game.round; if (!R || R.roundState() !== 2 || game.pause || game.cine) return false;
  if (owner.life <= 0 || owner.power < COST || minions(game).some(m => m.minion.owner === owner)) return false;
  // take turns through the roster (the real one may be back on their feet in a later round; the green copy is a separate fighter)
  const mine = roster(game).filter(r => r.by === owner);
  if (!mine.length) return false;
  const pick = mine[(owner.summons || 0) % mine.length];
  owner.summons = (owner.summons || 0) + 1; owner.power -= COST;
  const m = new Player(game, pick.src.c, owner.side, { pal: pick.src.palSel });
  m.minion = { owner, src: pick.src, left: LIFE, down: 0 };
  m.slot = 4 + minions(game).length; m.pn = 2 * m.slot + m.side; m.partnerLvl = LEVEL;
  m.setLifeMax(Math.max(1, Math.round((pick.src.c.consts['data.life'] || [1000])[0] * LIFE_PCT)));
  m.life = m.consts('data.life')[0]; m.redLife = m.life; m.power = 0;
  const half = game.viewHalf() - 25, x = owner.pos[0] + owner.facing * 50;
  m.pos = [Math.max(game.camera.x - half, Math.min(game.camera.x + half, x)), 0]; m.facing = owner.facing;
  game.players.push(m); m.setState5900(); m.enterState(0, { ctrl: true }); m.ctrl = true;   // ready to fight at once
  puff(game, m.pos[0], 0);
  return true;
}

export function dismiss(game, m) {
  if (!game.players.includes(m)) return;
  puff(game, m.pos[0], Math.min(0, m.pos[1]));
  const theirs = q => q === m || q.root === m;
  for (const q of game.players) {
    if (q === m) continue;
    if (q.targets) q.targets = q.targets.filter(t => !theirs(t));
    if (q.boundTo && theirs(q.boundTo.who)) q.boundTo = null;
    if (q.stateOwner && theirs(q.stateOwner)) {   // anyone it was holding drops
      q.stateOwner = null; const gh = q.gh || (q.gh = {}); gh.fall = 1; gh.yaccel ||= q.consts('movement.yaccel')[0];
      q.enterState(5050, {}); q.stateType = 'A'; q.moveType = 'H'; q.physics = 'N';
    }
  }
  for (const h of game.helpers) if (theirs(h)) h.destroyed = true;
  game.dropHelpers();
  game.explods = game.explods.filter(e => !theirs(e.owner));
  game.projectiles = game.projectiles.filter(pr => !theirs(pr.root));
  if (game.pause && theirs(game.pause.owner)) game.pause = null;
  game.audio.stopLoops(l => l.owner === m.id);
  game.players = game.players.filter(q => q !== m);
}

export function dismissAll(game) { for (const m of minions(game)) dismiss(game, m); }

// once per unpaused tick, after the round has decided what happened
export function tickMinions(game) {
  const R = game.round; if (!R) return;
  for (const m of minions(game)) {
    const k = m.minion;
    m.power = 0;                                             // no supers: a minion never has meter
    if (m.life <= 0) k.down++;
    if (R.finish || --k.left <= 0 || k.down > 45 || k.owner.life <= 0 || !game.players.includes(k.owner)) dismiss(game, m);
  }
  if (R.finish || R.roundState() !== 2) return;
  for (const p of game.players) {
    if (p.minion || p.life <= 0 || p.power < COST || !(p.consts('data.mugenweb.capture') || [])[0]) continue;
    const cpu = p.aiLvl() > 0;
    // the CPU saves for its one Judgement first (var 48 marks it spent), then calls minions whenever it has a bar
    // (calling one doesn't interrupt what he is doing)
    if (cpu ? p.moveType !== 'H' && p.vars[48] && game.rand(60) === 0 : p.moveType !== 'H' && p.cmdSet.has('mugenweb.summon')) summon(game, p);
  }
}

// a minion is always run by the computer, whoever is playing its owner
export const minionInput = (game, m) => { m.partnerLvl = LEVEL; return cpuInput(game, m, LEVEL); };

// a heavy green wash that keeps the detail (black stays black, so glowing effects don't grow a box)
export function tintMinion(id) {
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
    d[i] = l * 0.22; d[i + 1] = Math.min(255, l * 0.8 + 45 * Math.min(1, l / 20)); d[i + 2] = l * 0.34;
  }
  return id;
}

// a small green bar over each minion: the outer one is its life, the thin one the time it has left
export function drawMinionBars(game, ctx) {
  for (const m of minions(game)) {
    const x = m.pos[0] - 15, y = Math.min(0, m.pos[1]) - 92;
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(x - 1, y - 1, 32, 6);
    ctx.fillStyle = '#35e06a'; ctx.fillRect(x, y, 30 * Math.max(0, m.life / m.consts('data.life')[0]), 2.5);
    ctx.fillStyle = '#c8ffd8'; ctx.fillRect(x, y + 3, 30 * Math.max(0, m.minion.left / LIFE), 1);
  }
}

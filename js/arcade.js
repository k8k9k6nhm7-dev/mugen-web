// Arcade mode ladder, after Ikemen GO (external/script/start.lua, select.def "arcade.maxmatches = 6,1,1"): six fights against
// order-1 characters, one against order 2, then one against order 3. It works from whatever characters are loaded. A
// character's order here is its rank (Normal / Strong / Boss): read from its life, attack and defence, or set by the player.
export const RANKS = { 1: 'NORMAL', 2: 'STRONG', 3: 'BOSS' };
const KEY = 'mugenweb.ranks.v1';
const MATCHES = [6, 1, 1];

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
let chosen = load();
export function autoRank(ch) {
  const v = (k, d) => Number((ch.consts['data.' + k] || [])[0]) || d;
  const power = v('life', 1000) / 1000 * (v('attack', 100) / 100) * (v('defence', 100) / 100);
  return power >= 2 ? 3 : power >= 1.3 ? 2 : 1;
}
export const chosenRank = name => chosen[name] || 0;
export const rankOf = entry => chosen[entry.name] || autoRank(entry.ch);
export function setRank(name, rank) {
  if (rank) chosen[name] = rank; else delete chosen[name];
  try { localStorage.setItem(KEY, JSON.stringify(chosen)); } catch { /* storage blocked: kept until the page closes */ }
}
// who a Random pick can land on: bosses have to be chosen on purpose
export const randomPool = roster => { const r = roster.filter(e => rankOf(e) < 3); return r.length ? r : roster; };

const shuffle = (a, rnd) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ladder = [[lead, partner...], ...]: the opponents of every match, in order. `mine` are the player's characters (left out
// while there is anyone else), `size` is the opposing team size.
export function buildLadder(roster, mine, size = 1, rnd = Math.random) {
  if (!roster.length) return [];
  const others = roster.filter(e => !mine.includes(e)), from = others.length ? others : roster;
  const tier = n => shuffle(from.filter(e => rankOf(e) === n), rnd);
  const a = tier(1), b = tier(2), c = tier(3);
  // with no Boss to end on, any of the rest may be the one (it gets powered up for that fight: boss.js)
  let boss = c.shift();
  if (!boss) { const rest = [...a, ...b]; boss = rest[Math.floor(rnd() * rest.length)]; for (const t of [a, b]) if (t.includes(boss)) t.splice(t.indexOf(boss), 1); }
  const mid = b.shift();
  const first = a.splice(0, MATCHES[0]);
  while (first.length < MATCHES[0] && b.length) first.push(b.shift());
  const leads = [...first, mid, boss].filter(Boolean);
  const helpers = randomPool(roster);
  return leads.map(lead => {
    const team = [lead]; let bag = [];
    while (team.length < size) {
      if (!bag.length) { bag = shuffle(helpers.filter(e => !team.includes(e)), rnd); if (!bag.length) bag = [helpers[Math.floor(rnd() * helpers.length)]]; }
      team.push(bag.pop());
    }
    return team;
  });
}

// CPU difficulty climbs along the ladder (Ikemen's AI ramping): two steps under the setting at the start, one over at the end
export const rampLevel = (base, i, n) => Math.max(1, Math.min(8, base + (n > 1 ? Math.round(-2 + 3 * i / (n - 1)) : 0)));

// ---- survival: opponents are drawn one fight at a time, for as long as you keep winning. Bosses come every tenth fight,
// Strong characters can turn up from the sixth; whoever you just beat does not come straight back if there is anyone else.
export function survivalFoes(roster, mine, size, wins, last, rnd = Math.random) {
  const pick = list => list[Math.floor(rnd() * list.length)];
  const fresh = list => { let l = list.filter(e => !mine.includes(e)); if (!l.length) l = list; const m = l.filter(e => e !== last); return m.length ? m : l; };
  const of = r => roster.filter(e => rankOf(e) === r), n = wins + 1;
  let pool = n % 10 === 0 && of(3).length ? of(3) : n > 5 && of(2).length && rnd() < 0.3 ? of(2) : of(1);
  if (!pool.length) pool = randomPool(roster);
  if (!pool.length) pool = roster;
  const lead = pick(fresh(pool)), team = [lead], others = randomPool(roster).length ? randomPool(roster) : roster;
  while (team.length < size) { const rest = fresh(others).filter(e => !team.includes(e)); team.push(pick(rest.length ? rest : others)); }
  return team;
}
// ---- boss rush: every Boss-ranked character once, in a random order (your own are left out while there are others).
// With a team, the rest of the side comes from the other bosses first. No bosses at all: one random character stands in.
export function bossLadder(roster, mine, size = 1, rnd = Math.random) {
  if (!roster.length) return [];
  const bosses = roster.filter(e => rankOf(e) === 3), others = bosses.filter(e => !mine.includes(e));
  let leads = shuffle((others.length ? others : bosses).slice(), rnd);
  if (!leads.length) { const rest = roster.filter(e => !mine.includes(e)), from = rest.length ? rest : roster; leads = [from[Math.floor(rnd() * from.length)]]; }
  const fill = randomPool(roster);
  return leads.map(lead => {
    const team = [lead, ...shuffle(bosses.filter(e => e !== lead && !mine.includes(e)), rnd)].slice(0, size);
    while (team.length < size) { const spare = fill.filter(e => !team.includes(e)), from = spare.length ? spare : fill; team.push(from[Math.floor(rnd() * from.length)]); }
    return team;
  });
}
export function bestStreak(wins) {
  let best = 0;
  try { best = +localStorage.getItem('mugenweb.survival.best') || 0; if (wins > best) localStorage.setItem('mugenweb.survival.best', String(wins)); } catch { /* storage blocked */ }
  return best;
}

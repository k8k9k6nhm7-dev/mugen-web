// The stand-in boss: when arcade's last fight (or survival's every tenth) has no Boss-ranked character to use, a random one
// is powered up for that fight and given one passive. Nothing on the character itself changes; it all lives on the fighter.
export const BOSS_BUFF = { life: 1.6, attack: 1.3, defence: 1.2 };
export const PERKS = [
  { key: 'iron', name: 'IRON WILL', text: 'DOES NOT FLINCH ABOVE HALF HEALTH' },
  { key: 'regen', name: 'REGENERATION', text: 'HEALS WHEN LEFT ALONE' },
  { key: 'meter', name: 'ENDLESS POWER', text: 'METER FILLS BY ITSELF' },
  { key: 'berserk', name: 'BERSERKER', text: 'HITS HARDER WHEN HURT' },
  { key: 'vampire', name: 'VAMPIRE', text: 'HEALS BY HITTING YOU' },
  { key: 'wind', name: 'SECOND WIND', text: 'RECOVERS ONCE WHEN NEARLY BEATEN' },
];
export const pickPerk = (rnd = Math.random) => PERKS[Math.floor(rnd() * PERKS.length)].key;
export const perkInfo = key => PERKS.find(p => p.key === key) || null;

const max = p => p.consts('data.life')[0];
const has = (p, perk) => p.boss && p.boss.perk === perk;

// Iron Will: the same super armour a HitOverride keepstate gives. Throws still grab, and a guarded hit is still guarded.
export const bossArmor = (d, h, guarded) => (has(d, 'iron') && !guarded && !(h.p2stateno >= 0) && d.life > max(d) / 2 ? { keepstate: 1, iframes: 8, stateno: -1 } : null);
// Vampire: a third of the damage a hit does comes back
export function bossLeech(a, dmg) { if (has(a, 'vampire') && a.life > 0 && dmg > 0) a.life = Math.min(max(a), a.life + Math.round(dmg * 0.35)); }

// once per game tick while the round is being fought
export function tickBoss(g) {
  if (!g.round || g.round.roundState() !== 2) return;
  for (const p of g.players) {
    if (!p.boss || p.life <= 0) continue;
    const mx = max(p);
    if (has(p, 'regen') && g.tickCount % 30 === 0 && g.tickCount - (p.lastHurt || 0) > 90) p.life = Math.min(mx, p.life + Math.ceil(mx * 0.01));
    else if (has(p, 'meter')) p.power = Math.min(p.consts('data.power')[0], p.power + 2);
    else if (has(p, 'wind') && !p.boss.used && p.life < mx * 0.15) {
      p.boss.used = true; p.life = Math.round(mx * 0.4); p.armorInv = 60;
      p.palfx = { t: 0, time: 45, add: [140, 140, 40], mul: [256, 256, 256], sinadd: [0, 0, 0], sinaddP: 0, sinmul: [0, 0, 0], sinmulP: 0, sincolor: 0, sincolorP: 0, sinhue: 0, sinhueP: 0, sinscroll: 0, sinscrollP: 0, scroll: 0, color: 1, invertall: 0, invb: 0, hue: 0 };
      g.shake = { t: 20, time: 20, freq: 60, ampl: 5, phase: 0 };
    }
  }
}

// ---- Phased bosses (an extension of this game). A fighter with [Data] `mugenweb.phases = 3` fights in three: as normal down to
// half health (1), changed below half (2), and when a blow would finish them they get up again at full health (3). Their colour,
// attack and defence for each come from `mugenweb.phase.pal` / `.attack` / `.defence`.
const phased = p => !p.minion && !!(p.c.consts['data.mugenweb.phases'] || [])[0];
const SHIFT = 90, BURST = 130;

function enterPhase(g, p, n) {
  p.phase = n; p.healLeft = 0; p.seenLife = undefined; p.palSel = (p.c.consts['data.mugenweb.phase.pal'] || [])[n - 1] || p.palSel;
  for (const h of g.helpers) if (h.root === p) h.palSel = p.palSel;
}

// down on their feet, free, and untouchable for a moment
function rise(g, p) {
  for (const q of g.players) if (q !== p) q.targets = q.targets.filter(t => t !== p);
  p.stateOwner = null; p.boundTo = null; p.hitPauseTime = 0; p.gh = {}; p.dust = null; p.hitdef = null;
  p.pos[1] = 0; p.vel = [0, 0]; p.stateType = 'S'; p.moveType = 'I'; p.physics = 'S';
  p.enterState(0, { ctrl: true }); p.ctrl = true;
}

// everyone nearby, and anyone they were holding, is blown away
function burst(g, p) {
  for (const q of g.players) {
    if (q.side === p.side || q.life <= 0) continue;
    if (q.stateOwner !== p && Math.abs(q.pos[0] - p.pos[0]) > BURST) continue;
    q.stateOwner = null; q.boundTo = null; p.targets = p.targets.filter(t => t !== q);
    const gh = q.gh = { ...(q.gh || {}) }; gh.fall = 1; gh.yaccel ||= q.consts('movement.yaccel')[0];
    q.facing = p.pos[0] >= q.pos[0] ? 1 : -1; q.ctrl = false; q.enterState(5050, {});
    q.stateType = 'A'; q.moveType = 'H'; q.physics = 'N'; q.vel = [-4, -6]; q.pos[1] = Math.min(q.pos[1], -1);
  }
}

// slow healing once left alone for two seconds. Only damage taken can be won back, and no more than a cap of it at a time
// (mugenweb.regen = per cent of full health each second, cap per cent; the cap is 15 if left out). A new phase starts clean.
function regen(g, p) {
  const [rate, cap = 15] = p.c.consts['data.mugenweb.regen'] || []; if (!rate) return;
  if (p.life < p.seenLife) { p.lastHurt = g.tickCount; p.healLeft = Math.min(Math.round(max(p) * cap / 100), (p.healLeft || 0) + p.seenLife - p.life); }   // any loss counts, not only a direct hit
  if (g.round && g.round.roundState() === 2 && p.life > 0 && p.healLeft > 0 && g.tickCount % 20 === 0 && p.healAt !== g.tickCount && g.tickCount - (p.lastHurt || 0) > 120) {
    p.healAt = g.tickCount;
    const was = p.life; p.life = Math.min(max(p), p.life + Math.min(p.healLeft, Math.ceil(max(p) * rate / 300))); p.healLeft -= p.life - was; p.redLife = Math.max(p.redLife ?? 0, p.life);
  }
  p.seenLife = p.life;
}

// run after anything that can take life away, and before the round looks for a knockout
export function tickPhases(g) {
  const R = g.round;
  for (const p of g.players) {
    if (!phased(p)) continue;
    if (!p.phase) enterPhase(g, p, 1);
    regen(g, p);
    if (!R || R.roundState() !== 2 || p.phase >= 3) continue;
    const mx = max(p);
    if (p.life <= 0 && p.phase === 2) {
      enterPhase(g, p, 3); p.life = mx; p.redLife = mx; p.snapped = false;
      rise(g, p); shift(g, p, [255, 60, 40]);
    } else if (p.phase === 1 && p.life <= mx / 2) {
      // a blow too big for the first half still stops here, so the second phase always happens
      if (p.life <= 0) { p.life = Math.round(mx / 2); p.redLife = p.life; p.snapped = false; rise(g, p); }
      else if (p.moveType === 'H') rise(g, p);
      enterPhase(g, p, 2); shift(g, p, [90, 40, 160]);
    }
  }
}

function shift(g, p, col) {
  burst(g, p); p.armorInv = SHIFT; p.phaseFx = { at: g.tickCount, col };
  p.palfx = { t: 0, time: 45, add: col, mul: [256, 256, 256], sinadd: [0, 0, 0], sinaddP: 0, sinmul: [0, 0, 0], sinmulP: 0, sincolor: 0, sincolorP: 0, sinhue: 0, sinhueP: 0, sinscroll: 0, sinscrollP: 0, scroll: 0, color: 1, invertall: 0, invb: 0, hue: 0 };
  g.shake = { t: 30, time: 30, freq: 60, ampl: 6, phase: 0 };
}

// whether this sprite of a phase-2 boss is drawn as black magic
export function isDark(owner, sp) {
  const r = owner.root || owner; if (r.phase !== 2 || !sp) return false;
  const l = r.c.consts['data.mugenweb.darkfx'];
  return !!l && (r.c.darkSet ||= new Set(l)).has(sp.group);
}
export function isCore(owner, sp) { const r = owner.root || owner; return r.phase === 2 && (r.c.consts['data.mugenweb.darkcore'] || []).includes(sp.group); }
// black at the energy's brightest, a violet edge where it was faint. A glow sprite gets its outline from its own brightness.
export function darken(id, glow) {
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11, k = Math.max(0, Math.min(1, (200 - l) / 120));
    d[i] = 78 * k; d[i + 1] = 30 * k; d[i + 2] = 112 * k;
    if (glow) d[i + 3] = Math.min(d[i + 3], l * 2);
  }
  return id;
}

// the shockwave: two rings racing outward and a column of light
export function drawPhases(g, ctx) {
  for (const p of g.players) {
    const f = p.phaseFx; if (!f) continue;
    const t = g.tickCount - f.at; if (t < 0 || t > 45) continue;
    const k = t / 45, x = p.pos[0], y = Math.min(0, p.pos[1]) - 45, c = f.col.join(',');
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const d of [0, 0.18]) {
      const q = k - d; if (q <= 0) continue;
      ctx.strokeStyle = `rgba(${c},${Math.max(0, 1 - q)})`; ctx.lineWidth = 7 * (1 - q) + 1;
      ctx.beginPath(); ctx.ellipse(x, y, q * 190, q * 120, 0, 0, 7); ctx.stroke();
    }
    ctx.fillStyle = `rgba(${c},${0.45 * (1 - k)})`; ctx.fillRect(x - 22 * (1 - k) - 4, y - 300, 44 * (1 - k) + 8, 345);
    ctx.restore();
  }
}

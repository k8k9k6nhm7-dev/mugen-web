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

// Time Attack (Ikemen GO's 'timeattack' mode): the arcade ladder against a clock that only runs while a round is being
// fought. A continue rematches at once, and the best time is kept (one for each ladder length, so runs compare fairly).
const KEY = 'mugenweb.timeattack.v1';

export const clock = ticks => {
  const s = ticks / 60, m = Math.floor(s / 60);
  return m + ':' + (s - m * 60).toFixed(2).padStart(5, '0');
};
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
export const bestTime = fights => load()[fights] || null;
// keeps the run if it is the fastest; returns the record it was up against (null if this was the first)
export function saveTime(fights, ticks, who) {
  const all = load(), old = all[fights] || null;
  if (!old || ticks < old.ticks) { all[fights] = { ticks, who }; try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* storage blocked */ } }
  return old;
}

// once per game tick
export function tickTime(g) { if (g.opts && g.opts.timeattack && g.round && !g.round.done && g.round.roundState() === 2) g.opts.ticks++; }
// the running total, bottom centre, drawn in screen pixels
export function drawTime(g, ctx) {
  const o = g.opts; if (!o || !o.timeattack || !g.round) return;
  const w = ctx.canvas.width, h = ctx.canvas.height, px = Math.round(h / 20);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.font = 'bold ' + px + 'px sans-serif'; ctx.textAlign = 'center'; ctx.lineJoin = 'round'; ctx.lineWidth = px / 5; ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
  const t = clock(o.base + o.ticks); ctx.strokeText(t, w / 2, h - px * 0.6); ctx.fillText(t, w / 2, h - px * 0.6);
  ctx.restore();
}

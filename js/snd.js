// SND parser (sound archive with embedded WAV files) and a small Web Audio manager.
const u32 = (d, o) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;

export function parseSnd(buf) {
  const d = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const out = new Map();
  if (String.fromCharCode(...d.subarray(0, 11)) !== 'ElecbyteSnd') return out;
  const n = u32(d, 16); let ofs = u32(d, 20), prev = null;
  for (let i = 0; i < n && ofs + 16 <= d.length; i++) {
    const next = u32(d, ofs), len = u32(d, ofs + 4), g = u32(d, ofs + 8), no = u32(d, ofs + 12);
    const data = len > 0 ? d.slice(ofs + 16, ofs + 16 + len) : prev;
    if (data) { out.set(g + ',' + no, { bytes: data, buffer: null, pending: null }); prev = data; }
    if (!next) break;
    ofs = next;
  }
  return out;
}

export class AudioManager {
  constructor() { this.ctx = null; this.master = null; this.volume = 0.6; this.channels = new Map(); this.muted = false; }
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      this.ctx = new AC(); this.master = this.ctx.createGain(); this.master.gain.value = this.volume; this.master.connect(this.ctx.destination);
    }
    // iOS Safari: audio only starts from a real tap (touchend / click, not touchstart), stays muted by the ringer switch unless the
    // page asks for "playback", and can drop to "interrupted" (calls, tab switches). So: keep asking, and prime it with a silent sound.
    try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch {}
    if (this.ctx.state !== 'running') {
      const r = this.ctx.resume(); if (r && r.catch) r.catch(() => {});
      if (!this.primed) { this.primed = true; try { const s = this.ctx.createBufferSource(); s.buffer = this.ctx.createBuffer(1, 1, 22050); s.connect(this.ctx.destination); s.start(0); } catch {} }
    }
    if (!this.watching) { this.watching = true; this.ctx.onstatechange = () => { if (this.ctx.state !== 'running') this.primed = false; }; document.addEventListener('visibilitychange', () => { if (!document.hidden) this.unlock(); }); }
  }
  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = this.muted ? 0 : v; }
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : this.volume; }
  async decode(entry) {
    if (entry.buffer) return entry.buffer;
    if (!entry.pending) entry.pending = this.ctx.decodeAudioData(entry.bytes.slice().buffer).then(b => (entry.buffer = b)).catch(() => null);
    return entry.pending;
  }
  // Play a sound from a parsed SND map. opts: {volume (MUGEN units), freqmul, pan, channel, loop}
  async play(snd, group, num, opts = {}) {
    if (!this.ctx || !snd) return;
    if (this.ctx.state !== 'running') { this.unlock(); if (this.ctx.state !== 'running') return; }
    const e = snd.get(group + ',' + num); if (!e) return;
    const buf = await this.decode(e); if (!buf) return;
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    if (opts.freqmul && opts.freqmul > 0) src.playbackRate.value = opts.freqmul;
    src.loop = !!opts.loop;
    const g = this.ctx.createGain(); g.gain.value = Math.max(0, Math.min(2, 1 + (opts.volume || 0) / 256));
    let node = src; node.connect(g); node = g;
    if ((opts.pan || opts.channel >= 0) && this.ctx.createStereoPanner) { const pn = this.ctx.createStereoPanner(); pn.pan.value = Math.max(-1, Math.min(1, (opts.pan || 0) / 128)); g.connect(pn); node = pn; }
    node.connect(this.master);
    if (opts.channel !== undefined && opts.channel >= 0) { const key = opts.owner + ':' + opts.channel; const old = this.channels.get(key); if (old) { try { old.stop(); } catch {} } this.channels.set(key, src); if (!this.pans) this.pans = new Map(); this.pans.set(key, node.pan ? node : null); }
    src.start();
  }
  stopAllOwners() { for (const [k, s] of this.channels) { try { s.stop(); } catch {} } this.channels.clear(); }
  // SndPan: re-pan a sound that is already playing on a channel (needs a panner, so only sounds started with a pan or created before panning)
  panChannel(owner, ch, pan) { for (const [k, n] of this.pans || []) if (n && n.pan && (ch < 0 ? k.startsWith(owner + ':') : k === owner + ':' + ch)) n.pan.value = Math.max(-1, Math.min(1, pan / 128)); }
  stopChannel(owner, ch) { const key = owner + ':' + ch; const s = this.channels.get(key); if (s) { try { s.stop(); } catch {} this.channels.delete(key); } }
  stopAll(owner) { for (const [k, s] of this.channels) if (k.startsWith(owner + ':')) { try { s.stop(); } catch {} this.channels.delete(k); } }

  // Generated stand-ins for the engine's common hit/guard sounds (we don't ship or load fight.snd).
  synth(group, num) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const c = this.ctx, t = c.currentTime;
    const guard = group === 6, heavy = num >= 3;
    const dur = guard ? 0.1 : heavy ? 0.22 : 0.14;
    const n = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate), ch = n.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / ch.length, 3);
    const ns = c.createBufferSource(); ns.buffer = n;
    const f = c.createBiquadFilter(); f.type = guard ? 'highpass' : 'lowpass'; f.frequency.value = guard ? 2200 : heavy ? 900 : 1500;
    const g = c.createGain(); g.gain.value = guard ? 0.35 : 0.6;
    ns.connect(f); f.connect(g); g.connect(this.master); ns.start(t);
    if (!guard) {
      const o = c.createOscillator(), og = c.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(heavy ? 140 : 190, t); o.frequency.exponentialRampToValueAtTime(50, t + dur);
      og.gain.setValueAtTime(0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(og); og.connect(this.master); o.start(t); o.stop(t + dur);
    }
  }
}

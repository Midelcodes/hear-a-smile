// sounds.js
// The listener's sound palette. Each cue has one short, gentle, distinct
// sound, designed to sit under a voice call without covering speech:
//
//   Smile          warm two-note chime, rising (louder for a bigger smile)
//   Laugh          a quick sparkle of four rising notes
//   Surprised look a soft rising glide, like "oh?"
//   Nod            two low wooden knocks, centred
//   Head shake     two knocks, left then right
//   Looked away    an airy swish that falls away
//   Looking back   the same swish, rising
//   Worried look   a soft falling minor third        (off unless both opt in)
//   Frown          a short muted low tone             (off unless both opt in)
//
// Everything is synthesised with Web Audio; there are no sound files.

'use strict';

class CueSounds {
    constructor() {
        this.ctx = null;
        this.volume = 0.7;
        this.muted = false;
    }

    start() {
        if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const ctx = new AC();
        this.ctx = ctx;
        this.master = ctx.createGain();
        this.master.gain.value = this.muted ? 0 : this.volume;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -16; comp.ratio.value = 3;
        this.master.connect(comp).connect(ctx.destination);
        this.reverb = ctx.createConvolver();
        this.reverb.buffer = this.impulse(2.2);
        this.send = ctx.createGain(); this.send.gain.value = 0.3;
        this.send.connect(this.reverb).connect(this.master);
        this.noise = this.noiseBuffer(2);
        this.played = {};   // counts, for tests
    }

    setVolume(v) {
        this.volume = v;
        if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : v, this.ctx.currentTime, 0.05);
    }

    toggleMute() { this.muted = !this.muted; this.setVolume(this.volume); return this.muted; }

    impulse(seconds) {
        const ctx = this.ctx, len = Math.floor(ctx.sampleRate * seconds);
        const buf = ctx.createBuffer(2, len, ctx.sampleRate);
        for (let c = 0; c < 2; c++) {
            const d = buf.getChannelData(c);
            for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
        }
        return buf;
    }

    noiseBuffer(seconds) {
        const ctx = this.ctx;
        const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        return buf;
    }

    out(pan = 0, wet = true) {
        const ctx = this.ctx;
        const g = ctx.createGain(); g.gain.value = 1;
        let node = g;
        if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; g.connect(p); node = p; }
        node.connect(this.master);
        if (wet) node.connect(this.send);
        return g;
    }

    tone(freq, { start = 0, dur = 0.6, gain = 0.1, type = 'sine', pan = 0, glideTo = null, attack = 0.01, wet = true } = {}) {
        const ctx = this.ctx, t = ctx.currentTime + start;
        const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
        if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur * 0.8);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(gain, t + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(this.out(pan, wet));
        o.start(t); o.stop(t + dur + 0.05);
    }

    bell(freq, opts = {}) {
        this.tone(freq, opts);
        this.tone(freq * 2.76, { ...opts, gain: (opts.gain || 0.1) * 0.18, dur: (opts.dur || 0.6) * 0.6 });
    }

    knock(start, pan) {
        const ctx = this.ctx, t = ctx.currentTime + start;
        const o = ctx.createOscillator(); o.type = 'sine';
        o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
        const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.22, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
        o.connect(g).connect(this.out(pan, false)); o.start(t); o.stop(t + 0.15);
        const src = ctx.createBufferSource(); src.buffer = this.noise;
        const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 3;
        const ng = ctx.createGain(); ng.gain.setValueAtTime(0.08, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
        src.connect(f).connect(ng).connect(this.out(pan, false)); src.start(t, Math.random()); src.stop(t + 0.06);
    }

    swish(up, start = 0) {
        const ctx = this.ctx, t = ctx.currentTime + start;
        const src = ctx.createBufferSource(); src.buffer = this.noise;
        const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
        f.frequency.setValueAtTime(up ? 400 : 2400, t);
        f.frequency.exponentialRampToValueAtTime(up ? 2400 : 400, t + 0.55);
        const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.09, t + 0.18); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
        src.connect(f).connect(g).connect(this.out(0, true)); src.start(t, Math.random()); src.stop(t + 0.65);
    }

    // ---- the palette -------------------------------------------------------------

    play(cue, strength = 1) {
        if (!this.ctx) return;
        this.played[cue] = (this.played[cue] || 0) + 1;
        const s = Math.max(0.5, Math.min(1, strength));
        switch (cue) {
            case 'smile':
                this.bell(523.25, { gain: 0.09 * s, dur: 0.9 });
                this.bell(659.25, { gain: 0.1 * s, dur: 1.2, start: 0.12 });
                break;
            case 'laugh':
                [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.bell(f, { gain: 0.08, dur: 0.6, start: i * 0.07, pan: -0.3 + i * 0.2 }));
                break;
            case 'surprise':
                this.tone(330, { glideTo: 740, dur: 0.45, gain: 0.08, type: 'triangle', attack: 0.04 });
                break;
            case 'nod':
                this.knock(0, 0); this.knock(0.18, 0);
                break;
            case 'shake':
                this.knock(0, -0.8); this.knock(0.2, 0.8);
                break;
            case 'away': this.swish(false); this.tone(196, { start: 0.15, dur: 0.6, gain: 0.03 }); break;
            case 'back': this.swish(true); this.tone(293.66, { start: 0.3, dur: 0.6, gain: 0.03 }); break;
            case 'worried':
                this.tone(440, { dur: 0.7, gain: 0.05 }); this.tone(369.99, { start: 0.22, dur: 0.9, gain: 0.05 });
                break;
            case 'frown':
                this.tone(196, { dur: 0.35, gain: 0.07, type: 'triangle', wet: false });
                break;
            // System sounds
            case 'connected':
                [392, 523.25, 659.25].forEach((f, i) => this.bell(f, { gain: 0.06, dur: 0.8, start: i * 0.12 }));
                break;
            case 'disconnected':
                [523.25, 392].forEach((f, i) => this.bell(f, { gain: 0.06, dur: 0.8, start: i * 0.16 }));
                break;
            case 'paused':
                [329.63, 261.63].forEach((f, i) => this.tone(f, { gain: 0.05, dur: 0.5, start: i * 0.15 }));
                break;
            case 'resumed':
                [261.63, 329.63].forEach((f, i) => this.tone(f, { gain: 0.05, dur: 0.5, start: i * 0.15 }));
                break;
            default: break;
        }
    }
}

module.exports = { CueSounds };

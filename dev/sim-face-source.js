// dev/sim-face-source.js — DEVELOPMENT ONLY. Stands in for SmartSpectra's
// face metrics so Hear a Smile can be built and tested without a camera.
// Emits batched expression probabilities, 478-point landmarks (only the
// points the cue detector reads are meaningful), talking and validation,
// following a scripted loop. Keys (sharer screen): Q smile, W laugh,
// E surprise, A nod, S head shake, D look away, F worried, G frown.

'use strict';

const { Emitter } = require('../src/emitter');

const SCRIPT = [
    { at: 2, act: 'smile' }, { at: 6, act: 'nod' }, { at: 9, act: 'surprise' }, { at: 12, act: 'shake' },
    { at: 15, act: 'turn' }, { at: 21, act: 'laugh' }, { at: 25, act: 'worried' }, { at: 29, act: 'frown' },
    { at: 33, act: 'gone' },
];
const LOOP = 38;

class SimFaceSource extends Emitter {
    constructor({ clock, params }) {
        super();
        this.clock = clock;
        this.p = params;
        this.acts = [];         // { act, start }
        window.__simFailLowFps = () => this.failLowFps();
        window.addEventListener('keydown', (e) => {
            const map = { q: 'smile', w: 'laugh', e: 'surprise', a: 'nod', s: 'shake', d: 'turn', f: 'worried', g: 'frown' };
            const act = map[e.key.toLowerCase()];
            if (act && this.timer && document.activeElement.tagName !== 'INPUT') this.trigger(act);
        });
    }

    trigger(act) { this.acts.push({ act, start: this.clock() }); }

    // Dev only: act like SmartSpectra stopping for a sustained low frame rate.
    failLowFps() {
        this.emit('error', { code: 14, name: 'SustainedLowFrameRate', retryable: true, fatal: false, friendly: 'low fps (sim)' });
        this.emit('status', 'Error');
    }

    async start() {
        this.emit('status', 'Starting');
        await new Promise((r) => setTimeout(r, 300));
        this.t0 = this.clock();
        this.lastGen = this.t0;
        this.lastFlush = this.t0;
        this.pending = { expressions: [], landmarks: [], talking: [] };
        this.scripted = this.p.get('script') !== '0';
        this.loopIdx = -1;
        this.emit('stream', this.fakeStream());
        this.emit('status', 'Running');
        this.emit('validation', { code: 0, name: 'Ok', ok: true, tuning: false, hint: '' });
        this.timer = setInterval(() => this.tick(), 33);
    }

    async stop() {
        clearInterval(this.timer); this.timer = null;
        clearInterval(this.drawTimer);
        this.emit('stream', null);
        this.emit('status', 'Idle');
    }

    active(now, act, dur) { return this.acts.some((a) => a.act === act && now - a.start >= 0 && now - a.start < dur); }

    state(now) {
        // Scripted acts
        if (this.scripted) {
            const t = ((now - this.t0) / 1000) % LOOP;
            const loop = Math.floor((now - this.t0) / 1000 / LOOP);
            for (const s of SCRIPT) {
                const key = `${loop}:${s.at}`;
                if (t >= s.at && !this.done?.has(key)) { (this.done ||= new Set()).add(key); this.trigger(s.act); }
            }
        }
        const st = { happy: 2, surprise: 1, sad: 2, fear: 1, angry: 1, disgust: 1, contempt: 1, neutral: 90, yaw: 0, pitch: 0.45, talking: false, gone: false };
        for (const a of this.acts) {
            const dt = (now - a.start) / 1000;
            if (dt < 0) continue;
            const bump = (d) => (dt < d ? Math.sin(Math.PI * Math.min(1, dt / d)) : 0);
            switch (a.act) {
                case 'smile': if (dt < 2.4) { st.happy = Math.max(st.happy, 85 * Math.min(1, dt / 0.3)); st.neutral = 10; } break;
                case 'laugh': if (dt < 2.4) { st.happy = Math.max(st.happy, 95 * Math.min(1, dt / 0.3)); st.talking = true; st.neutral = 3; } break;
                case 'surprise': if (dt < 1.4) { st.surprise = Math.max(st.surprise, 80 * Math.min(1, dt / 0.2)); st.neutral = 15; } break;
                case 'worried': if (dt < 3.2) { st.sad = 45; st.fear = 35; st.neutral = 15; } break;
                case 'frown': if (dt < 3.2) { st.angry = 35; st.disgust = 30; st.contempt = 10; st.neutral = 20; } break;
                case 'nod': st.pitch += 0.09 * bump(0.7); break;
                case 'shake': if (dt < 1.3) st.yaw += 0.13 * Math.sin(dt / 1.3 * Math.PI * 3); break;
                case 'turn': if (dt < 3.5) st.yaw = 0.34 * Math.min(1, dt / 0.3); break;
                case 'gone': if (dt < 3.5) st.gone = true; break;
                default: break;
            }
        }
        this.acts = this.acts.filter((a) => now - a.start < 5000);
        return st;
    }

    landmarks(st) {
        const pts = new Array(478);
        const cx = 320, eyeY = 200, eyeDx = 100, faceH = 150;
        for (let i = 0; i < 478; i++) pts[i] = { x: cx, y: eyeY + 40 };
        pts[33] = { x: cx - eyeDx / 2, y: eyeY };
        pts[263] = { x: cx + eyeDx / 2, y: eyeY };
        pts[1] = { x: cx - eyeDx / 2 + (0.5 + st.yaw) * eyeDx + (Math.random() - 0.5) * 0.6, y: eyeY + st.pitch * faceH + (Math.random() - 0.5) * 0.6 };
        pts[152] = { x: cx, y: eyeY + faceH };
        return pts;
    }

    tick() {
        const now = this.clock();
        while (this.lastGen + 66 <= now) {
            this.lastGen += 66;
            const t = this.lastGen;
            const st = this.state(t);
            this.cur = st;
            if (st.gone) continue;
            const jitter = () => (Math.random() - 0.5) * 3;
            this.pending.expressions.push({ ts: t, scores: {
                happy: st.happy + jitter(), surprise: st.surprise + jitter(), sad: st.sad, fear: st.fear,
                angry: st.angry, disgust: st.disgust, contempt: st.contempt, neutral: st.neutral } });
            this.pending.landmarks.push({ ts: t, pts: this.landmarks(st), reset: false, stable: true });
            this.pending.talking.push({ ts: t, detected: st.talking });
        }
        if (now - this.lastFlush >= 500) {
            this.lastFlush = now;
            const gone = this.cur && this.cur.gone;
            if (gone !== this.wasGone) {
                this.wasGone = gone;
                this.emit('validation', gone
                    ? { code: 1, name: 'NoFaceFound', ok: false, tuning: false, hint: 'No face found. Move into view.' }
                    : { code: 0, name: 'Ok', ok: true, tuning: false, hint: '' });
            }
            const batch = this.pending;
            this.pending = { expressions: [], landmarks: [], talking: [] };
            if (batch.expressions.length) this.emit('face', { ...batch, arrival: now });
        }
    }

    fakeStream() {
        const c = document.createElement('canvas'); c.width = 640; c.height = 400;
        const ctx = c.getContext('2d');
        const draw = () => {
            const st = this.cur || { yaw: 0, pitch: 0.45, happy: 0, surprise: 0, gone: false };
            ctx.fillStyle = '#2a2440'; ctx.fillRect(0, 0, 640, 400);
            if (!st.gone) {
                const x = 320 - st.yaw * 260, y = 200 + (st.pitch - 0.45) * 300;
                ctx.fillStyle = '#d7b393'; ctx.beginPath(); ctx.ellipse(x, y, 95, 120, 0, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = '#2a2440';
                ctx.beginPath(); ctx.arc(x - 35, y - 25, 9 + st.surprise / 25, 0, Math.PI * 2); ctx.arc(x + 35, y - 25, 9 + st.surprise / 25, 0, Math.PI * 2); ctx.fill();
                ctx.lineWidth = 7; ctx.strokeStyle = '#7a3b3b'; ctx.beginPath();
                const smile = (st.happy - 20) / 80;
                ctx.moveTo(x - 40, y + 45); ctx.quadraticCurveTo(x, y + 45 + 40 * smile, x + 40, y + 45); ctx.stroke();
            }
            ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.font = '16px sans-serif'; ctx.fillText('SIMULATED CAMERA', 16, 26);
        };
        draw();
        this.drawTimer = setInterval(draw, 66);
        return c.captureStream ? c.captureStream(15) : null;
    }
}

module.exports = { SimFaceSource };

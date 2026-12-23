// cues.js
// Turns SmartSpectra face metrics into a handful of conversational cues.
//
// Principle: describe the face, not the mind. Cues are named for what a
// sighted person would see ("a smile", "a nod", "a frown"), never for what
// someone feels. The expression model gives probabilities, so a cue fires
// only when an expression is strong *and* held, with a cooldown so it
// never chatters. Worried looks and frowns are off unless both people turn
// them on: misreading a frown costs more than missing a smile.
//
// Head movement comes from SmartSpectra's 478 face landmarks (MediaPipe
// face-mesh numbering): nose tip vs. eye corners gives a yaw proxy, nose tip
// vs. eye line and chin gives a pitch proxy. A nod is a down-and-up swing in
// pitch; a head shake is two or more swings in yaw; "looked away" is a held
// turn or the face leaving the frame.

'use strict';

const { Emitter } = require('./emitter');

const CUES = {
    smile: { label: 'Smile', group: 'smiles' },
    laugh: { label: 'Laugh', group: 'smiles' },
    surprise: { label: 'Surprised look', group: 'surprise' },
    nod: { label: 'Nod', group: 'head' },
    shake: { label: 'Head shake', group: 'head' },
    away: { label: 'Looked away', group: 'attention' },
    back: { label: 'Looking back', group: 'attention' },
    worried: { label: 'Worried look', group: 'worried' },
    frown: { label: 'Frown', group: 'frown' },
};

const GROUPS = {
    smiles: { label: 'Smiles and laughs', on: true },
    surprise: { label: 'Surprised looks', on: true },
    head: { label: 'Nods and head shakes', on: true },
    attention: { label: 'Looking away and back', on: true },
    worried: { label: 'Worried looks', on: false },
    frown: { label: 'Frowns', on: false },
};

const SENSITIVITY = { low: 1.3, normal: 1, high: 0.75 };

// MediaPipe face-mesh indices
const L_EYE = 33, R_EYE = 263, NOSE = 1, CHIN = 152;

const pt = (p) => (Array.isArray(p) ? { x: p[0], y: p[1] } : p);

class CueDetector extends Emitter {
    constructor({ clock }) {
        super();
        this.clock = clock;
        this.k = 1;
        this.reset();
    }

    setSensitivity(name) { this.k = SENSITIVITY[name] || 1; }

    reset() {
        this.ema = { happy: 0, surprise: 0, sad: 0, fear: 0, angry: 0, disgust: 0, contempt: 0, neutral: 100 };
        this.lastExprTs = 0;
        this.holds = {};
        this.head = [];                 // { ts, yaw, pitch }
        this.lastHeadCue = -Infinity;
        this.headFrom = 0;              // ignore samples before the last head cue
        this.talkingUntil = 0;
        this.away = false;
        this.awaySince = 0;
        this.frontalSince = 0;
        this.lastLandmarkArrival = 0;
        this.faceVisible = true;
        this.lastMetersAt = 0;
    }

    // face: { expressions: [{ ts, scores }], landmarks: [{ ts, pts, reset }], talking: [{ ts, detected }] }
    ingest(face, arrival = this.clock()) {
        for (const t of face.talking || []) if (t.detected) this.talkingUntil = Math.max(this.talkingUntil, t.ts + 700);
        for (const e of face.expressions || []) this.onExpression(e.ts, e.scores);
        if (face.landmarks && face.landmarks.length) {
            this.lastLandmarkArrival = arrival;
            for (const l of face.landmarks) this.onLandmarks(l.ts, l.pts, l.reset);
        }
        this.emitMeters();
    }

    talking(ts) { return ts <= this.talkingUntil; }

    // The SDK says no face / bad view (validation status).
    setFaceVisible(visible) {
        this.faceVisible = visible;
        if (!visible) this.frontalSince = 0;
    }

    // Called a few times a second: face-gone timeouts don't come with data.
    tick(now = this.clock()) {
        const gone = !this.faceVisible || (this.lastLandmarkArrival && now - this.lastLandmarkArrival > 1800);
        if (gone && !this.away) {
            if (!this.awaySince) this.awaySince = now;
            if (now - this.awaySince > 1500) this.setAway(true, now);
        } else if (!gone && !this.away) this.awaySince = 0;
    }

    // ---- expressions ---------------------------------------------------------

    onExpression(ts, s) {
        const dt = this.lastExprTs ? Math.min(1000, Math.max(0, ts - this.lastExprTs)) : 1000;
        this.lastExprTs = ts;
        const a = 1 - Math.exp(-dt / 350);
        for (const key of Object.keys(this.ema)) {
            const v = s[key] == null ? 0 : s[key];
            this.ema[key] += a * (v - this.ema[key]);
        }
        const k = this.k;
        const { happy, surprise } = this.ema;
        // Presage's model card: face analysis doesn't work when the face is
        // significantly rotated. Never fire expression cues while the head is
        // turned or the face is out of view; smoothing keeps running so a cue
        // can still fire once the person faces the camera again.
        const facing = !this.away && (this.yaw == null || Math.abs(this.yaw) <= 0.15);
        const worried = this.ema.sad + this.ema.fear;
        const frown = this.ema.angry + this.ema.disgust + this.ema.contempt;
        const cap = (x) => Math.min(95, x);

        this.hold('smile', happy >= cap(55 * k) && facing, happy < 30, 400, 3500, ts, () => {
            const laugh = this.talking(ts) && happy >= cap(78 * k);
            this.fire(laugh ? 'laugh' : 'smile', happy / 100, ts);
        });
        this.hold('surprise', surprise >= cap(50 * k) && facing, surprise < 25, 250, 4000, ts, () => this.fire('surprise', surprise / 100, ts));
        this.hold('worried', worried >= cap(55 * k) && facing, worried < 30, 1500, 10000, ts, () => this.fire('worried', Math.min(1, worried / 100), ts));
        this.hold('frown', frown >= cap(55 * k) && facing, frown < 30, 1500, 10000, ts, () => this.fire('frown', Math.min(1, frown / 100), ts));
    }

    hold(name, on, off, holdMs, cooldownMs, ts, fire) {
        const st = this.holds[name] || (this.holds[name] = { armed: true, since: null, last: -Infinity });
        if (off) { st.armed = true; st.since = null; return; }
        if (on && st.armed) {
            if (st.since == null) st.since = ts;
            if (ts - st.since >= holdMs && ts - st.last >= cooldownMs) {
                st.armed = false; st.last = ts; fire();
            }
        } else if (!on) st.since = null;
    }

    // ---- head movement --------------------------------------------------------

    onLandmarks(ts, pts, reset) {
        if (!pts || pts.length <= CHIN) return;
        if (reset) this.head = [];
        const L = pt(pts[L_EYE]), R = pt(pts[R_EYE]), N = pt(pts[NOSE]), C = pt(pts[CHIN]);
        const eyeDx = R.x - L.x;
        const eyeMid = (L.y + R.y) / 2;
        const faceH = C.y - eyeMid;
        if (Math.abs(eyeDx) < 1e-6 || faceH <= 0) return;
        const yaw = (N.x - L.x) / eyeDx - 0.5;
        const pitch = (N.y - eyeMid) / faceH;
        this.head.push({ ts, yaw, pitch });
        while (this.head.length && this.head[0].ts < ts - 5000) this.head.shift();
        this.yaw = yaw; this.pitch = pitch;

        this.checkAway(ts, yaw);
        if (this.away) return;
        if (ts - this.lastHeadCue < 1200) return;
        const talkK = this.talking(ts) ? 1.5 : 1;
        if (this.swings(ts, 'pitch', 0.035 * this.k * talkK, 1300, 'yaw', 0.06) >= 1) {
            this.headCue('nod', ts);
        } else if (this.swings(ts, 'yaw', 0.05 * this.k * talkK, 1600, 'pitch', 0.06) >= 2) {
            this.headCue('shake', ts);
        }
    }

    headCue(cue, ts) {
        this.lastHeadCue = ts;
        this.headFrom = ts;
        this.fire(cue, 1, ts);
    }

    // Zig-zag turn count on one axis within a window, requiring the other
    // axis to stay fairly still (a nod isn't a head shake).
    swings(now, key, h, windowMs, otherKey, otherMax) {
        const from = Math.max(now - windowMs, this.headFrom);
        const pts = this.head.filter((p) => p.ts >= from);
        if (pts.length < 4) return 0;
        let lo = Infinity, hi = -Infinity;
        for (const p of pts) { lo = Math.min(lo, p[otherKey]); hi = Math.max(hi, p[otherKey]); }
        if (hi - lo > otherMax) return 0;
        let turns = 0, dir = 0, ref = pts[0][key], ext = ref;
        for (const p of pts) {
            const v = p[key];
            if (dir === 0) {
                if (v - ref >= h) { dir = 1; ext = v; } else if (ref - v >= h) { dir = -1; ext = v; }
            } else if (dir === 1) {
                if (v > ext) ext = v; else if (ext - v >= h) { turns++; dir = -1; ext = v; }
            } else {
                if (v < ext) ext = v; else if (v - ext >= h) { turns++; dir = 1; ext = v; }
            }
        }
        // For a nod, the first leg must go *down* (pitch increases as the nose dips).
        if (key === 'pitch' && turns >= 1) {
            const firstMove = pts.find((p) => Math.abs(p.pitch - pts[0].pitch) >= h);
            if (!firstMove || firstMove.pitch < pts[0].pitch) return 0;
        }
        return turns;
    }

    checkAway(ts, yaw) {
        const turned = Math.abs(yaw) > 0.2 * this.k;
        const now = this.clock();
        if (turned && !this.away) {
            if (!this.awaySince) this.awaySince = now;
            if (now - this.awaySince > 1500) this.setAway(true, now);
        } else if (!turned) {
            if (!this.away) this.awaySince = 0;
            else {
                if (!this.frontalSince) this.frontalSince = now;
                if (now - this.frontalSince > 1000 && this.faceVisible) this.setAway(false, now);
            }
        }
    }

    setAway(away, now) {
        this.away = away;
        this.awaySince = 0;
        this.frontalSince = 0;
        this.fire(away ? 'away' : 'back', 1, now);
    }

    // ---- output ----------------------------------------------------------------

    fire(cue, strength, ts) {
        this.emit('cue', { cue, strength: Math.round(strength * 100) / 100, ts });
    }

    emitMeters() {
        const now = this.clock();
        if (now - this.lastMetersAt < 100) return;
        this.lastMetersAt = now;
        this.emit('meters', {
            happy: this.ema.happy,
            surprise: this.ema.surprise,
            worried: this.ema.sad + this.ema.fear,
            frown: this.ema.angry + this.ema.disgust + this.ema.contempt,
            yaw: this.yaw, pitch: this.pitch,
            talking: this.talking(this.lastExprTs),
            away: this.away,
        });
    }
}

module.exports = { CueDetector, CUES, GROUPS, SENSITIVITY };

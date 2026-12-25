// sources/presage-face.js
// Live face source: the Presage SmartSpectra SDK (face metrics bundle:
// landmarks, blinking, talking, expressions) running behind Electron's
// renderer bridge. Emits app-shaped events so the cue detector never touches
// SDK types directly. Only the sharer runs this; listeners need no camera.
//
// Events: 'status' (name), 'validation' ({ code, name, ok, tuning, hint }),
//         'face' ({ expressions: [{ ts, scores }], landmarks: [{ ts, pts, reset }],
//                   talking: [{ ts, detected }], arrival }),
//         'stream' (MediaStream | null), 'error' ({ code, name, message, retryable, friendly })

'use strict';

const {
    SmartSpectraSDK,
    ProcessingStatus,
    ValidationCode,
    SmartSpectraErrorCode,
    faceMetrics,
} = require('@smartspectra/node-sdk/renderer');
const { decodeMetrics } = require('@smartspectra/node-sdk/messages');
const { Emitter } = require('../emitter');

const invert = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [v, k.replace(/^k/, '')]));
const STATUS_NAMES = invert(ProcessingStatus);
const VALIDATION_NAMES = invert(ValidationCode);
const ERROR_NAMES = invert(SmartSpectraErrorCode);

const FRIENDLY_ERRORS = {
    AuthenticationFailed: 'Presage rejected the API key. Check it in Settings.',
    CreditExhausted: 'Your Presage account is out of credits for now.',
    MetricNotAuthorized: 'Your Presage key is not enabled for face metrics. Face metrics need a Premium key.',
    ConfigurationFailed: 'The SDK could not start face metrics with this key. Face metrics need a Premium key.',
    NetworkError: 'Could not reach Presage to check your API key. Check your internet connection.',
    InputUnavailable: 'The camera is not available. Close other apps using it, check Windows Settings > Privacy & security > Camera (turn on "Let desktop apps access your camera"), or pick another camera in Settings.',
    SustainedLowFrameRate: 'The camera stopped because its frame rate stayed too low. Turn on a light in front of you, close other heavy apps, then press Restart camera.',
};

// Errors that restarting the camera can't fix.
const FATAL_ERRORS = new Set(['AuthenticationFailed', 'CreditExhausted', 'MetricNotAuthorized', 'ConfigurationFailed']);

// Presage's pipeline needs a sustained ~25 fps (docs/measurement-quality.md).
// Every frame is copied from the camera to the SDK, so a smaller picture keeps
// slower laptops above that. Face cues work fine at 640x480.
const QUALITY = {
    smooth: { width: 640, height: 480 },
    sharp: { width: 1280, height: 720 },
};

// Frames the camera produced over `ms` (track.stats counts them at the source).
function measureFps(track, ms) {
    if (!track || !track.stats || typeof track.stats.totalFrames !== 'number') return Promise.resolve(null);
    const a = track.stats.totalFrames;
    const t = performance.now();
    return new Promise((resolve) => setTimeout(() => {
        resolve(Math.round(((track.stats.totalFrames - a) * 1000) / (performance.now() - t)));
    }, ms));
}

// In low light, webcams lengthen each exposure and drop to 8-15 fps. Where the
// camera lets us, cap the exposure at 30 ms (fits 30 fps): the picture gets
// darker but the frame rate stays up. Chrome's exposureTime unit is 100 µs.
async function shortenExposure(track) {
    const caps = track && track.getCapabilities ? track.getCapabilities() : {};
    if (!caps.exposureMode || !caps.exposureMode.includes('manual') || !caps.exposureTime) return false;
    const t = Math.max(caps.exposureTime.min, Math.min(caps.exposureTime.max, 300));
    try {
        await track.applyConstraints({ advanced: [{ exposureMode: 'manual', exposureTime: t }] });
        console.log('[hear-a-smile] low light: exposure capped at', t / 10, 'ms');
        return true;
    } catch (err) {
        console.warn('[hear-a-smile] could not set exposure', err);
        return false;
    }
}

async function openCamera(cameraId, quality) {
    const size = QUALITY[quality] || QUALITY.smooth;
    const base = cameraId ? { deviceId: { exact: cameraId } } : { facingMode: 'user' };
    // First every mode that promises 24+ fps (chosen size, then other common
    // sizes), then the chosen size at whatever rate the camera can manage.
    const sizes = [size, QUALITY.sharp, { width: 640, height: 360 }, QUALITY.smooth]
        .filter((s, i, all) => all.findIndex((t) => t.width === s.width && t.height === s.height) === i);
    const attempts = [
        ...sizes.map((s) => ({ ...base, width: { ideal: s.width }, height: { ideal: s.height }, frameRate: { min: 24, ideal: 30 } })),
        { ...base, width: { ideal: size.width }, height: { ideal: size.height }, frameRate: { ideal: 30 } },
        { ...base },
    ];
    let lastErr = null;
    for (const video of attempts) {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
            // Some cameras accept a 24+ fps request but report a slower mode.
            const track = stream.getVideoTracks()[0];
            const fr = track && track.getSettings().frameRate;
            if (video.frameRate && video.frameRate.min && fr && fr < 24) { stream.getTracks().forEach((t) => t.stop()); continue; }
            return stream;
        } catch (err) {
            lastErr = err;
            // Only a constraint the camera can't meet is worth retrying looser.
            if (!err || (err.name !== 'OverconstrainedError' && err.name !== 'ConstraintNotSatisfiedError')) break;
        }
    }
    throw lastErr || new Error('camera unavailable');
}

function tsToNumber(ts) {
    if (ts == null) return 0;
    if (typeof ts === 'number') return ts;
    if (typeof ts === 'bigint') return Number(ts);
    if (typeof ts.toNumber === 'function') return ts.toNumber();
    return Number(ts);
}

// SDK expression type (number or name) -> our score keys.
const EXPR_KEYS = { 1: 'angry', 2: 'contempt', 3: 'disgust', 4: 'fear', 5: 'happy', 6: 'neutral', 7: 'sad', 8: 'surprise' };
function exprKey(type) {
    if (typeof type === 'number') return EXPR_KEYS[type];
    const s = String(type || '').toLowerCase();
    return Object.values(EXPR_KEYS).includes(s) ? s : null;
}

class PresageFaceSource extends Emitter {
    constructor() {
        super();
        this.sdk = null;
        this.ownStream = null;
        this.lastValidation = null;
        this.label = 'Presage SmartSpectra';
    }

    async start({ apiKey, telemetry = false, cameraId = '', quality = 'smooth' }) {
        const requestedMetrics = [...faceMetrics];

        const sdk = new SmartSpectraSDK({
            apiKey,
            requestedMetrics,
            enableTelemetry: !!telemetry,
            enableAccumulatedOutput: false,
        });
        this.sdk = sdk;

        sdk.on('processingStatus', (status) => this.emit('status', STATUS_NAMES[status] || String(status)));

        sdk.on('validationStatus', (code, _ts, hint) => {
            const v = {
                code,
                name: VALIDATION_NAMES[code] || String(code),
                ok: code === ValidationCode.kOk,
                tuning: code === ValidationCode.kCameraTuning,
                hint: hint || '',
            };
            // Debounce: only forward real changes.
            if (this.lastValidation && this.lastValidation.code === v.code && this.lastValidation.hint === v.hint) return;
            this.lastValidation = v;
            this.emit('validation', v);
        });

        sdk.on('metrics', (buf) => {
            const arrival = performance.timeOrigin + performance.now();
            let m;
            try { m = decodeMetrics(buf); } catch (e) { console.error('[hear-a-smile] decode failed', e); return; }
            if (!m || m instanceof Uint8Array || !m.face) return;
            const f = m.face;
            const expressions = (f.expression || []).map((e) => {
                const scores = {};
                for (const sc of e.scores || []) { const k = exprKey(sc.type); if (k) scores[k] = sc.confidence; }
                return { ts: tsToNumber(e.timestamp) / 1000, scores };
            });
            const landmarks = (f.landmarks || []).map((l) => ({
                ts: tsToNumber(l.timestamp) / 1000,
                pts: (l.value || []).map((p) => ({ x: p.x, y: p.y })),
                reset: !!l.reset,
                stable: !!l.stable,
            }));
            const talking = (f.talking || []).map((t) => ({ ts: tsToNumber(t.timestamp) / 1000, detected: !!t.detected }));
            this.emit('face', { expressions, landmarks, talking, arrival });
        });

        sdk.on('error', (code, message, retryable) => this.emit('error', this.describeError(code, message, retryable)));

        sdk.on('streamAvailable', (stream) => this.emit('stream', stream));

        try {
            this.ownStream = await openCamera(cameraId, quality);
        } catch (err) {
            await this.stop();
            const msg = cameraId
                ? 'The selected camera is not available. Choose "Automatic" or another camera in Settings, and check Windows Settings > Privacy & security > Camera.'
                : FRIENDLY_ERRORS.InputUnavailable;
            throw Object.assign(new Error(msg), { friendly: msg });
        }
        const track = this.ownStream.getVideoTracks()[0];
        if (track) console.log('[hear-a-smile] camera settings', JSON.stringify(track.getSettings()));
        this.emit('stream', this.ownStream);

        // Check the camera's real frame rate before SmartSpectra starts (it
        // stops a session that stays under ~25 fps), and switch to the
        // low-light exposure if that helps.
        this.lowLight = false;
        await new Promise((r) => setTimeout(r, 500)); // let the camera settle
        if (!this.sdk) return;
        const fps = await measureFps(track, 1500);
        if (!this.sdk) return;
        if (fps != null && fps < 24 && await shortenExposure(track)) {
            this.lowLight = true;
            const after = await measureFps(track, 1500);
            if (!this.sdk) return;
            this.emit('lowlight', { before: fps, after });
        } else if (fps != null && fps < 24) {
            this.emit('lowlight', { before: fps, after: null, unsupported: true });
        }
        // Keep watching: if the light drops mid-call, try the same fix once.
        let slow = 0;
        this.monitor = setInterval(async () => {
            if (!this.sdk || this.lowLight) return;
            const f = await measureFps(track, 900);
            slow = f != null && f < 22 ? slow + 1 : 0;
            if (slow >= 2 && !this.lowLight && await shortenExposure(track)) {
                this.lowLight = true;
                this.emit('lowlight', { before: f, after: null });
            }
        }, 1000);



        try {
            await sdk.start();
        } catch (err) {
            const e = this.describeError(err.code, err.message, false);
            await this.stop();
            throw Object.assign(new Error(e.friendly), e);
        }
    }

    describeError(code, message, retryable) {
        const name = ERROR_NAMES[code] || String(code);
        return { code, name, message, retryable, fatal: FATAL_ERRORS.has(name), friendly: FRIENDLY_ERRORS[name] || message || 'Something went wrong in the SDK.' };
    }

    async stop() {
        const sdk = this.sdk;
        this.sdk = null;
        if (this.monitor) { clearInterval(this.monitor); this.monitor = null; }
        if (sdk) {
            try { await sdk.stop(); } catch (e) { /* may already be stopped */ }
            try { sdk.destroy(); } catch (e) { /* already destroyed */ }
        }
        if (this.ownStream) {
            this.ownStream.getTracks().forEach((t) => t.stop());
            this.ownStream = null;
        }
        this.lastValidation = null;
        this.emit('stream', null);
        this.emit('status', 'Idle');
    }
}

module.exports = { PresageFaceSource };

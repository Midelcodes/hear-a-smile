// sharer.js — the camera side. Runs SmartSpectra face metrics, turns them
// into cues, and sends only the cue names the sharer allows (and the
// listener wants). Every cue is shown in "What your partner hears" with
// whether it was sent, so nothing leaves the laptop unseen.

'use strict';

const { CueDetector, CUES, GROUPS } = require('./cues');
const { newRoomCode } = require('./relay');

const NO_FACE = /noface|facenotfound|nosubject|face_not|no_face/i;

function createSharer(app) {
    const { $, store, source, relay, sounds, clock } = app;
    const detector = new CueDetector({ clock });
    const state = {
        on: false, paused: false, code: '', partner: false, partnerWants: null, seq: 0, tickTimer: null,
        camStopped: false, lastError: null, fps: 0,
    };
    const MIN_FPS = 25; // Presage's pipeline needs a sustained ~25 fps.

    function applySensitivity() { detector.setSensitivity(store.getSettings().sensitivity); }
    applySensitivity();

    function renderShareGroups() {
        const box = $('share-groups');
        box.innerHTML = '';
        const groups = store.getSettings().shareGroups;
        for (const [id, g] of Object.entries(GROUPS)) {
            const label = document.createElement('label');
            label.className = 'check';
            const input = document.createElement('input');
            input.type = 'checkbox'; input.checked = !!groups[id];
            input.addEventListener('change', () => {
                const s = store.getSettings();
                app.saveSetting({ shareGroups: { ...s.shareGroups, [id]: input.checked } });
                sendState();
            });
            label.append(input, document.createTextNode(` ${g.label}${g.on ? '' : ' (off unless you both choose it)'}`));
            box.appendChild(label);
        }
    }

    function begin() {
        app.setCam(false);
        $('key-form').hidden = app.simulator || !!store.getApiKey();
        renderShareGroups();
        // The SDK couldn't load on this PC (usually Microsoft's runtime is missing).
        const blocked = !app.simulator && (app.sdkStatus === 'missing-runtime' || app.sdkStatus === 'load-failed');
        $('runtime-box').hidden = !blocked;
        $('runtime-detail').textContent = blocked
            ? (app.sdkStatus === 'missing-runtime' ? `Missing: ${app.sdkError}.` : `Details: ${app.sdkError}`)
            : '';
        if (blocked && app.sdkStatus === 'load-failed') {
            $('runtime-title').textContent = "SmartSpectra couldn't start on this computer";
            $('runtime-body').textContent = 'This usually means Microsoft\'s Visual C++ Redistributable (x64) or the graphics driver needs installing or updating. Install the Microsoft component below, update your graphics driver from Windows Update, then reopen Hear a Smile. Listening works without it.';
        }
        if (blocked) {
            $('consent-check').checked = false;
            $('consent-yes').disabled = true;
            $('consent-check').disabled = true;
            app.show('consent');
            return;
        }
        $('consent-check').disabled = false;
        if (store.hasConsent() && (store.getApiKey() || app.simulator)) { start(); return; }
        $('consent-check').checked = false;
        $('consent-yes').disabled = true;
        app.show('consent');
    }

    async function start() {
        state.on = true;
        state.paused = false;
        state.partner = false;
        state.partnerWants = null;
        detector.reset();
        applySensitivity();
        state.code = newRoomCode();
        $('room-code').textContent = `${state.code.slice(0, 3)} ${state.code.slice(3)}`;
        $('room-code').setAttribute('aria-label', `Room code ${state.code.split('').join(' ')}`);
        $('partner-status').textContent = 'Read this code to your partner. They choose "I\'m listening" and type it in.';
        $('partner-hears').textContent = '';
        $('sent-log').innerHTML = '';
        $('btn-pause').firstChild.textContent = 'Pause sharing ';
        $('monitor').checked = store.getSettings().monitor;
        app.show('share');
        app.showRelayHint('relay-hint-share');
        relay.connect(store.getSettings().relayUrl, state.code, 'sharer');
        state.tickTimer = setInterval(() => detector.tick(), 250);
        const ok = await startCamera();
        if (!ok && state.on && !state.camStopped) await end({ quiet: true });
    }

    // Starts (or restarts) the camera and SDK for the current code.
    async function startCamera() {
        state.camStopped = false;
        state.lastError = null;
        $('cam-stopped').hidden = true;
        $('btn-pause').disabled = false;
        app.setCam(true, 'Camera starting');
        try {
            await source.start({
                apiKey: store.getApiKey(),
                telemetry: store.getSettings().telemetry,
                cameraId: store.getSettings().cameraId,
                quality: store.getSettings().cameraQuality,
            });
            refreshCameraList();
            return true;
        } catch (err) {
            console.error('[hear-a-smile] camera start failed', err);
            if (!state.on) return false;
            if (err.fatal) { app.toast(err.friendly || err.message, 9000); return false; }
            cameraStopped(err);
            return false;
        }
    }

    // The SDK stopped (low frame rate, camera lost...). Keep the code and the
    // partner's connection, tell the partner, and let the sharer restart once
    // they've fixed the cause. Presage asks apps not to restart automatically.
    function cameraStopped(err) {
        if (!state.on || state.camStopped) return;
        state.camStopped = true;
        detector.reset();
        source.stop().catch(() => {});
        relay.send({ type: 'state', camera: 'on', paused: true, reason: 'camera' });
        $('btn-pause').disabled = true;
        const low = err && err.name === 'SustainedLowFrameRate';
        const fps = state.fps ? ` Your camera was giving about ${state.fps} frames per second; it needs ${MIN_FPS} or more.` : '';
        $('cam-stopped-text').textContent = low
            ? `The frame rate stayed too low for SmartSpectra.${fps} Webcams slow down in dim light: turn on a bright lamp facing you (not behind you), close other apps using the camera, then restart. To check, open the Windows Camera app: if it looks choppy too, the room is too dark for this webcam.`
            : ((err && (err.friendly || err.message)) || 'The camera stopped unexpectedly.') + ' Then press Restart camera.';
        $('cam-stopped').hidden = false;
        app.setCam(false, 'Camera stopped');
        $('btn-restart-cam').focus();
    }

    async function restartCamera() {
        if (!state.on || !state.camStopped) return;
        detector.reset();
        $('btn-restart-cam').disabled = true;
        // Windows can take a moment to release the camera after a stop;
        // reopening at once can give a black picture.
        await new Promise((r) => setTimeout(r, 1200));
        $('btn-restart-cam').disabled = false;
        if (!state.on) return;
        if (await startCamera()) {
            state.paused = false;
            $('btn-pause').firstChild.textContent = 'Pause sharing ';
            $('btn-pause').classList.remove('paused');
            sendState();
        } else if (state.on && !state.camStopped) {
            await end({ quiet: true });
        }
    }

    async function end({ quiet = false } = {}) {
        if (!state.on) return;
        state.on = false;
        state.camStopped = false;
        $('cam-stopped').hidden = true;
        $('btn-pause').disabled = false;
        clearInterval(state.tickTimer);
        relay.send({ type: 'state', camera: 'off' });
        try { await source.stop(); } catch { /* already stopped */ }
        relay.close();
        detector.reset();
        app.setCam(false);
        if (!quiet) app.toast('Camera off. Sharing ended.');
        app.goWelcome({ speak: false });
    }

    function sharedGroups() {
        const g = store.getSettings().shareGroups;
        return Object.keys(GROUPS).filter((id) => g[id]);
    }

    function sendState() {
        relay.send({ type: 'state', camera: 'on', paused: state.paused, shares: sharedGroups() });
    }

    function togglePause() {
        if (!state.on || state.camStopped) return;
        state.paused = !state.paused;
        $('btn-pause').firstChild.textContent = state.paused ? 'Resume sharing ' : 'Pause sharing ';
        $('btn-pause').classList.toggle('paused', state.paused);
        sendState();
        app.toast(state.paused ? 'Sharing paused. Nothing is sent until you resume.' : 'Sharing resumed.');
    }

    function log(cue, status) {
        const li = document.createElement('li');
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        li.className = status === 'sent' ? 'sent' : 'held';
        const reason = {
            sent: 'sent',
            paused: 'not sent: paused',
            mine: 'not sent: you turned this off',
            theirs: 'not sent: your partner turned this off',
            alone: 'not sent: no partner yet',
        }[status];
        li.innerHTML = '<span class="cue-name"></span><span class="cue-meta"></span>';
        li.querySelector('.cue-name').textContent = CUES[cue].label;
        li.querySelector('.cue-meta').textContent = `${time} · ${reason}`;
        const list = $('sent-log');
        list.prepend(li);
        while (list.children.length > 12) list.lastChild.remove();
    }

    // ---- SDK and relay events ------------------------------------------------------

    source.on('stream', (stream) => {
        const v = $('preview');
        v.srcObject = stream || null;
        if (stream) { v.play().catch(() => {}); watchFps(stream, v); } else stopFps();
    });

    // Live frame-rate readout, so the sharer can see low light slowing the
    // camera down before SmartSpectra gives up.
    // Uses the track's own frame counter (frames the camera produced) where
    // available, otherwise frames presented in the preview. Each new stream
    // gets a fresh counter, so restarts never add up.
    let fpsTimer = null;
    let fpsGen = 0;
    function watchFps(stream, v) {
        stopFps();
        const gen = ++fpsGen;
        const track = stream.getVideoTracks()[0];
        const useStats = !!(track && track.stats && typeof track.stats.totalFrames === 'number');
        let presented = 0;
        if (!useStats && typeof v.requestVideoFrameCallback === 'function') {
            const onFrame = (_now, meta) => {
                if (gen !== fpsGen) return;
                presented = meta && typeof meta.presentedFrames === 'number' ? meta.presentedFrames : presented + 1;
                v.requestVideoFrameCallback(onFrame);
            };
            v.requestVideoFrameCallback(onFrame);
        }
        let lastCount = null;
        let lastT = performance.now();
        fpsTimer = setInterval(() => {
            if (gen !== fpsGen) return;
            const count = useStats ? track.stats.totalFrames : presented;
            const now = performance.now();
            if (lastCount != null && now > lastT) {
                const fps = Math.round(((count - lastCount) * 1000) / (now - lastT));
                if (fps > 0) {
                    state.fps = fps;
                    const s = track ? track.getSettings() : {};
                    const mode = s.width && s.height ? ` (camera mode ${s.width}×${s.height}${s.frameRate ? ` at ${Math.round(s.frameRate)}` : ''})` : '';
                    const el = $('cam-fps');
                    const low = fps < MIN_FPS;
                    el.textContent = low
                        ? `Camera: ${fps} frames per second${mode}. Too low (needs ${MIN_FPS}+): add light in front of you or close other apps.`
                        : `Camera: ${fps} frames per second${mode}`;
                    el.classList.toggle('low', low);
                }
            }
            lastCount = count;
            lastT = now;
        }, 1000);
    }
    function stopFps() {
        fpsGen++;
        if (fpsTimer) clearInterval(fpsTimer);
        fpsTimer = null;
        $('cam-fps').textContent = '';
        $('cam-fps').classList.remove('low');
    }

    source.on('status', (name) => {
        if (!state.on) return;
        if (name === 'Running') app.setCam(true);
        // The 'error' event usually explains why; give it a moment to arrive.
        else if (name === 'Error') setTimeout(() => { if (state.on && !state.camStopped) cameraStopped(state.lastError); }, 300);
    });

    source.on('validation', (v) => {
        const chip = $('val-chip');
        chip.textContent = v.ok ? 'Clear view ✓' : (v.hint || v.name);
        chip.className = `val-chip ${v.ok ? 'ok' : v.tuning ? 'warn' : 'bad'}`;
        detector.setFaceVisible(!NO_FACE.test(v.name));
    });

    source.on('face', (face) => { if (state.on) detector.ingest(face, face.arrival); });

    source.on('lowlight', ({ before, after, unsupported }) => {
        if (!state.on) return;
        if (unsupported) {
            app.toast(`Your camera is giving only ${before} frames per second, and it doesn't let apps change its exposure. Turn on a bright light in front of your face, or SmartSpectra will stop.`, 12000);
        } else {
            const helped = after != null && after >= 24;
            app.toast(helped
                ? `Low light: the camera was slowing down (${before} frames per second), so Hear a Smile shortened its exposure. It's now at ${after}. The picture looks darker; more light in front of you still helps.`
                : `Low light: the camera is giving only ${after != null ? after : before} frames per second even with a shorter exposure. Turn on a bright lamp facing you, or SmartSpectra will stop.`, 12000);
        }
    });

    source.on('error', (e) => {
        console.error('[hear-a-smile] SDK error', e);
        if (!state.on) return;
        state.lastError = e;
        if (e.fatal) { app.toast(e.friendly, 9000); end({ quiet: true }); return; }
        cameraStopped(e);
    });

    detector.on('cue', ({ cue, strength }) => {
        if (!state.on) return;
        const group = CUES[cue].group;
        const mine = store.getSettings().shareGroups;
        let status;
        if (state.paused) status = 'paused';
        else if (!mine[group]) status = 'mine';
        else if (!state.partner) status = 'alone';
        else if (state.partnerWants && !state.partnerWants[group]) status = 'theirs';
        else status = relay.send({ type: 'cue', cue, s: strength, seq: ++state.seq }) ? 'sent' : 'alone';
        log(cue, status);
        if ($('monitor').checked && status !== 'paused' && status !== 'mine') sounds.play(cue, strength);
    });

    detector.on('meters', (m) => {
        const pct = (x) => `${Math.max(0, Math.min(100, x || 0))}%`;
        $('m-happy').style.width = pct(m.happy);
        $('m-surprise').style.width = pct(m.surprise);
        $('m-worried').style.width = pct(m.worried);
        $('m-frown').style.width = pct(m.frown);
        const centre = (el, v, range) => {
            const x = Math.max(-1, Math.min(1, (v || 0) / range));
            el.style.left = x < 0 ? `${50 + x * 50}%` : '50%';
            el.style.width = `${Math.abs(x) * 50}%`;
        };
        centre($('m-yaw'), m.yaw, 0.3);
        centre($('m-pitch'), m.pitch == null ? 0 : m.pitch - 0.45, 0.15);
    });

    relay.on('status', (s) => {
        if (app.role !== 'sharer' || !state.on) return;
        const was = state.partner;
        state.partner = s === 'paired';
        if (state.partner && !was) {
            $('partner-status').textContent = 'Your partner is connected. They hear your cues now.';
            sounds.play('connected');
            sendState();
        } else if (!state.partner && was) {
            $('partner-status').textContent = 'Your partner disconnected. Waiting for them to rejoin with the same code.';
            state.partnerWants = null;
            $('partner-hears').textContent = '';
        }
    });

    relay.on('message', (msg) => {
        if (app.role !== 'sharer' || msg.type !== 'prefs' || !msg.groups) return;
        state.partnerWants = msg.groups;
        const names = Object.keys(GROUPS).filter((id) => msg.groups[id]).map((id) => GROUPS[id].label.toLowerCase());
        $('partner-hears').textContent = names.length ? `Your partner has chosen to hear: ${names.join(', ')}.` : 'Your partner has turned all cues off.';
    });

    relay.on('error', (e) => { if (app.role === 'sharer') app.toast(e.message, 8000); });

    // ---- DOM ------------------------------------------------------------------------

    $('consent-check').addEventListener('change', (e) => { $('consent-yes').disabled = !e.target.checked; });
    $('consent-yes').addEventListener('click', () => {
        if (!store.getApiKey() && !app.simulator) { app.toast('Add your Presage API key first.'); $('key-input').focus(); return; }
        store.giveConsent();
        start();
    });
    $('consent-no').addEventListener('click', () => app.goWelcome({ speak: false }));
    $('get-runtime').addEventListener('click', () => window.open('https://aka.ms/vs/17/release/vc_redist.x64.exe', '_blank'));
    const saveKey = () => {
        const k = $('key-input').value.trim(); if (!k) return;
        store.setApiKey(k); $('key-input').value = ''; $('key-form').hidden = true; app.toast('Key saved on this computer.');
    };
    $('key-save').addEventListener('click', saveKey);
    $('key-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveKey(); } });
    $('btn-pause').addEventListener('click', togglePause);
    $('btn-restart-cam').addEventListener('click', restartCamera);
    $('btn-end-share').addEventListener('click', () => end());
    $('monitor').addEventListener('change', (e) => app.saveSetting({ monitor: e.target.checked }));
    $('copy-code').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(state.code); app.toast('Code copied.'); } catch { app.toast(`Your code is ${state.code}`); }
    });

    async function refreshCameraList() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const sel = $('set-camera');
            const current = store.getSettings().cameraId;
            sel.innerHTML = '<option value="">Automatic (recommended)</option>';
            devices.filter((d) => d.kind === 'videoinput').forEach((d, i) => {
                const o = document.createElement('option');
                o.value = d.deviceId; o.textContent = d.label || `Camera ${i + 1}`;
                if (d.deviceId === current) o.selected = true;
                sel.appendChild(o);
            });
        } catch { /* needs permission first */ }
    }

    function onKey(k) {
        if (app.screen === 'share' && k === 'p') { togglePause(); return true; }
        if (app.screen === 'share' && k === 'x') { end(); return true; }
        if (app.screen === 'consent' && k === 'Escape') { app.goWelcome({ speak: false }); return true; }
        return false;
    }

    return { begin, end, onKey, applySensitivity, refreshCameraList, detector, state };
}

module.exports = { createSharer };

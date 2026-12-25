// app.js — shell shared by both roles: screens, settings, voice, sounds,
// relay connection and the keyboard. Role logic lives in sharer.js (camera
// side) and listener.js (the person who hears the cues).

'use strict';

const { Voice } = require('./voice');
const { CueSounds } = require('./sounds');
const { RelayClient } = require('./relay');
const { store, DEFAULT_RELAY } = require('./store');
const { createSharer } = require('./sharer');
const { createListener } = require('./listener');

const $ = (id) => document.getElementById(id);
const SCREENS = ['welcome', 'consent', 'share', 'join', 'listen'];

function defaultClock() { return performance.timeOrigin + performance.now(); }

function createApp({ source, simulator = false, clock = defaultClock }) {
    const params = new URLSearchParams(location.search);
    const app = {
        $, store, clock, simulator, source,
        sdkStatus: params.get('sdk') || 'ok',          // ok | sim | missing-runtime | load-failed (set by main.js)
        sdkError: params.get('sdkError') || '',
        settings: store.getSettings(),
        role: null,
        screen: 'welcome',
    };

    app.voice = new Voice({ liveRegion: $('announcer'), caption: $('caption') });
    app.voice.setMode(app.settings.voice);
    app.sounds = new CueSounds();
    app.sounds.setVolume(app.settings.volume);
    app.relay = new RelayClient();

    if (simulator) $('sim-badge').hidden = false;

    // ---- shared helpers ---------------------------------------------------------

    app.show = (name) => {
        app.screen = name;
        $('caption').textContent = '';   // a caption never lingers over a new screen's controls
        for (const s of SCREENS) $(`screen-${s}`).hidden = s !== name;
    };

    let toastTimer = null;
    app.toast = (msg, ms = 5000) => {
        const t = $('toast');
        t.textContent = msg; t.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { t.hidden = true; }, ms);
    };

    // Spoken for listeners (and on the welcome screen); the sharer is sighted
    // and gets captions and toasts instead of a talking app.
    app.announce = (text, { interrupt = false, speak } = {}) => {
        const shouldSpeak = speak !== undefined ? speak : app.role !== 'sharer';
        if (shouldSpeak) app.voice.say(text, { interrupt });
        else { $('caption').textContent = text; setTimeout(() => { if ($('caption').textContent === text) $('caption').textContent = ''; }, 4000); }
    };

    app.saveSetting = (patch) => {
        app.settings = { ...store.getSettings(), ...patch };
        store.setSettings(app.settings);
    };

    app.setLink = (status) => {
        const chip = $('link-chip');
        const text = {
            closed: 'Not connected', connecting: 'Connecting…', reconnecting: 'Reconnecting…',
            waiting: 'Waiting for partner', paired: 'Partner connected', error: 'Connection problem',
        }[status] || status;
        chip.className = `chip ${status === 'paired' ? 'ok' : status === 'error' ? 'bad' : ''}`;
        $('link-text').textContent = text;
    };
    app.relay.on('status', (s) => app.setLink(s));

    // Built-in (localhost) relay only reaches windows on this same computer.
    app.relayIsLocal = () => /^wss?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(store.getSettings().relayUrl || '');
    app.showRelayHint = (id) => {
        const el = $(id);
        el.hidden = !app.relayIsLocal();
        el.textContent = 'Using the relay built into this computer, so both windows must be on this computer (Ctrl+Shift+L opens a test listener window). To connect with someone on another computer, both of you set the same internet relay address in Settings.';
    };

    app.setCam = (on, text) => {
        $('cam-chip').hidden = app.role !== 'sharer';
        $('cam-chip').className = `chip ${on ? 'on' : 'off'}`;
        $('cam-text').textContent = text || (on ? 'Camera on' : 'Camera off');
    };

    app.goWelcome = ({ speak = true } = {}) => {
        app.role = null;
        $('cam-chip').hidden = true;
        app.show('welcome');
        if (speak) {
            app.announce('Welcome to Hear a Smile. Press L if you want to hear your partner\'s expressions, or S if you are the one sharing them. Press H for help at any time.',
                { speak: app.settings.lastRole !== 'sharer' });
        }
    };

    const sharer = createSharer(app);
    const listener = createListener(app);

    function chooseRole(role) {
        app.sounds.start();
        app.saveSetting({ lastRole: role });
        app.role = role;
        if (role === 'sharer') sharer.begin(); else listener.begin();
    }

    // ---- settings dialog ------------------------------------------------------------

    function openSettings() {
        const s = store.getSettings();
        $('set-relay').value = s.relayUrl;
        $('set-voice').value = s.voice;
        $('set-style').value = s.cueStyle;
        $('set-volume').value = String(Math.round(s.volume * 100));
        $('set-key').value = '';
        $('set-key').placeholder = store.getApiKey() ? 'Key saved (hidden)' : 'No key saved';
        $('set-sensitivity').value = s.sensitivity;
        $('set-telemetry').checked = s.telemetry;
        $('set-camera').value = s.cameraId;
        $('set-camera-quality').value = s.cameraQuality || 'smooth';
        sharer.refreshCameraList();
        $('settings').showModal();
    }

    $('btn-settings').addEventListener('click', openSettings);
    $('set-relay').addEventListener('change', (e) => app.saveSetting({ relayUrl: e.target.value.trim() || DEFAULT_RELAY }));
    $('set-voice').addEventListener('change', (e) => { app.saveSetting({ voice: e.target.value }); app.voice.setMode(e.target.value); });
    $('set-style').addEventListener('change', (e) => { app.saveSetting({ cueStyle: e.target.value }); listener.refreshStyle(); });
    $('set-volume').addEventListener('input', (e) => { const v = Number(e.target.value) / 100; app.saveSetting({ volume: v }); app.sounds.setVolume(v); });
    $('set-sensitivity').addEventListener('change', (e) => { app.saveSetting({ sensitivity: e.target.value }); sharer.applySensitivity(); });
    $('set-telemetry').addEventListener('change', (e) => app.saveSetting({ telemetry: e.target.checked }));
    $('set-camera').addEventListener('change', (e) => app.saveSetting({ cameraId: e.target.value }));
    $('set-camera-quality').addEventListener('change', (e) => app.saveSetting({ cameraQuality: e.target.value }));
    $('set-key-save').addEventListener('click', () => {
        const k = $('set-key').value.trim(); if (!k) return;
        store.setApiKey(k); $('set-key').value = ''; $('set-key').placeholder = 'Key saved (hidden)'; app.toast('Key saved on this computer.');
    });
    $('set-key-clear').addEventListener('click', () => { store.clearApiKey(); $('set-key').placeholder = 'No key saved'; app.toast('Key removed.'); });
    $('set-wipe').addEventListener('click', async () => {
        $('settings').close();
        await sharer.end({ quiet: true });
        listener.leave({ quiet: true });
        store.wipe();
        app.settings = store.getSettings();
        app.voice.setMode(app.settings.voice);
        app.sounds.setVolume(app.settings.volume);
        app.goWelcome({ speak: false });
        app.toast('Done. Consent withdrawn and all local Hear a Smile data deleted.');
        app.announce('Consent withdrawn and all local data deleted.', { speak: true });
    });

    // ---- keyboard ---------------------------------------------------------------------

    const HELP_COMMON = 'R repeats what I just said. M mutes sounds. Plus and minus change the volume. V switches voice output between the app voice, your screen reader and off.';
    app.help = () => {
        const text = app.role === 'listener'
            ? `Keys. T: learn the sounds. 1 to 9: hear one sound. W: switch between sounds, words, or both. K: hear the recent cues. X: leave. ${HELP_COMMON}`
            : app.role === 'sharer'
                ? `Keys. P: pause or resume sharing. X: end and turn the camera off. ${HELP_COMMON}`
                : `Keys. L: I'm listening. S: I'm sharing. ${HELP_COMMON}`;
        app.voice.say(text, { interrupt: true });
    };

    window.addEventListener('keydown', (e) => {
        const tag = (e.target && e.target.tagName) || '';
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
        if ($('settings').open || e.ctrlKey || e.metaKey || e.altKey) return;
        const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        let handled = true;
        if (k === 'r') app.voice.repeat();
        else if (k === 'h') app.help();
        else if (k === 'm') { const muted = app.sounds.toggleMute(); app.announce(muted ? 'Sounds muted.' : 'Sounds on.'); }
        else if (k === '+' || k === '=') { const v = Math.min(1, app.settings.volume + 0.1); app.saveSetting({ volume: v }); app.sounds.setVolume(v); app.sounds.play('smile'); app.announce(`Volume ${Math.round(v * 100)} percent.`); }
        else if (k === '-' || k === '_') { const v = Math.max(0.1, app.settings.volume - 0.1); app.saveSetting({ volume: v }); app.sounds.setVolume(v); app.sounds.play('smile'); app.announce(`Volume ${Math.round(v * 100)} percent.`); }
        else if (k === 'v') {
            const order = ['app', 'screenreader', 'off'];
            const next = order[(order.indexOf(app.settings.voice) + 1) % order.length];
            app.saveSetting({ voice: next }); app.voice.setMode(next);
            app.voice.say({ app: 'App voice on.', screenreader: 'Using your screen reader.', off: 'Voice off.' }[next]);
        } else if (app.screen === 'welcome' && k === 'l') chooseRole('listener');
        else if (app.screen === 'welcome' && k === 's') chooseRole('sharer');
        else if (app.role === 'sharer') handled = sharer.onKey(k);
        else if (app.role === 'listener') handled = listener.onKey(k);
        else handled = false;
        if (handled) e.preventDefault();
    });

    $('role-listen').addEventListener('click', () => chooseRole('listener'));
    $('role-share').addEventListener('click', () => chooseRole('sharer'));

    window.addEventListener('beforeunload', () => { try { source.stop(); } catch { /* closing */ } app.relay.close(); });

    // Electron allows sound and speech before the first click (see main.js),
    // so a blind user hears where they are as soon as the app opens.
    app.sounds.start();
    app.sharer = sharer;
    app.listener = listener;
    // The test listener window (Ctrl+Shift+L) opens straight on the code screen.
    if (params.get('role') === 'listener') { document.title = 'Hear a Smile (test listener)'; chooseRole('listener'); }
    else app.goWelcome();
    return app;
}

module.exports = { createApp };

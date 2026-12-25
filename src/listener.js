// listener.js — the person who hears the cues. No camera, no API key, no
// SmartSpectra on this side: just a code, sounds, and a voice. Everything
// works by keyboard and with a screen reader.

'use strict';

const { CUES, GROUPS } = require('./cues');
const { normaliseCode, validCode } = require('./relay');

const PREVIEW_ORDER = ['smile', 'laugh', 'surprise', 'nod', 'shake', 'away', 'back', 'worried', 'frown'];
const STYLE_NAMES = { sounds: 'Sounds', both: 'Sounds and words', words: 'Words' };

function createListener(app) {
    const { $, store, relay, sounds, voice, clock } = app;
    const state = { on: false, partner: false, camera: null, paused: false, recent: [], shares: null, touring: false };

    function begin() {
        state.on = false;
        renderSoundList();
        app.show('join');
        app.showRelayHint('relay-hint-join');
        $('code-input').value = '';
        setTimeout(() => $('code-input').focus(), 50);
        app.announce('Type the six character code your partner reads to you, then press Enter. By connecting, you confirm you are 18 or older and this is a personal call, not work, an interview or a class. To learn the sounds first, press Tab to reach Learn the sounds.', { interrupt: true });
    }

    function renderSoundList() {
        const box = $('sound-list');
        box.innerHTML = '';
        PREVIEW_ORDER.forEach((cue, i) => {
            const b = document.createElement('button');
            b.className = 'ghost small';
            b.innerHTML = `${CUES[cue].label} <kbd>${i + 1}</kbd>`;
            b.addEventListener('click', () => preview(cue));
            box.appendChild(b);
        });
    }

    function renderHearGroups() {
        const box = $('hear-groups');
        box.innerHTML = '';
        const groups = store.getSettings().hearGroups;
        for (const [id, g] of Object.entries(GROUPS)) {
            const label = document.createElement('label');
            label.className = 'check';
            const input = document.createElement('input');
            input.type = 'checkbox'; input.checked = !!groups[id];
            input.addEventListener('change', () => {
                const s = store.getSettings();
                app.saveSetting({ hearGroups: { ...s.hearGroups, [id]: input.checked } });
                sendPrefs();
            });
            label.append(input, document.createTextNode(` ${g.label}${g.on ? '' : ' (off unless you both choose it)'}`));
            box.appendChild(label);
        }
    }

    function sendPrefs() { relay.send({ type: 'prefs', groups: store.getSettings().hearGroups }); }

    function join() {
        const code = normaliseCode($('code-input').value);
        if (!validCode(code)) {
            app.announce('That code doesn\'t look right. Codes have six letters and numbers, and never use I, O, zero or one. Please check with your partner.', { interrupt: true });
            $('code-input').focus();
            return;
        }
        state.on = true;
        state.partner = false;
        state.camera = null;
        state.recent = [];
        $('recent-log').innerHTML = '';
        $('last-cue').textContent = '';
        renderHearGroups();
        refreshStyle();
        app.show('listen');
        setStatus('Connecting…');
        relay.connect(store.getSettings().relayUrl, code, 'listener');
    }

    function leave({ quiet = false } = {}) {
        if (!state.on) return;
        state.on = false;
        relay.close();
        if (!quiet) { sounds.play('disconnected'); app.announce('You left. Press L to join again.', { interrupt: true }); }
        app.goWelcome({ speak: false });
    }

    function setStatus(text, speak = true) {
        $('listen-status').textContent = text;
        if (speak) app.announce(text, { interrupt: true });
    }

    function refreshStyle() { $('style-name').textContent = STYLE_NAMES[store.getSettings().cueStyle] || 'Sounds'; }

    function cycleStyle() {
        const order = ['sounds', 'both', 'words'];
        const next = order[(order.indexOf(store.getSettings().cueStyle) + 1) % order.length];
        app.saveSetting({ cueStyle: next });
        refreshStyle();
        voice.say(`Cue style: ${STYLE_NAMES[next]}.`, { interrupt: true });
    }

    function preview(cue) {
        sounds.start();
        sounds.play(cue);
        voice.say(CUES[cue].label, { interrupt: true });
    }

    async function tour() {
        if (state.touring) return;
        state.touring = true;
        sounds.start();
        voice.say('Here are the sounds. Each name is followed by its sound.', { interrupt: true });
        await wait(3200);
        for (const cue of PREVIEW_ORDER) {
            if (!state.touring) break;
            voice.say(CUES[cue].label);
            await wait(1100);
            sounds.play(cue);
            await wait(1700);
        }
        if (state.touring) voice.say('That\'s all of them. Worried looks and frowns only play if you and your partner both turn them on.');
        state.touring = false;
    }

    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    function speakRecent() {
        const now = clock();
        const items = state.recent.slice(0, 5).map((r) => `${CUES[r.cue].label}, ${Math.max(1, Math.round((now - r.at) / 1000))} seconds ago`);
        voice.say(items.length ? `Recent: ${items.join('. ')}.` : 'No cues yet.', { interrupt: true });
    }

    function onCue(msg) {
        const meta = CUES[msg.cue];
        if (!meta) return;
        if (!store.getSettings().hearGroups[meta.group]) return;
        state.recent.unshift({ cue: msg.cue, at: clock() });
        state.recent = state.recent.slice(0, 20);
        const style = store.getSettings().cueStyle;
        if (style !== 'words') sounds.play(msg.cue, msg.s);
        if (style !== 'sounds') voice.say(meta.label);
        $('last-cue').textContent = meta.label;
        $('last-cue').classList.remove('pop'); void $('last-cue').offsetWidth; $('last-cue').classList.add('pop');
        const li = document.createElement('li');
        li.innerHTML = '<span class="cue-name"></span><span class="cue-meta"></span>';
        li.querySelector('.cue-name').textContent = meta.label;
        li.querySelector('.cue-meta').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        $('recent-log').prepend(li);
        while ($('recent-log').children.length > 8) $('recent-log').lastChild.remove();
    }

    function onState(msg) {
        if (msg.camera === 'off') { state.camera = false; return; }
        if (msg.camera === 'on' && state.camera !== true) {
            state.camera = true;
            setStatus('Your partner is sharing. You\'ll hear their expressions now.');
        }
        if (typeof msg.paused === 'boolean' && msg.paused !== state.paused) {
            state.paused = msg.paused;
            sounds.play(msg.paused ? 'paused' : 'resumed');
            setStatus(msg.paused
                ? (msg.reason === 'camera' ? 'Your partner\'s camera stopped. Stay here: cues come back when they restart it.' : 'Your partner paused sharing.')
                : 'Your partner resumed sharing.');
        }
        if (Array.isArray(msg.shares)) state.shares = msg.shares;
    }

    relay.on('status', (s) => {
        if (app.role !== 'listener' || !state.on) return;
        if (s === 'waiting') {
            if (state.partner) {
                state.partner = false;
                sounds.play('disconnected');
                setStatus(state.camera === false
                    ? 'Your partner ended sharing. Press X to leave, or stay to rejoin if they start again with the same code.'
                    : 'Your partner disconnected. Waiting for them to come back.');
            }
            else setStatus('Connected. Waiting for your partner to start sharing.');
        } else if (s === 'paired' && !state.partner) {
            state.partner = true;
            sounds.play('connected');
            setStatus('Your partner is here.');
            sendPrefs();
        } else if (s === 'reconnecting') setStatus('The connection dropped. Reconnecting…');
    });

    relay.on('message', (msg) => {
        if (app.role !== 'listener' || !state.on) return;
        if (msg.type === 'cue') onCue(msg);
        else if (msg.type === 'state') onState(msg);
    });

    relay.on('error', (e) => {
        if (app.role !== 'listener') return;
        setStatus(e.message);
        state.on = false;
    });

    // ---- DOM ------------------------------------------------------------------------

    $('code-join').addEventListener('click', join);
    $('code-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); join(); }
        if (e.key === 'Escape') { e.preventDefault(); app.goWelcome(); }
    });
    $('btn-tour').addEventListener('click', tour);
    $('btn-tour2').addEventListener('click', tour);
    $('join-back').addEventListener('click', () => app.goWelcome());
    $('btn-style').addEventListener('click', cycleStyle);
    $('btn-leave').addEventListener('click', () => leave());

    function onKey(k) {
        if (k === 't') { tour(); return true; }
        if (/^[1-9]$/.test(k)) { preview(PREVIEW_ORDER[Number(k) - 1]); return true; }
        if (app.screen === 'listen' && k === 'w') { cycleStyle(); return true; }
        if (app.screen === 'listen' && k === 'k') { speakRecent(); return true; }
        if (app.screen === 'listen' && k === 'x') { leave(); return true; }
        if (k === 'Escape') { state.touring = false; voice.cancel(); if (app.screen === 'join') app.goWelcome(); return true; }
        return false;
    }

    return { begin, leave, onKey, refreshStyle, state };
}

module.exports = { createListener };

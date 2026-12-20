// voice.js
// Spoken guidance for eyes-closed play. Three output modes:
//   'app'          the app speaks (Web Speech API; on Windows, the system voices)
//   'screenreader' text goes to an ARIA live region for NVDA / JAWS / Narrator
//   'off'          captions only
// Every announcement is also shown as a caption, which helps a sighted helper
// and makes the demo video readable with the sound off.

'use strict';

class Voice {
    constructor({ liveRegion, caption, onSpeaking } = {}) {
        this.mode = 'app';
        this.live = liveRegion;
        this.caption = caption;
        this.onSpeaking = onSpeaking || (() => {});
        this.last = '';
        this.voice = null;
        this.speaking = 0;
        this.synth = typeof window !== 'undefined' && window.speechSynthesis ? window.speechSynthesis : null;
        if (this.synth) {
            const pick = () => { this.voice = this.pickVoice(); };
            pick();
            try { this.synth.addEventListener('voiceschanged', pick); } catch { /* older engines */ }
        }
    }

    pickVoice() {
        const voices = (this.synth && this.synth.getVoices()) || [];
        const en = voices.filter((v) => /^en(-|_|$)/i.test(v.lang));
        const prefer = [/natural/i, /aria|jenny|guy|libby|sonia|ryan/i, /google uk english female|google us english/i, /zira|david|hazel/i];
        for (const re of prefer) {
            const v = en.find((x) => re.test(x.name));
            if (v) return v;
        }
        return en[0] || voices[0] || null;
    }

    setMode(mode) {
        this.mode = mode;
        if (mode !== 'app' && this.synth) this.synth.cancel();
    }

    // interrupt: drop anything queued (use for urgent things like pauses).
    say(text, { interrupt = false } = {}) {
        if (!text) return;
        this.last = text;
        if (this.caption) {
            // Captions fade out once read, so a stale line never contradicts the live cue.
            this.caption.textContent = text;
            clearTimeout(this.captionTimer);
            this.captionTimer = setTimeout(() => { if (this.caption.textContent === text) this.caption.textContent = ''; }, Math.max(3500, text.length * 70));
        }
        if (this.mode === 'screenreader' && this.live) {
            this.live.textContent = '';
            setTimeout(() => { this.live.textContent = text; }, 30);
            return;
        }
        if (this.mode !== 'app' || !this.synth) return;
        try {
            if (interrupt) this.synth.cancel();
            const u = new SpeechSynthesisUtterance(text);
            if (this.voice) u.voice = this.voice;
            u.rate = 1.02;
            u.onstart = () => { this.speaking++; this.onSpeaking(true); };
            const done = () => { this.speaking = Math.max(0, this.speaking - 1); if (!this.speaking) this.onSpeaking(false); };
            u.onend = done; u.onerror = done;
            this.synth.speak(u);
        } catch (e) {
            console.warn('[hear-a-smile] speech unavailable', e);
        }
    }

    repeat() { if (this.last) this.say(this.last, { interrupt: true }); }

    cancel() { if (this.synth) this.synth.cancel(); }
}

module.exports = { Voice };

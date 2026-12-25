// store.js — localStorage wrapper. Only settings, the API key and consent are
// kept. Video, images, audio and cues are never written anywhere.
'use strict';

const { GROUPS } = require('./cues');

const KEYS = { apiKey: 'has.apiKey', consent: 'has.consent.v1', settings: 'has.settings.v1' };

const defaultGroups = () => Object.fromEntries(Object.entries(GROUPS).map(([k, g]) => [k, g.on]));

// The public relay (server/relay.js on Railway). It only forwards cue names
// between the two people in a room and stores nothing. Settings can point at
// ws://localhost:8787 (built into the app) or your own relay instead.
const DEFAULT_RELAY = 'wss://hear-a-smile-production.up.railway.app';

const DEFAULT_SETTINGS = {
    relayUrl: DEFAULT_RELAY,
    voice: 'app',
    volume: 0.7,
    cueStyle: 'sounds',       // 'sounds' | 'both' | 'words'
    shareGroups: defaultGroups(),
    hearGroups: defaultGroups(),
    sensitivity: 'normal',
    monitor: false,
    telemetry: false,
    cameraId: '',
    cameraQuality: 'smooth',  // 'smooth' (640x480, keeps frame rate up) | 'sharp' (1280x720)
    lastRole: '',
};

function read(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
}
function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
function remove(key) { try { localStorage.removeItem(key); } catch { /* unavailable */ } }

const store = {
    getApiKey: () => read(KEYS.apiKey, ''),
    setApiKey: (k) => write(KEYS.apiKey, k),
    clearApiKey: () => remove(KEYS.apiKey),
    hasConsent: () => !!read(KEYS.consent, null),
    giveConsent: () => write(KEYS.consent, { at: new Date().toISOString(), version: 1 }),
    getSettings() {
        const s = { ...DEFAULT_SETTINGS, ...read(KEYS.settings, {}) };
        s.shareGroups = { ...defaultGroups(), ...(s.shareGroups || {}) };
        s.hearGroups = { ...defaultGroups(), ...(s.hearGroups || {}) };
        return s;
    },
    setSettings: (s) => write(KEYS.settings, s),
    wipe() { Object.values(KEYS).forEach(remove); },
};

module.exports = { store, DEFAULT_SETTINGS, DEFAULT_RELAY };

// dev/sim-entry.js — DEVELOPMENT ONLY entry (bundled to dist/sim.bundle.js).
'use strict';

const { createApp } = require('../src/app');
const { SimFaceSource } = require('./sim-face-source');

const params = new URLSearchParams(location.search);
const clock = () => performance.timeOrigin + performance.now();
const source = new SimFaceSource({ clock, params });
window.__has = createApp({ source, simulator: true, clock });

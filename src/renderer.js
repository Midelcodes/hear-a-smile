// renderer.js — live entry point (bundled to dist/renderer.bundle.js).
'use strict';

const { createApp } = require('./app');
const { PresageFaceSource } = require('./sources/presage-face');

createApp({ source: new PresageFaceSource() });

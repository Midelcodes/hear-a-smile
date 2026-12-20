// dev/build-sim.js — builds the simulator page (dev/sim.html) and bundle.
'use strict';

const fs = require('fs');
const path = require('path');
const { buildSync } = require('esbuild');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
    .replace('./styles.css', '../styles.css')
    .replace('./dist/renderer.bundle.js', '../dist/sim.bundle.js');
fs.writeFileSync(path.join(__dirname, 'sim.html'), html);

buildSync({
    entryPoints: [path.join(__dirname, 'sim-entry.js')],
    bundle: true,
    outfile: path.join(root, 'dist', 'sim.bundle.js'),
    platform: 'browser',
    format: 'iife',
    logLevel: 'warning',
});
console.log('Built dev/sim.html and dist/sim.bundle.js');

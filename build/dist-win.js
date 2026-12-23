// build/dist-win.js — `npm run dist:win`: builds the Windows installer
// (Hear-a-Smile-Setup-x.y.z.exe) and portable exe into release/.
// Works on Windows directly, and on Linux/macOS without Wine (see wine-shim).
'use strict';
const path = require('path');
const { spawnSync } = require('child_process');

const env = { ...process.env };
if (process.platform !== 'win32') {
    env.PATH = `${path.join(__dirname, 'wine-shim')}${path.delimiter}${env.PATH}`;
    env.USE_SYSTEM_WINE = 'true';
}
const args = ['electron-builder', '--win', 'nsis', 'portable', '--x64', ...process.argv.slice(2)];
const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', args, { stdio: 'inherit', env, shell: process.platform === 'win32' });
process.exit(r.status == null ? 1 : r.status);

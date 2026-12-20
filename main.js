// main.js — Electron main process for Hear a Smile.
//
// SmartSpectra wiring follows Presage's electron-quickstart sample
// (github.com/Presage-Security/SmartSpectra, nodejs/samples/electron-quickstart):
// the SDK runs in this process behind bindSmartSpectraIpc(), and the renderer
// talks to it through the SDK's preload bridge.

'use strict';

const path = require('path');
const { app, BrowserWindow, session } = require('electron');

// Packaged builds ship the native runtime as an extra resource (it can't load
// from inside app.asar). Point the SDK at it before requiring the binding.
if (app.isPackaged) {
    const LIB = { darwin: 'libsmartspectra_capi.dylib', win32: 'smartspectra_capi.dll', linux: 'libsmartspectra_capi.so' }[process.platform];
    if (LIB) process.env.SMARTSPECTRA_CAPI_PATH = path.join(process.resourcesPath, 'smartspectra', LIB);
}

const SIM = process.env.HAS_SIM === '1';

// Run a second copy on one computer (e.g. sharer + listener for testing) with
// its own settings: HAS_PROFILE=listener npm start
if (process.env.HAS_PROFILE) {
    app.setPath('userData', path.join(app.getPath('appData'), `hear-a-smile-${process.env.HAS_PROFILE.replace(/[^a-z0-9-]/gi, '')}`));
}
const { bindSmartSpectraIpc } = SIM ? { bindSmartSpectraIpc: () => {} } : require('@smartspectra/node-sdk/main');

function createWindow() {
    const win = new BrowserWindow({
        width: 1280,
        height: 800,
        minWidth: 960,
        minHeight: 640,
        backgroundColor: '#14121f',
        title: 'Hear a Smile',
        autoHideMenuBar: true,
        webPreferences: {
            preload: SIM ? undefined : require.resolve('@smartspectra/node-sdk/preload'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            // Let the app speak and play sound before the first click, so a
            // blind listener hears the welcome as soon as it opens.
            autoplayPolicy: 'no-user-gesture-required',
        },
    });

    if (!SIM) bindSmartSpectraIpc(win);

    // Only ever show our own bundled page: no popups, no navigation away,
    // so nothing remote can inherit the camera permission.
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());

    win.loadFile(path.join(__dirname, SIM ? 'dev/sim.html' : 'index.html'));
    if (process.env.HAS_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' });
}

app.whenReady().then(() => {
    // Grant the camera (video only, never the microphone) and only to our own
    // local page. Everything else is denied.
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
        const mediaTypes = (details && details.mediaTypes) || [];
        const cameraOnly = mediaTypes.length === 1 && mediaTypes[0] === 'video';
        callback(permission === 'media' && cameraOnly && url.startsWith('file://'));
    });
    session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => {
        return permission === 'media' && String(origin || '').startsWith('file://');
    });

    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

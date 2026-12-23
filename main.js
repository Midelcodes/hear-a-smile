// main.js — Electron main process for Hear a Smile.
//
// SmartSpectra wiring follows Presage's electron-quickstart sample
// (github.com/Presage-Security/SmartSpectra, nodejs/samples/electron-quickstart):
// the SDK runs in this process behind bindSmartSpectraIpc(), and the renderer
// talks to it through the SDK's preload bridge.
//
// Built to install and run on any Windows PC:
//  - The SDK's native libraries need Microsoft's Visual C++ runtime. If it's
//    missing, the app still opens (listening needs no SDK) and the sharer is
//    shown a clear "get it from Microsoft" message instead of a crash.
//  - A relay is built in (localhost only), so two windows on one computer
//    work with no setup. Ctrl+Shift+L opens a test listener window.

'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Menu, session, shell } = require('electron');

const SIM = process.env.HAS_SIM === '1';
const VC_REDIST_URL = 'https://aka.ms/vs/17/release/vc_redist.x64.exe';
const EXTERNAL_OK = [
    /^https:\/\/aka\.ms\/vs\/17\/release\/vc_redist\.x64\.exe$/,
    /^https:\/\/github\.com\/Midelcodes\/hear-a-smile(\/.*)?$/,
    /^https:\/\/presagetech\.com\/legal\/(privacy-policy|terms-of-service)(#.*)?$/,
    /^https:\/\/physiology\.presagetech\.com\/?.*$/,
];

// Packaged builds ship the native runtime as an extra resource (it can't load
// from inside app.asar). Point the SDK at it before requiring the binding.
if (app.isPackaged) {
    const LIB = { darwin: 'libsmartspectra_capi.dylib', win32: 'smartspectra_capi.dll', linux: 'libsmartspectra_capi.so' }[process.platform];
    if (LIB) process.env.SMARTSPECTRA_CAPI_PATH = path.join(process.resourcesPath, 'smartspectra', LIB);
}

// Run a second copy on one computer with its own settings:
// HAS_PROFILE=listener npm start
if (process.env.HAS_PROFILE) {
    app.setPath('userData', path.join(app.getPath('appData'), `hear-a-smile-${process.env.HAS_PROFILE.replace(/[^a-z0-9-]/gi, '')}`));
}

// ---- SmartSpectra: load it safely ------------------------------------------------

// The Windows libraries import these Visual C++ 2015-2022 runtime DLLs
// (checked with a PE import scan of the SDK's DLLs). Loading the SDK without
// them would crash the whole app at startup.
const VC_RUNTIME_DLLS = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'vcruntime140_threads.dll', 'msvcp140_atomic_wait.dll', 'concrt140.dll'];

function missingVcRuntime() {
    if (process.platform !== 'win32') return [];
    const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
    const appDir = path.dirname(process.execPath);
    return VC_RUNTIME_DLLS.filter((dll) => !fs.existsSync(path.join(sys, dll)) && !fs.existsSync(path.join(appDir, dll)));
}

let sdkStatus = 'ok';
let sdkError = '';
let bindSmartSpectraIpc = () => {};
if (SIM) {
    sdkStatus = 'sim';
} else {
    const missing = missingVcRuntime();
    if (missing.length) {
        sdkStatus = 'missing-runtime';
        sdkError = missing.join(', ');
        console.warn(`[hear-a-smile] Visual C++ runtime missing (${sdkError}); sharing disabled, listening still works.`);
    } else {
        try {
            ({ bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main'));
        } catch (err) {
            sdkStatus = 'load-failed';
            sdkError = String((err && err.message) || err).slice(0, 300);
            console.error('[hear-a-smile] SmartSpectra failed to load:', sdkError);
        }
    }
}

// ---- built-in relay ------------------------------------------------------------------

async function startBuiltInRelay() {
    try {
        const { startRelay } = require('./server/relay.js');
        await startRelay({ port: 8787, host: '127.0.0.1' });
    } catch (err) {
        // Another copy of the app (or `npm run relay`) already has the port: fine.
        if (err && err.code !== 'EADDRINUSE') console.warn('[hear-a-smile] built-in relay not started:', err.message);
    }
}

// ---- windows -------------------------------------------------------------------------

function createWindow({ role = '', partition } = {}) {
    const win = new BrowserWindow({
        width: role === 'listener' ? 900 : 1280,
        height: 800,
        minWidth: 720,
        minHeight: 600,
        backgroundColor: '#14121f',
        title: role === 'listener' ? 'Hear a Smile — test listener' : 'Hear a Smile',
        icon: path.join(__dirname, 'assets', 'icon.png'),
        autoHideMenuBar: true,
        webPreferences: {
            preload: SIM ? undefined : require.resolve('@smartspectra/node-sdk/preload'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            partition,
            // Let the app speak and play sound before the first click, so a
            // blind listener hears the welcome as soon as it opens.
            autoplayPolicy: 'no-user-gesture-required',
        },
    });

    if (sdkStatus === 'ok') bindSmartSpectraIpc(win);

    // Only ever show our own bundled page. A few known links (Microsoft's
    // runtime download, the project page, Presage's policies) open in the
    // user's browser; nothing else opens, and nothing navigates away.
    win.webContents.setWindowOpenHandler(({ url }) => {
        if (EXTERNAL_OK.some((re) => re.test(url))) shell.openExternal(url);
        return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (event) => event.preventDefault());

    const query = { sdk: sdkStatus };
    if (sdkError) query.sdkError = sdkError;
    if (role) query.role = role;
    win.loadFile(path.join(__dirname, SIM ? 'dev/sim.html' : 'index.html'), { query });
    if (process.env.HAS_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' });
    return win;
}

function applyPermissions(ses) {
    // Grant the camera (video only, never the microphone) and only to our own
    // local page. Everything else is denied.
    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
        const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
        const mediaTypes = (details && details.mediaTypes) || [];
        const cameraOnly = mediaTypes.length === 1 && mediaTypes[0] === 'video';
        callback(permission === 'media' && cameraOnly && url.startsWith('file://'));
    });
    ses.setPermissionCheckHandler((wc, permission, origin) => permission === 'media' && String(origin || '').startsWith('file://'));
}

// A second window with its own storage, playing the listener, so one person
// can try both roles on one computer.
function openTestListener() {
    const partition = 'persist:test-listener';
    applyPermissions(session.fromPartition(partition));
    return createWindow({ role: 'listener', partition });
}

function buildMenu() {
    const template = [
        {
            label: 'Hear a Smile',
            submenu: [
                { label: 'Open a test listener window', accelerator: 'CmdOrCtrl+Shift+L', click: () => openTestListener() },
                { type: 'separator' },
                { label: 'Project page and help', click: () => shell.openExternal('https://github.com/Midelcodes/hear-a-smile') },
                { type: 'separator' },
                { role: 'quit' },
            ],
        },
        { label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(async () => {
    applyPermissions(session.defaultSession);
    buildMenu();
    await startBuiltInRelay();
    createWindow();
    if (process.env.HAS_TEST_LISTENER === '1') openTestListener();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

module.exports = { VC_REDIST_URL };

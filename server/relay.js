// relay.js — Hear a Smile pairing relay.
//
// Pairs one sharer and one listener under a short room code and forwards
// small JSON messages between them. It never sees video, images or audio:
// sharers only ever send cue names ("smile", "nod") and on/off states.
// Nothing is stored or logged beyond connection counts.
//
//   node relay.js            (PORT defaults to 8787; Railway sets PORT)
//   ws://host:PORT/ws        WebSocket endpoint
//   http://host:PORT/health  health check

'use strict';

const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 8787);
const ROOM_RE = /^[A-HJ-NP-Z2-9]{6}$/;   // no I, O, 0, 1: easy to read aloud
const MAX_MSG_BYTES = 1024;
const MAX_MSGS_PER_SEC = 30;
const ROOM_TTL_MS = 4 * 60 * 60 * 1000;
const ALLOWED_TYPES = new Set(['cue', 'state', 'prefs', 'hello']);

const rooms = new Map();   // code -> { sharer, listener, createdAt }

function send(ws, obj) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function peerOf(room, role) {
    return role === 'sharer' ? room.listener : room.sharer;
}

const server = http.createServer((req, res) => {
    if (req.url === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
        return;
    }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('Hear a Smile relay. Connect a WebSocket to /ws.\n');
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MSG_BYTES });
wss.on('error', () => { /* surfaced through the http server */ });

wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    let joined = null;            // { code, role }
    let windowStart = Date.now();
    let count = 0;

    const joinTimer = setTimeout(() => { if (!joined) ws.close(4000, 'join timeout'); }, 10000);

    ws.on('message', (data) => {
        // Simple per-socket rate limit: drop anything over the budget.
        const now = Date.now();
        if (now - windowStart > 1000) { windowStart = now; count = 0; }
        if (++count > MAX_MSGS_PER_SEC) return;

        let msg;
        try { msg = JSON.parse(data.toString()); } catch { return; }
        if (!msg || typeof msg !== 'object') return;

        if (!joined) {
            if (msg.type !== 'join') return;
            const code = String(msg.room || '').toUpperCase();
            const role = msg.role === 'sharer' ? 'sharer' : msg.role === 'listener' ? 'listener' : null;
            if (!ROOM_RE.test(code) || !role) { send(ws, { type: 'error', code: 'bad-join' }); ws.close(4001, 'bad join'); return; }
            let room = rooms.get(code);
            if (!room) { room = { sharer: null, listener: null, createdAt: now }; rooms.set(code, room); }
            if (room[role] && room[role].readyState === 1) { send(ws, { type: 'error', code: 'role-taken' }); ws.close(4002, 'role taken'); return; }
            room[role] = ws;
            joined = { code, role };
            clearTimeout(joinTimer);
            const peer = peerOf(room, role);
            send(ws, { type: 'joined', role, peer: !!(peer && peer.readyState === 1) });
            send(peer, { type: 'peer', present: true });
            return;
        }

        if (!ALLOWED_TYPES.has(msg.type)) return;
        // Cues and states only flow sharer -> listener; prefs only listener -> sharer.
        if ((msg.type === 'cue' || msg.type === 'state') && joined.role !== 'sharer') return;
        if (msg.type === 'prefs' && joined.role !== 'listener') return;
        const room = rooms.get(joined.code);
        if (!room) return;
        send(peerOf(room, joined.role), msg);
    });

    ws.on('close', () => {
        clearTimeout(joinTimer);
        if (!joined) return;
        const room = rooms.get(joined.code);
        if (!room) return;
        if (room[joined.role] === ws) room[joined.role] = null;
        send(peerOf(room, joined.role), { type: 'peer', present: false });
        if (!room.sharer && !room.listener) rooms.delete(joined.code);
    });

    ws.on('error', () => { /* closed below by ws */ });
});

// Keepalive (proxies drop idle sockets) and room expiry.
setInterval(() => {
    for (const ws of wss.clients) {
        if (!ws.isAlive) { ws.terminate(); continue; }
        ws.isAlive = false;
        try { ws.ping(); } catch { /* closing */ }
    }
    const now = Date.now();
    for (const [code, room] of rooms) {
        if (now - room.createdAt > ROOM_TTL_MS) {
            for (const ws of [room.sharer, room.listener]) if (ws) ws.close(4003, 'room expired');
            rooms.delete(code);
        }
    }
}, 25000).unref();

// Run directly (`node relay.js`, Railway) or embedded in the desktop app.
function startRelay({ port = PORT, host } = {}) {
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
            server.off('error', reject);
            console.log(`Hear a Smile relay listening on ${host || '*'}:${port} (ws path /ws)`);
            resolve(server);
        });
    });
}

if (require.main === module) startRelay().catch((e) => { console.error(e.message); process.exit(1); });

module.exports = { startRelay, server, wss, rooms };

// relay.js (client) — connects a sharer or listener to the pairing relay.
// Events: 'status' (connecting | waiting | paired | reconnecting | closed | error),
//         'message' (parsed JSON from the partner), 'error' ({ code, message })

'use strict';

const { Emitter } = require('./emitter');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no I, O, 0, 1

function newRoomCode() {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

// Accepts "k7q 2m9", "K7Q-2M9" etc. Codes never contain I, O, 0 or 1, so a
// code with those letters fails validCode() and the user is asked to check it.
function normaliseCode(input) {
    return String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

function validCode(code) { return /^[A-HJ-NP-Z2-9]{6}$/.test(code); }

class RelayClient extends Emitter {
    constructor() {
        super();
        this.ws = null;
        this.url = '';
        this.room = '';
        this.role = '';
        this.wanted = false;
        this.retry = 0;
        this.peer = false;
        this.status = 'closed';
    }

    setStatus(s) { this.status = s; this.emit('status', s); }

    connect(url, room, role) {
        this.url = url.replace(/\/+$/, '');
        if (!/\/ws$/.test(this.url)) this.url += '/ws';
        this.room = room;
        this.role = role;
        this.wanted = true;
        this.retry = 0;
        this.open();
    }

    open() {
        if (!this.wanted) return;
        this.setStatus(this.retry ? 'reconnecting' : 'connecting');
        let ws;
        try { ws = new WebSocket(this.url); } catch (e) {
            this.emit('error', { code: 'bad-url', message: 'That relay address is not valid. Check Settings.' });
            this.setStatus('error');
            return;
        }
        this.ws = ws;
        ws.onopen = () => {
            this.retry = 0;
            ws.send(JSON.stringify({ type: 'join', room: this.room, role: this.role, v: 1 }));
        };
        ws.onmessage = (ev) => {
            let msg;
            try { msg = JSON.parse(ev.data); } catch { return; }
            if (msg.type === 'joined') { this.peer = !!msg.peer; this.setStatus(this.peer ? 'paired' : 'waiting'); return; }
            if (msg.type === 'peer') { this.peer = !!msg.present; this.setStatus(this.peer ? 'paired' : 'waiting'); return; }
            if (msg.type === 'error') {
                const text = msg.code === 'role-taken'
                    ? 'Someone is already connected to that code in this role.'
                    : 'The relay did not accept that code. Check it and try again.';
                this.emit('error', { code: msg.code, message: text });
                this.wanted = false;
                return;
            }
            this.emit('message', msg);
        };
        ws.onclose = () => {
            this.ws = null;
            this.peer = false;
            if (!this.wanted) { this.setStatus('closed'); return; }
            this.retry++;
            if (this.retry > 6) {
                this.emit('error', { code: 'unreachable', message: 'Could not reach the relay. Check the relay address in Settings and your internet connection.' });
                this.wanted = false;
                this.setStatus('error');
                return;
            }
            this.setStatus('reconnecting');
            setTimeout(() => this.open(), Math.min(8000, 500 * 2 ** this.retry));
        };
        ws.onerror = () => { /* onclose follows */ };
    }

    send(obj) {
        if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(obj)); return true; }
        return false;
    }

    close() {
        this.wanted = false;
        if (this.ws) { try { this.ws.close(1000, 'bye'); } catch { /* closing */ } }
        this.ws = null;
        this.peer = false;
        this.setStatus('closed');
    }
}

module.exports = { RelayClient, newRoomCode, normaliseCode, validCode, ALPHABET };

// emitter.js — minimal event emitter for the browser bundle.
'use strict';

class Emitter {
    constructor() { this._handlers = {}; }
    on(event, fn) { (this._handlers[event] ||= []).push(fn); return this; }
    off(event, fn) { this._handlers[event] = (this._handlers[event] || []).filter((f) => f !== fn); return this; }
    emit(event, ...args) {
        for (const fn of this._handlers[event] || []) {
            try { fn(...args); } catch (e) { console.error(`[hear-a-smile] ${event} handler failed`, e); }
        }
    }
}

module.exports = { Emitter };

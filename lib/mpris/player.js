// SPDX-License-Identifier: GPL-3.0-or-later
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

import {
    PLAYER_IFACE, PlayerProxy, RootProxy, createProxy, getProperty, setProperty,
} from './dbus.js';
import {emptyTrack, normalize, playerKey} from '../metadata/adapters.js';

let _activitySeq = 0;

function nowUs() {
    return GLib.get_monotonic_time();
}

/**
 * One MPRIS player on the session bus.
 *
 * Signals:
 *   'changed'  (player)  — debounced; metadata, status or capabilities changed.
 *   'seeked'   (player)  — position jumped.
 */
export class Player extends Signals.EventEmitter {
    /**
     * @param {string} busName
     * @param {() => object} getOptions  Returns adapter options from settings.
     * @param {(msg: string) => void} debug
     */
    constructor(busName, getOptions, debug) {
        super();
        this.busName = busName;
        this.key = playerKey(busName);
        this._getOptions = getOptions;
        this._debug = debug;
        this._cancellable = new Gio.Cancellable();
        this._root = null;
        this._proxy = null;
        this._signalIds = [];
        this._debounceId = 0;

        this.ready = false;
        this.track = emptyTrack();
        this.rawMetadata = {};
        this.status = 'Stopped';
        this.statusChangedAt = nowUs();
        this.lastActive = 0;          // ordering key: higher = more recently started playing
        this._positionUs = 0;
        this._positionAt = nowUs();
    }

    async init() {
        try {
            [this._root, this._proxy] = await Promise.all([
                createProxy(RootProxy, this.busName, this._cancellable),
                createProxy(PlayerProxy, this.busName, this._cancellable),
            ]);
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                this._debug(`Could not connect to ${this.busName}: ${e.message}`);
            return false;
        }
        if (this._cancellable.is_cancelled())
            return false;

        this._signalIds.push([this._proxy, this._proxy.connect('g-properties-changed',
            (_p, changed) => this._onPropertiesChanged(Object.keys(changed.deepUnpack())))]);
        this._signalIds.push([this._root, this._root.connect('g-properties-changed', () => this._scheduleChanged())]);
        this._seekedId = this._proxy.connectSignal('Seeked', (_p, _sender, [position]) => {
            this._positionUs = Number(position);
            this._positionAt = nowUs();
            this.emit('seeked', this);
        });

        this.status = this._prop('PlaybackStatus') ?? 'Stopped';
        if (this.status === 'Playing')
            this.lastActive = ++_activitySeq;
        this._readMetadata();
        this.ready = true;
        this.refreshPosition();
        return true;
    }

    // --- Properties -------------------------------------------------------------

    _prop(name, proxy = this._proxy) {
        try {
            return proxy?.get_cached_property(name)?.recursiveUnpack();
        } catch {
            return undefined;
        }
    }

    get identity() {
        return this._prop('Identity', this._root) || this.key.charAt(0).toUpperCase() + this.key.slice(1);
    }

    get desktopEntry() {
        return this._prop('DesktopEntry', this._root) ?? '';
    }

    get canRaise() {
        return Boolean(this._prop('CanRaise', this._root));
    }

    get canGoNext() {
        return Boolean(this._prop('CanGoNext'));
    }

    get canGoPrevious() {
        return Boolean(this._prop('CanGoPrevious'));
    }

    get canPlayPause() {
        return Boolean(this._prop('CanPause') || this._prop('CanPlay'));
    }

    get canSeek() {
        return Boolean(this._prop('CanSeek'));
    }

    get canControl() {
        return this._prop('CanControl') !== false;
    }

    /** @returns {boolean|null} null when unsupported */
    get shuffle() {
        const v = this._prop('Shuffle');
        return typeof v === 'boolean' ? v : null;
    }

    /** @returns {string|null} None | Track | Playlist, or null when unsupported */
    get loopStatus() {
        const v = this._prop('LoopStatus');
        return typeof v === 'string' ? v : null;
    }

    get volume() {
        const v = this._prop('Volume');
        return typeof v === 'number' ? v : null;
    }

    get rate() {
        const v = this._prop('Rate');
        return typeof v === 'number' && v > 0 ? v : 1;
    }

    /** Estimated position in microseconds (extrapolated while playing). */
    get position() {
        let pos = this._positionUs;
        if (this.status === 'Playing')
            pos += (nowUs() - this._positionAt) * this.rate;
        if (this.track.length > 0)
            pos = Math.min(pos, this.track.length);
        return Math.max(0, pos);
    }

    async refreshPosition() {
        try {
            const pos = await getProperty(this.busName, PLAYER_IFACE, 'Position', this._cancellable);
            this._positionUs = Number(pos) || 0;
            this._positionAt = nowUs();
        } catch {
            // Many players (and some browsers) do not implement Position; that is fine.
        }
    }

    _readMetadata() {
        this.rawMetadata = this._prop('Metadata') ?? {};
        this.track = normalize(this.rawMetadata, {
            busName: this.busName,
            identity: this.identity,
            desktopEntry: this.desktopEntry,
        }, this._getOptions());
    }

    /** Re-run normalisation, e.g. after adapter settings change. */
    renormalize() {
        if (!this.ready)
            return;
        this._readMetadata();
        this.emit('changed', this);
    }

    _onPropertiesChanged(keys) {
        if (keys.includes('PlaybackStatus')) {
            const prev = this.status;
            this.status = this._prop('PlaybackStatus') ?? 'Stopped';
            if (prev !== this.status) {
                this.statusChangedAt = nowUs();
                this.previousStatus = prev;
                if (this.status === 'Playing')
                    this.lastActive = ++_activitySeq;
                this.refreshPosition();
            }
        }
        if (keys.includes('Metadata')) {
            const prevId = this.track.trackId;
            const prevUrl = this.track.url;
            this._readMetadata();
            if (prevId !== this.track.trackId || prevUrl !== this.track.url) {
                this._positionUs = 0;
                this._positionAt = nowUs();
                this.refreshPosition();
            }
        }
        this._scheduleChanged();
    }

    _scheduleChanged() {
        if (this._debounceId)
            return;
        // Players often send several PropertiesChanged in a burst; coalesce them.
        this._debounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
            this._debounceId = 0;
            this.emit('changed', this);
            return GLib.SOURCE_REMOVE;
        });
    }

    // --- Actions -------------------------------------------------------------------

    _call(method, ...args) {
        if (!this._proxy)
            return;
        this._proxy[`${method}Remote`](...args, (_res, error) => {
            if (error)
                this._debug(`${this.busName}.${method} failed: ${error.message}`);
        });
    }

    playPause() {
        this._call('PlayPause');
    }

    pause() {
        if (this._prop('CanPause') !== false)
            this._call('Pause');
    }

    next() {
        this._call('Next');
    }

    previous() {
        this._call('Previous');
    }

    raise() {
        if (this._root)
            this._root.RaiseRemote((_r, error) => error && this._debug(`Raise failed: ${error.message}`));
    }

    /** @param {number} positionUs absolute position */
    setPosition(positionUs) {
        if (!this.canSeek || !this.track.trackId)
            return;
        const pos = Math.max(0, Math.round(positionUs));
        this._call('SetPosition', this.track.trackId, pos);
        this._positionUs = pos;
        this._positionAt = nowUs();
    }

    changeVolume(delta) {
        const v = this.volume;
        if (v === null)
            return;
        const next = Math.min(1, Math.max(0, v + delta));
        setProperty(this.busName, PLAYER_IFACE, 'Volume', new GLib.Variant('d', next))
            .catch(e => this._debug(`Volume failed: ${e.message}`));
    }

    toggleShuffle() {
        const s = this.shuffle;
        if (s === null)
            return;
        setProperty(this.busName, PLAYER_IFACE, 'Shuffle', new GLib.Variant('b', !s))
            .catch(e => this._debug(`Shuffle failed: ${e.message}`));
    }

    cycleLoop() {
        const order = ['None', 'Playlist', 'Track'];
        const cur = this.loopStatus;
        if (cur === null)
            return;
        const next = order[(order.indexOf(cur) + 1) % order.length];
        setProperty(this.busName, PLAYER_IFACE, 'LoopStatus', new GLib.Variant('s', next))
            .catch(e => this._debug(`LoopStatus failed: ${e.message}`));
    }

    destroy() {
        this._cancellable.cancel();
        if (this._debounceId) {
            GLib.source_remove(this._debounceId);
            this._debounceId = 0;
        }
        for (const [obj, id] of this._signalIds)
            obj.disconnect(id);
        this._signalIds = [];
        if (this._proxy && this._seekedId)
            this._proxy.disconnectSignal(this._seekedId);
        this._proxy = null;
        this._root = null;
        this.ready = false;
        this.disconnectAll();
    }
}

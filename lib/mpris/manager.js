// SPDX-License-Identifier: GPL-3.0-or-later
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

import {MPRIS_PREFIX} from './dbus.js';
import {Player} from './player.js';
import {playerKey} from '../metadata/adapters.js';

const ADAPTER_KEYS = ['browser-split-title', 'clean-titles', 'parse-filenames', 'spotify-ads'];
const SELECTION_KEYS = ['selection-mode', 'preferred-players', 'pinned-player', 'ignored-players'];

/**
 * Tracks every MPRIS player on the session bus and decides which one is displayed.
 *
 * Signals:
 *   'changed'  — active player or its data changed.
 *   'players-changed' — a player appeared or disappeared.
 *   'seeked'
 */
export class PlayerManager extends Signals.EventEmitter {
    /**
     * @param {Gio.Settings} settings
     * @param {(msg: string) => void} debug
     */
    constructor(settings, debug) {
        super();
        this._settings = settings;
        this._debug = debug;
        /** @type {Map<string, Player>} */
        this._players = new Map();
        this._active = null;
        this._manualBusName = null;
        this._cancellable = new Gio.Cancellable();
        this._settingsIds = [];
    }

    start() {
        const bus = Gio.DBus.session;
        this._nameOwnerId = bus.signal_subscribe('org.freedesktop.DBus', 'org.freedesktop.DBus',
            'NameOwnerChanged', '/org/freedesktop/DBus', 'org.mpris.MediaPlayer2',
            Gio.DBusSignalFlags.MATCH_ARG0_NAMESPACE,
            (_c, _s, _p, _i, _sig, params) => {
                const [name, oldOwner, newOwner] = params.deepUnpack();
                if (!name.startsWith(MPRIS_PREFIX))
                    return;
                if (oldOwner)
                    this._removePlayer(name);
                if (newOwner)
                    this._addPlayer(name);
            });

        bus.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames',
            null, new GLib.VariantType('(as)'), Gio.DBusCallFlags.NONE, -1, this._cancellable,
            (conn, res) => {
                try {
                    const [names] = conn.call_finish(res).deepUnpack();
                    names.filter(n => n.startsWith(MPRIS_PREFIX)).forEach(n => this._addPlayer(n));
                } catch (e) {
                    if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        this._debug(`ListNames failed: ${e.message}`);
                }
            });

        for (const key of ADAPTER_KEYS) {
            this._settingsIds.push(this._settings.connect(`changed::${key}`,
                () => this._players.forEach(p => p.renormalize())));
        }
        for (const key of SELECTION_KEYS)
            this._settingsIds.push(this._settings.connect(`changed::${key}`, () => this._update()));
    }

    adapterOptions() {
        return {
            browserSplitTitle: this._settings.get_boolean('browser-split-title'),
            cleanTitles: this._settings.get_boolean('clean-titles'),
            parseFilenames: this._settings.get_boolean('parse-filenames'),
            spotifyAds: this._settings.get_string('spotify-ads'),
        };
    }

    async _addPlayer(busName) {
        if (this._players.has(busName))
            return;
        const player = new Player(busName, () => this.adapterOptions(), this._debug);
        this._players.set(busName, player);
        const ok = await player.init();
        if (!ok || this._players.get(busName) !== player) {
            if (this._players.get(busName) === player)
                this._players.delete(busName);
            player.destroy();
            return;
        }
        this._debug(`Player added: ${busName} (${player.identity})`);
        player.previousStatus = player.status;
        if (player.status === 'Playing')
            this._pauseOthers(player);
        player.connect('changed', () => this._onPlayerChanged(player));
        player.connect('seeked', () => {
            if (player === this._active)
                this.emit('seeked');
        });
        this.emit('players-changed');
        this._update();
    }

    _removePlayer(busName) {
        const player = this._players.get(busName);
        if (!player)
            return;
        this._players.delete(busName);
        player.destroy();
        if (this._manualBusName === busName)
            this._manualBusName = null;
        this._debug(`Player removed: ${busName}`);
        this.emit('players-changed');
        this._update();
    }

    _onPlayerChanged(player) {
        if (player.status === 'Playing' && player.previousStatus !== 'Playing') {
            // A different player starting playback ends a manual selection.
            if (this._manualBusName && player.busName !== this._manualBusName)
                this._manualBusName = null;
            this._pauseOthers(player);
        }
        player.previousStatus = player.status;
        this._update();
    }

    /** Keep only one player playing: the one that started most recently. */
    _pauseOthers(started) {
        if (!this._settings.get_boolean('pause-others') || this.isIgnored(started))
            return;
        for (const other of this.players) {
            if (other !== started && other.status === 'Playing') {
                this._debug(`Pausing ${other.busName} because ${started.busName} started`);
                other.pause();
            }
        }
    }

    isIgnored(player) {
        const ignored = this._settings.get_strv('ignored-players').map(s => s.toLowerCase());
        return ignored.includes(player.key) || ignored.includes(player.identity.toLowerCase());
    }

    /** Players that may be displayed, in the order they would be chosen. */
    get players() {
        return [...this._players.values()].filter(p => p.ready && !this.isIgnored(p));
    }

    get active() {
        return this._active;
    }

    /** Manually choose a player (from the popup switcher). */
    select(busName) {
        this._manualBusName = busName;
        this._update();
    }

    _rank(player, preferred) {
        const i = preferred.indexOf(player.key);
        return i < 0 ? preferred.length : i;
    }

    _choose() {
        const candidates = this.players.filter(p => p.status !== 'Stopped' ||
            (p.track.title && p === this._active));
        const mode = this._settings.get_string('selection-mode');

        if (mode === 'pinned') {
            const pinned = this._settings.get_string('pinned-player').toLowerCase();
            return candidates.find(p => p.key === pinned || p.identity.toLowerCase() === pinned) ?? null;
        }

        if (this._manualBusName) {
            const manual = candidates.find(p => p.busName === this._manualBusName);
            if (manual)
                return manual;
        }

        const playingFirst = (a, b) => (b.status === 'Playing') - (a.status === 'Playing');
        if (mode === 'preferred') {
            const preferred = this._settings.get_strv('preferred-players').map(s => s.toLowerCase());
            candidates.sort((a, b) => playingFirst(a, b) ||
                this._rank(a, preferred) - this._rank(b, preferred) ||
                b.lastActive - a.lastActive);
        } else {
            candidates.sort((a, b) => playingFirst(a, b) || b.lastActive - a.lastActive);
        }
        return candidates[0] ?? null;
    }

    _update() {
        const next = this._choose();
        if (next !== this._active)
            this._debug(`Active player: ${next?.busName ?? 'none'}`);
        this._active = next;
        this.emit('changed');
    }

    destroy() {
        this._cancellable.cancel();
        if (this._nameOwnerId) {
            Gio.DBus.session.signal_unsubscribe(this._nameOwnerId);
            this._nameOwnerId = 0;
        }
        this._settingsIds.forEach(id => this._settings.disconnect(id));
        this._settingsIds = [];
        this._players.forEach(p => p.destroy());
        this._players.clear();
        this._active = null;
        this.disconnectAll();
    }
}

export {playerKey};

// SPDX-License-Identifier: GPL-3.0-or-later
// Optional poster lookup on The Movie Database (TMDB). Disabled unless the user enables it and
// provides a key. Only the parsed title (and year) is sent. Results, including misses, are cached on disk.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup?version=3.0';

import {cacheRoot} from './art.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async');
Gio._promisify(Gio.File.prototype, 'replace_contents_bytes_async', 'replace_contents_finish');
Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

const API = 'https://api.themoviedb.org/3';
const IMAGE_BASE = 'https://image.tmdb.org/t/p/w342';
const MISS_TTL_S = 7 * 24 * 3600;

export class TmdbClient {
    /**
     * @param {Gio.Settings} settings
     * @param {Soup.Session} session
     * @param {(msg: string) => void} debug
     */
    constructor(settings, session, debug) {
        this._settings = settings;
        this._session = session;
        this._debug = debug;
        this._cancellable = new Gio.Cancellable();
        this._file = Gio.File.new_for_path(GLib.build_filenamev([cacheRoot(), 'tmdb.json']));
        /** @type {Record<string, {poster: string|null, year: string, at: number}>} */
        this._cache = {};
        this._inflight = new Map();
        this._saveId = 0;
        this._loaded = this._load();
    }

    get enabled() {
        return this._settings.get_boolean('tmdb-enabled') && this._settings.get_string('tmdb-api-key').trim() !== '';
    }

    async _load() {
        try {
            const [contents] = await this._file.load_contents_async(this._cancellable);
            this._cache = JSON.parse(new TextDecoder().decode(contents)) ?? {};
        } catch {
            this._cache = {};
        }
    }

    _scheduleSave() {
        if (this._saveId)
            return;
        this._saveId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 5, () => {
            this._saveId = 0;
            const bytes = new GLib.Bytes(new TextEncoder().encode(JSON.stringify(this._cache)));
            this._file.replace_contents_bytes_async(bytes, null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, this._cancellable).catch(() => {});
            return GLib.SOURCE_REMOVE;
        });
    }

    /**
     * @param {{title: string, year: string, show: string}} track
     * @returns {Promise<{poster: string|null, year: string}|null>}
     */
    async lookup(track) {
        if (!this.enabled)
            return null;
        const isTv = Boolean(track.show);
        const query = (isTv ? track.show : track.title)?.trim();
        if (!query)
            return null;
        const key = `${isTv ? 'tv' : 'movie'}|${query.toLowerCase()}|${isTv ? '' : track.year ?? ''}`;

        await this._loaded;
        const hit = this._cache[key];
        const now = Math.floor(Date.now() / 1000);
        if (hit && (hit.poster || now - hit.at < MISS_TTL_S))
            return hit;

        if (this._inflight.has(key))
            return this._inflight.get(key);
        const promise = this._fetch(isTv, query, track.year)
            .then(result => {
                this._cache[key] = {...result, at: now};
                this._scheduleSave();
                return result;
            })
            .catch(e => {
                this._debug(`TMDB lookup failed: ${e.message}`);
                return null;
            })
            .finally(() => this._inflight.delete(key));
        this._inflight.set(key, promise);
        return promise;
    }

    async _fetch(isTv, query, year) {
        const apiKey = this._settings.get_string('tmdb-api-key').trim();
        // v4 "API Read Access Token" is a JWT (contains dots); v3 keys are 32 hex chars.
        const bearer = apiKey.includes('.') && apiKey.length > 40;
        const params = [`query=${encodeURIComponent(query)}`, 'include_adult=false'];
        if (!isTv && year)
            params.push(`year=${encodeURIComponent(year)}`);
        if (!bearer)
            params.push(`api_key=${encodeURIComponent(apiKey)}`);
        const url = `${API}/search/${isTv ? 'tv' : 'movie'}?${params.join('&')}`;

        const msg = Soup.Message.new('GET', url);
        msg.get_request_headers().append('Accept', 'application/json');
        if (bearer)
            msg.get_request_headers().append('Authorization', `Bearer ${apiKey}`);
        const bytes = await this._session.send_and_read_async(msg, GLib.PRIORITY_LOW, this._cancellable);
        if (msg.get_status() !== Soup.Status.OK)
            throw new Error(`HTTP ${msg.get_status()}`);

        const json = JSON.parse(new TextDecoder().decode(bytes.get_data()));
        const first = json?.results?.find(r => r.poster_path) ?? json?.results?.[0];
        if (!first)
            return {poster: null, year: ''};
        const date = first.release_date ?? first.first_air_date ?? '';
        return {
            poster: first.poster_path ? `${IMAGE_BASE}${first.poster_path}` : null,
            year: /^\d{4}/.exec(date)?.[0] ?? '',
        };
    }

    destroy() {
        this._cancellable.cancel();
        if (this._saveId) {
            GLib.source_remove(this._saveId);
            this._saveId = 0;
        }
        this._inflight.clear();
    }
}

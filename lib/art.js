// SPDX-License-Identifier: GPL-3.0-or-later
// Resolves artwork URLs (file://, data:, http(s)://) to local files, with an on-disk LRU cache.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup?version=3.0';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');
Gio._promisify(Gio.File.prototype, 'replace_contents_bytes_async', 'replace_contents_finish');
Gio._promisify(Gio.File.prototype, 'query_info_async');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.File.prototype, 'delete_async');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async');

export const USER_AGENT = 'Empress-GNOME-Shell-Extension/1.0';

export function cacheRoot() {
    return GLib.build_filenamev([GLib.get_user_cache_dir(), 'empress']);
}

function isCancelled(e) {
    return e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

export class ArtCache {
    /**
     * @param {Gio.Settings} settings
     * @param {(msg: string) => void} debug
     */
    constructor(settings, debug) {
        this._settings = settings;
        this._debug = debug;
        this._dir = GLib.build_filenamev([cacheRoot(), 'art']);
        GLib.mkdir_with_parents(this._dir, 0o700);
        this._session = new Soup.Session({timeout: 20, user_agent: USER_AGENT});
        this._cancellable = new Gio.Cancellable();
        /** @type {Map<string, Promise<string|null>>} */
        this._inflight = new Map();
        /** @type {Map<string, string|null>} url → local uri, for this session */
        this._memo = new Map();
        this._pruneId = 0;
    }

    get session() {
        return this._session;
    }

    /**
     * @param {string} url
     * @returns {Promise<string|null>} a file:// URI, or null
     */
    resolve(url) {
        if (!url)
            return Promise.resolve(null);
        if (this._memo.has(url))
            return Promise.resolve(this._memo.get(url));
        if (this._inflight.has(url))
            return this._inflight.get(url);

        const promise = this._resolve(url)
            .catch(e => {
                if (!isCancelled(e))
                    this._debug(`Artwork failed for ${url}: ${e.message}`);
                return null;
            })
            .then(uri => {
                this._inflight.delete(url);
                if (!this._cancellable.is_cancelled())
                    this._memo.set(url, uri);
                return uri;
            });
        this._inflight.set(url, promise);
        return promise;
    }

    async _resolve(url) {
        const scheme = GLib.Uri.peek_scheme(url) ?? (url.startsWith('/') ? 'file' : '');

        if (scheme === 'file') {
            const file = url.startsWith('/') ? Gio.File.new_for_path(url) : Gio.File.new_for_uri(url);
            await file.query_info_async('standard::type', Gio.FileQueryInfoFlags.NONE,
                GLib.PRIORITY_DEFAULT, this._cancellable);
            return file.get_uri();
        }

        const target = Gio.File.new_for_path(GLib.build_filenamev([this._dir,
            GLib.compute_checksum_for_string(GLib.ChecksumType.SHA1, url, -1)]));

        try {
            await target.query_info_async('standard::size', Gio.FileQueryInfoFlags.NONE,
                GLib.PRIORITY_DEFAULT, this._cancellable);
            return target.get_uri();
        } catch (e) {
            if (isCancelled(e))
                throw e;
        }

        let bytes;
        if (scheme === 'data') {
            const m = /^data:image\/[\w.+-]+;base64,(.*)$/s.exec(url);
            if (!m)
                return null;
            bytes = new GLib.Bytes(GLib.base64_decode(m[1]));
        } else if (scheme === 'http' || scheme === 'https') {
            const msg = Soup.Message.new('GET', url);
            if (!msg)
                return null;
            bytes = await this._session.send_and_read_async(msg, GLib.PRIORITY_LOW, this._cancellable);
            const type = msg.get_response_headers().get_content_type()[0] ?? '';
            if (msg.get_status() !== Soup.Status.OK || (type && !type.startsWith('image/')))
                return null;
        } else {
            return null;
        }

        await target.replace_contents_bytes_async(bytes, null, false,
            Gio.FileCreateFlags.REPLACE_DESTINATION, this._cancellable);
        this._schedulePrune();
        return target.get_uri();
    }

    _schedulePrune() {
        if (this._pruneId)
            return;
        this._pruneId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 30, () => {
            this._pruneId = 0;
            this.prune().catch(e => !isCancelled(e) && this._debug(`Prune failed: ${e.message}`));
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Delete the least recently modified files until the cache fits its size limit. */
    async prune() {
        const limit = this._settings.get_int('art-cache-max-mb') * 1024 * 1024;
        const dir = Gio.File.new_for_path(this._dir);
        const en = await dir.enumerate_children_async('standard::name,standard::size,time::modified',
            Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, this._cancellable);
        const files = [];
        for (;;) {
            // eslint-disable-next-line no-await-in-loop
            const batch = await en.next_files_async(100, GLib.PRIORITY_LOW, this._cancellable);
            if (batch.length === 0)
                break;
            files.push(...batch.map(i => ({name: i.get_name(), size: i.get_size(),
                mtime: i.get_modification_date_time()?.to_unix() ?? 0})));
        }
        let total = files.reduce((s, f) => s + f.size, 0);
        if (total <= limit)
            return;
        files.sort((a, b) => a.mtime - b.mtime);
        for (const f of files) {
            if (total <= limit)
                break;
            // eslint-disable-next-line no-await-in-loop
            await dir.get_child(f.name).delete_async(GLib.PRIORITY_LOW, this._cancellable).catch(() => {});
            total -= f.size;
        }
        this._memo.clear();
    }

    destroy() {
        this._cancellable.cancel();
        if (this._pruneId) {
            GLib.source_remove(this._pruneId);
            this._pruneId = 0;
        }
        this._session.abort();
        this._session = null;
        this._inflight.clear();
        this._memo.clear();
    }
}

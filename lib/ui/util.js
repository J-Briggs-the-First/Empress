// SPDX-License-Identifier: GPL-3.0-or-later
import Shell from 'gi://Shell';

const _iconCache = new Map();

/**
 * Best-effort lookup of a player's application icon (handles .deb, snap and flatpak ids).
 *
 * @returns {import('gi://Gio').Icon|null}
 */
export function appIconFor(player) {
    const entry = (player.desktopEntry || player.key || '').replace(/\.desktop$/, '');
    if (!entry)
        return null;
    if (_iconCache.has(entry))
        return _iconCache.get(entry);

    const sys = Shell.AppSystem.get_default();
    const base = entry.split('.').pop();
    const candidates = [
        `${entry}.desktop`, `${entry}_${entry}.desktop`, `${base}_${base}.desktop`,
        `${entry.toLowerCase()}.desktop`, `org.videolan.VLC.desktop`,
    ];
    let app = null;
    for (const id of candidates) {
        if (id === 'org.videolan.VLC.desktop' && !entry.toLowerCase().includes('vlc'))
            continue;
        app = sys.lookup_app(id);
        if (app)
            break;
    }
    app ??= sys.lookup_desktop_wmclass(entry) ?? sys.lookup_startup_wmclass(entry);
    const icon = app?.get_icon() ?? null;
    _iconCache.set(entry, icon);
    return icon;
}

export function clearIconCache() {
    _iconCache.clear();
}

/** Symbolic icon for a track kind. */
export function fallbackIconName(track) {
    switch (track?.kind) {
    case 'video':
        return 'video-x-generic-symbolic';
    case 'stream':
        return 'audio-x-generic-symbolic';
    default:
        return 'audio-x-generic-symbolic';
    }
}

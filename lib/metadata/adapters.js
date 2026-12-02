// SPDX-License-Identifier: GPL-3.0-or-later
// Normalises raw MPRIS metadata into one Track shape, handling the quirks of individual players.
// Pure JS (no GI imports), so it is unit-testable with gjs.

import {
    AUDIO_EXTENSIONS, VIDEO_EXTENSIONS, parseAudioName, parseVideoName, splitArtistTitle, splitUrl,
} from './filename.js';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';

export const BROWSERS = [
    'firefox', 'librewolf', 'waterfox', 'floorp', 'zen', 'chromium', 'chrome', 'google-chrome',
    'brave', 'microsoft-edge', 'msedge', 'edge', 'vivaldi', 'opera', 'yandex', 'epiphany',
    'plasma-browser-integration', 'thorium', 'falkon', 'qutebrowser',
];

const VIDEO_PLAYERS = [
    'vlc', 'mpv', 'celluloid', 'totem', 'haruna', 'smplayer', 'kodi', 'mplayer', 'dragonplayer',
    'clapper', 'showtime', 'io.github.celluloid_player', 'jellyfin', 'plex', 'stremio', 'freetube',
    'parole', 'xplayer', 'gnome-videos', 'videos',
];

const STREAM_PLAYERS = ['shortwave', 'goodvibes', 'radiotray', 'tuner', 'curseradio'];

const VIDEO_HOSTS = [
    'youtube.com', 'youtu.be', 'twitch.tv', 'vimeo.com', 'netflix.com', 'primevideo.com',
    'amazon.com', 'disneyplus.com', 'hulu.com', 'max.com', 'hbomax.com', 'tv.apple.com',
    'dailymotion.com', 'crunchyroll.com', 'kick.com', 'nebula.tv', 'plex.tv', 'paramountplus.com',
    'peacocktv.com', 'bilibili.com', 'odysee.com', 'rumble.com',
];

const MUSIC_HOSTS = [
    'music.youtube.com', 'open.spotify.com', 'soundcloud.com', 'bandcamp.com', 'deezer.com',
    'tidal.com', 'music.apple.com', 'music.amazon.com', 'pandora.com', 'mixcloud.com',
    'last.fm', 'napster.com', 'qobuz.com', 'listen.tidal.com', 'audiomack.com',
];

// Noise commonly found in browser media titles.
const TITLE_NOISE = [
    /\s*[([](?:official\s+)?(?:music\s+|lyric\s+|hd\s+|4k\s+)?(?:video|audio|visuali[sz]er|lyrics?|lyric video|clip|mv|m\/v)(?:\s+(?:hd|4k|remastered))?[)\]]/gi,
    /\s*[([](?:hd|hq|4k|8k|1080p|720p|explicit|clean|remastered(?:\s+\d{4})?|visuali[sz]er)[)\]]/gi,
    /\s*[([]official[)\]]/gi,
];
const SITE_SUFFIX = /\s+[-|–—•]\s+(?:YouTube(?: Music)?|Twitch|Vimeo|SoundCloud|Netflix|Dailymotion|Spotify|Bandcamp)\s*$/i;

/**
 * "org.mpris.MediaPlayer2.firefox.instance_1_23" → "firefox"
 *
 * @param {string} busName
 */
export function playerKey(busName) {
    if (!busName)
        return '';
    let s = busName.startsWith(MPRIS_PREFIX) ? busName.slice(MPRIS_PREFIX.length) : busName;
    s = s.replace(/\.instance[_\d]*$/i, '').replace(/\.instance-?\d+.*$/i, '');
    return s.toLowerCase();
}

export function isBrowser(key) {
    return BROWSERS.some(b => key === b || key.startsWith(`${b}.`) || key.includes(b));
}

function isVideoPlayer(key) {
    return VIDEO_PLAYERS.some(p => key === p || key.includes(p));
}

function hostMatches(host, list) {
    return list.some(h => host === h || host.endsWith(`.${h}`));
}

function str(v) {
    if (v === undefined || v === null)
        return '';
    if (Array.isArray(v))
        return v.map(str).filter(Boolean).join(', ');
    return String(v).trim();
}

function list(v) {
    if (v === undefined || v === null || v === '')
        return [];
    if (Array.isArray(v))
        return v.map(x => String(x).trim()).filter(Boolean);
    return [String(v).trim()].filter(Boolean);
}

function int(v) {
    const n = typeof v === 'number' ? v : parseInt(v, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
}

function yearFrom(v) {
    const m = /\b(\d{4})\b/.exec(str(v));
    return m ? m[1] : '';
}

/** Remove "(Official Video)", "- YouTube" etc. */
export function cleanTitle(title) {
    let t = title.replace(SITE_SUFFIX, '');
    for (const re of TITLE_NOISE)
        t = t.replace(re, '');
    return t.replace(/\s{2,}/g, ' ').trim() || title;
}

/**
 * @typedef {object} Track
 * @property {string} title
 * @property {string} artist   Joined artist list.
 * @property {string[]} artists
 * @property {string} album
 * @property {string} albumArtist
 * @property {string} year
 * @property {number|null} trackNumber
 * @property {number|null} discNumber
 * @property {string} genre
 * @property {string} composer
 * @property {number} length   Microseconds; 0 when unknown.
 * @property {string} artUrl
 * @property {string} url
 * @property {string} host
 * @property {string} fileName
 * @property {string} show
 * @property {number|null} season
 * @property {number|null} episode
 * @property {string} episodeTitle
 * @property {string} station
 * @property {string} trackId
 * @property {'music'|'video'|'stream'} kind
 * @property {boolean} isAd
 * @property {string} playerKey
 * @property {string} link     Web page (or local file URI) for what is playing; '' when none.
 */

/** An empty Track. */
export function emptyTrack() {
    return {
        title: '', artist: '', artists: [], album: '', albumArtist: '', year: '',
        trackNumber: null, discNumber: null, genre: '', composer: '', length: 0,
        artUrl: '', url: '', host: '', fileName: '', show: '', season: null, episode: null,
        episodeTitle: '', station: '', trackId: '', kind: 'music', isAd: false, playerKey: '', link: '',
    };
}

/**
 * Turn raw MPRIS metadata into a Track.
 *
 * @param {Record<string, any>} raw  Recursively unpacked `Metadata` dictionary.
 * @param {{busName?: string, identity?: string, desktopEntry?: string}} ctx
 * @param {{browserSplitTitle?: boolean, cleanTitles?: boolean, parseFilenames?: boolean, spotifyAds?: string}} [opts]
 * @returns {Track}
 */
export function normalize(raw, ctx = {}, opts = {}) {
    const o = {browserSplitTitle: true, cleanTitles: true, parseFilenames: true, spotifyAds: 'label', ...opts};
    raw = raw ?? {};
    const t = emptyTrack();
    const key = playerKey(ctx.busName ?? '') || (ctx.desktopEntry ?? '').toLowerCase();
    t.playerKey = key;

    t.title = str(raw['xesam:title']);
    t.artists = list(raw['xesam:artist']);
    t.artist = t.artists.join(', ');
    t.album = str(raw['xesam:album']);
    t.albumArtist = list(raw['xesam:albumArtist']).join(', ');
    t.year = yearFrom(raw['xesam:contentCreated']) || yearFrom(raw['year']) || yearFrom(raw['vlc:date']);
    t.trackNumber = int(raw['xesam:trackNumber']);
    t.discNumber = int(raw['xesam:discNumber']);
    t.genre = list(raw['xesam:genre']).join(', ');
    t.composer = list(raw['xesam:composer']).join(', ');
    t.length = Number(raw['mpris:length'] ?? 0) || 0;
    t.artUrl = str(raw['mpris:artUrl']);
    t.url = str(raw['xesam:url']);
    t.trackId = str(raw['mpris:trackid']);

    const u = splitUrl(t.url);
    t.host = u.host.replace(/^www\./, '');
    t.fileName = u.scheme === 'file' ? u.basename : '';

    const browser = isBrowser(key);

    // --- Kind detection -------------------------------------------------------
    if (VIDEO_EXTENSIONS.has(u.ext))
        t.kind = 'video';
    else if (AUDIO_EXTENSIONS.has(u.ext))
        t.kind = 'music';
    else if (key === 'spotify' || /spotify/.test(t.trackId))
        t.kind = 'music';
    else if (STREAM_PLAYERS.some(p => key.includes(p)))
        t.kind = 'stream';
    else if (raw['vlc:nowplaying'] || raw['rhythmbox:streamTitle'])
        t.kind = 'stream';
    else if (t.host && hostMatches(t.host, MUSIC_HOSTS))
        t.kind = 'music';
    else if (t.host && hostMatches(t.host, VIDEO_HOSTS))
        t.kind = 'video';
    else if (/^(https?|mms|rtsp|rtmp|icy|udp|rtp)$/.test(u.scheme) && !browser && t.length === 0)
        t.kind = 'stream';
    else if (browser)
        t.kind = t.artist && !t.host ? 'music' : 'video';
    else if (isVideoPlayer(key) && !t.artist)
        t.kind = 'video';
    else
        t.kind = 'music';

    // --- Spotify ----------------------------------------------------------------
    if (key === 'spotify' || /^spotify:/.test(t.trackId) || t.trackId.includes('/spotify/')) {
        if (/[:/]ad[:/]/.test(t.trackId)) {
            t.isAd = true;
            if (o.spotifyAds === 'label') {
                t.title = t.title || 'Advertisement';
                t.artist = 'Advertisement';
                t.artists = [t.artist];
            }
        }
    }

    // --- Streams (VLC "now playing", Rhythmbox radio, ICY titles) ---------------
    const nowPlaying = str(raw['vlc:nowplaying']) || str(raw['rhythmbox:streamTitle']);
    if (nowPlaying) {
        t.station = t.title || str(raw['vlc:publisher']);
        const split = splitArtistTitle(nowPlaying);
        if (split) {
            t.artist = split.artist;
            t.artists = [split.artist];
            t.title = split.title;
        } else {
            t.title = nowPlaying;
        }
    } else if (t.kind === 'stream' && !t.artist) {
        const split = splitArtistTitle(t.title);
        if (split) {
            t.artist = split.artist;
            t.artists = [split.artist];
            t.title = split.title;
        }
    }

    // --- Local files without proper tags ---------------------------------------
    const titleIsFileName = !t.title || t.title === u.basename || t.title === u.stem ||
        (u.stem && t.title.replace(/[._]/g, ' ') === u.stem.replace(/[._]/g, ' '));
    if (o.parseFilenames && u.basename && (titleIsFileName || t.kind === 'video')) {
        if (t.kind === 'video') {
            // Video tags are frequently release names even when "title" is set.
            const source = titleIsFileName ? u.basename : t.title;
            const p = parseVideoName(source);
            if (titleIsFileName || p.year || p.episode !== null) {
                if (p.show) {
                    t.show = p.show;
                    t.season = p.season;
                    t.episode = p.episode;
                    t.episodeTitle = p.episodeTitle;
                    t.title = p.show;
                } else if (p.title) {
                    t.title = p.title;
                }
                t.year = t.year || p.year;
            }
        } else if (titleIsFileName) {
            const p = parseAudioName(u.basename);
            t.title = p.title || t.title;
            if (!t.artist && p.artist) {
                t.artist = p.artist;
                t.artists = [p.artist];
            }
            t.trackNumber = t.trackNumber ?? p.trackNumber;
        }
    }

    // --- Browsers ----------------------------------------------------------------
    if (browser && t.title) {
        if (o.cleanTitles)
            t.title = cleanTitle(t.title);
        if (o.browserSplitTitle) {
            const split = splitArtistTitle(t.title);
            if (split) {
                // The channel name is kept as album artist so it can still be shown.
                t.albumArtist = t.albumArtist || t.artist;
                t.artist = split.artist;
                t.artists = [split.artist];
                t.title = o.cleanTitles ? cleanTitle(split.title) : split.title;
            }
        }
        if (o.cleanTitles && t.artist)
            t.artist = t.artist.replace(/\s+-\s+Topic$/i, '').replace(/VEVO$/, '').trim();
    } else if (o.cleanTitles && t.title && t.kind !== 'video') {
        t.title = t.title.replace(SITE_SUFFIX, '');
    }

    t.link = linkFor(t, u, key);
    return t;
}

/** Spotify track/episode id from a trackid or URL. */
function spotifyLink(...candidates) {
    for (const c of candidates) {
        const m = /(?:spotify:|open\.spotify\.com\/|\/com\/spotify\/)(track|episode)[:/]([A-Za-z0-9]{22})/.exec(c ?? '');
        if (m)
            return `https://open.spotify.com/${m[1]}/${m[2]}`;
    }
    return '';
}

/**
 * A link for "open what is playing": a web page, or the local file itself.
 * Raw stream URLs are skipped: opening them would just start a second playback.
 */
function linkFor(t, u, key) {
    if (t.isAd)
        return '';
    if (key === 'spotify' || /spotify/.test(t.trackId))
        return spotifyLink(t.url, t.trackId);
    if (u.scheme === 'file')
        return t.url;
    if ((u.scheme === 'http' || u.scheme === 'https') && t.kind !== 'stream')
        return t.url;
    return '';
}

/** Short, human name for where a link opens, e.g. "YouTube". */
export function linkSiteName(link) {
    const host = splitUrl(link).host.replace(/^(www|m|music)\./, '');
    const names = {
        'youtube.com': 'YouTube', 'youtu.be': 'YouTube', 'open.spotify.com': 'Spotify', 'twitch.tv': 'Twitch',
        'soundcloud.com': 'SoundCloud', 'vimeo.com': 'Vimeo', 'bandcamp.com': 'Bandcamp', 'netflix.com': 'Netflix',
        'deezer.com': 'Deezer', 'tidal.com': 'TIDAL', 'dailymotion.com': 'Dailymotion',
    };
    for (const [h, name] of Object.entries(names)) {
        if (host === h || host.endsWith(`.${h}`))
            return name;
    }
    return host;
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Pure helpers for URLs and media file names. No GI imports, so they can be unit-tested with gjs.

export const VIDEO_EXTENSIONS = new Set([
    '3gp', 'avi', 'divx', 'f4v', 'flv', 'm2ts', 'm4v', 'mkv', 'mov', 'mp4', 'mpeg',
    'mpg', 'mts', 'ogm', 'ogv', 'rm', 'rmvb', 'ts', 'vob', 'webm', 'wmv',
]);

export const AUDIO_EXTENSIONS = new Set([
    'aac', 'aif', 'aiff', 'alac', 'ape', 'dsf', 'flac', 'm4a', 'm4b', 'mka', 'mp2',
    'mp3', 'mpc', 'oga', 'ogg', 'opus', 'spx', 'wav', 'wma', 'wv',
]);

// Release-name junk. Everything from the first match onward is discarded.
const JUNK = new RegExp(
    '\\b(?:' + [
        '2160p', '1440p', '1080[pi]', '720p', '576p', '480p', '4k', 'uhd', 'hdr10\\+?', 'hdr', 'dv',
        'blu-?ray', 'bdrip', 'brrip', 'bdremux', 'remux', 'web-?dl', 'web-?rip', 'webrip', 'hdrip',
        'dvdrip', 'dvdscr', 'hdtv', 'pdtv', 'hdcam', 'cam', 'telesync', 'ts-?rip',
        'x26[45]', 'h\\.?26[45]', 'hevc', 'avc', 'xvid', 'divx', 'av1', '10-?bit', '8-?bit',
        'aac\\d?(?:\\.\\d)?', 'ac3', 'e-?ac-?3', 'ddp?\\d?(?:\\.\\d)?', 'dts(?:-?hd)?', 'truehd',
        'atmos', 'flac', 'mp3', 'opus', '5\\.1', '7\\.1',
        'proper', 'repack', 'extended', 'unrated', 'uncut', 'remastered', 'imax',
        'directors\\.?cut', 'limited', 'internal', 'multi', 'dual', 'subbed', 'dubbed',
        'nf', 'amzn', 'dsnp', 'hmax', 'atvp', 'hulu',
    ].join('|') + ')\\b', 'i');

/** Safe decodeURIComponent. */
function decode(s) {
    try {
        return decodeURIComponent(s);
    } catch {
        return s;
    }
}

/**
 * Split a URL into scheme, host, path, basename and extension.
 *
 * @param {string} url
 * @returns {{scheme: string, host: string, path: string, basename: string, stem: string, ext: string}}
 */
export function splitUrl(url) {
    const out = {scheme: '', host: '', path: '', basename: '', stem: '', ext: ''};
    if (!url || typeof url !== 'string')
        return out;

    let rest = url.trim();
    const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(rest);
    if (schemeMatch) {
        out.scheme = schemeMatch[1].toLowerCase();
        rest = rest.slice(schemeMatch[0].length);
    } else if (rest.startsWith('/')) {
        out.scheme = 'file';
    }

    if (rest.startsWith('//')) {
        rest = rest.slice(2);
        const slash = rest.indexOf('/');
        const authority = slash >= 0 ? rest.slice(0, slash) : rest;
        rest = slash >= 0 ? rest.slice(slash) : '/';
        out.host = authority.replace(/^.*@/, '').replace(/:\d+$/, '').toLowerCase();
    }

    rest = rest.replace(/[?#].*$/, '');
    out.path = decode(rest);
    const parts = out.path.split('/').filter(Boolean);
    out.basename = parts.length ? parts[parts.length - 1] : '';
    const dot = out.basename.lastIndexOf('.');
    if (dot > 0 && out.basename.length - dot <= 6) {
        out.ext = out.basename.slice(dot + 1).toLowerCase();
        out.stem = out.basename.slice(0, dot);
    } else {
        out.stem = out.basename;
    }
    return out;
}

/** "the dark knight" → "The Dark Knight", leaving mixed-case strings untouched. */
export function smartTitleCase(s) {
    if (!s || s !== s.toLowerCase())
        return s;
    const small = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs', 'with']);
    return s.split(' ').map((w, i) => {
        if (i > 0 && small.has(w))
            return w;
        return w.charAt(0).toUpperCase() + w.slice(1);
    }).join(' ');
}

function tidy(s) {
    return s
        .replace(/\[[^\]]*\]/g, ' ')          // [release group], [tags]
        .replace(/\{[^}]*\}/g, ' ')
        .replace(/(?<=\w)\.(?=\w)/g, ' ')     // dots between words
        .replace(/_/g, ' ')
        .replace(/\s+-\s*$/, '')
        .replace(/^[\s\-–—.]+|[\s\-–—.(]+$/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

function cutJunk(s) {
    const m = JUNK.exec(s);
    return m ? s.slice(0, m.index) : s;
}

/**
 * Parse a video file name into a film or episode description.
 *
 * @param {string} name file name with or without extension
 * @returns {{title: string, year: string, show: string, season: number|null, episode: number|null, episodeTitle: string}}
 */
export function parseVideoName(name) {
    const result = {title: '', year: '', show: '', season: null, episode: null, episodeTitle: ''};
    if (!name)
        return result;

    let s = name;
    const dot = s.lastIndexOf('.');
    if (dot > 0 && VIDEO_EXTENSIONS.has(s.slice(dot + 1).toLowerCase()))
        s = s.slice(0, dot);

    // Leading release group like "[Group] Name"
    s = s.replace(/^\s*\[[^\]]*\]\s*/, '');
    s = s.replace(/_/g, ' ');

    // TV: S01E02, S1.E2, 1x02
    const tv = /^(.*?)[\s._\-([]*(?:S(\d{1,2})[\s._-]?E(\d{1,3})(?:[\s._-]?E\d{1,3})*|(\d{1,2})x(\d{2,3}))\b(.*)$/i.exec(s);
    if (tv) {
        let show = tidy(tv[1]);
        const yearInShow = /\s\(?((?:19|20)\d{2})\)?$/.exec(show);
        if (yearInShow) {
            result.year = yearInShow[1];
            show = show.slice(0, yearInShow.index).trim();
        }
        result.show = smartTitleCase(show);
        result.season = parseInt(tv[2] ?? tv[4], 10);
        result.episode = parseInt(tv[3] ?? tv[5], 10);
        result.episodeTitle = smartTitleCase(tidy(cutJunk(tidy(tv[6] ?? ''))));
        result.title = result.episodeTitle || result.show;
        return result;
    }

    // Film: take the last plausible year that is not at the very start.
    const yearRe = /[\s._(\[-]((?:19|20)\d{2})(?=[\s._)\]-]|$)/g;
    let match, last = null;
    while ((match = yearRe.exec(s)) !== null) {
        if (match.index > 0)
            last = match;
    }
    if (last) {
        result.year = last[1];
        result.title = smartTitleCase(tidy(s.slice(0, last.index)));
    } else {
        result.title = smartTitleCase(tidy(cutJunk(tidy(s))) || tidy(s));
    }
    if (!result.title)
        result.title = tidy(s);
    return result;
}

/**
 * Parse an untagged audio file name: "03 - Artist - Title.flac".
 *
 * @param {string} name
 * @returns {{artist: string, title: string, trackNumber: number|null}}
 */
export function parseAudioName(name) {
    const result = {artist: '', title: '', trackNumber: null};
    if (!name)
        return result;
    let s = name;
    const dot = s.lastIndexOf('.');
    if (dot > 0 && AUDIO_EXTENSIONS.has(s.slice(dot + 1).toLowerCase()))
        s = s.slice(0, dot);
    s = s.replace(/_/g, ' ');

    const num = /^\s*(\d{1,3})(?:\s*[-.)]\s*|\s+)/.exec(s);
    if (num) {
        result.trackNumber = parseInt(num[1], 10);
        s = s.slice(num[0].length);
    }
    const split = splitArtistTitle(s);
    if (split) {
        result.artist = split.artist;
        result.title = split.title;
    } else {
        result.title = s.trim();
    }
    return result;
}

/**
 * Split "Artist - Title" (also en/em dash). Returns null when there is no clear split.
 *
 * @param {string} s
 */
export function splitArtistTitle(s) {
    if (!s)
        return null;
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(s.trim());
    if (!m)
        return null;
    return {artist: m[1].trim(), title: m[2].trim()};
}

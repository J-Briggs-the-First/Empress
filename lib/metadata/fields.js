// SPDX-License-Identifier: GPL-3.0-or-later
// Registry of displayable fields. Pure JS.

/** Format microseconds as m:ss or h:mm:ss. */
export function formatTime(us) {
    if (!Number.isFinite(us) || us < 0)
        return '';
    const total = Math.floor(us / 1e6);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function pad2(n) {
    return String(n).padStart(2, '0');
}

/**
 * @typedef {object} FieldState
 * @property {string} [playerName]
 * @property {string} [status]     Playing | Paused | Stopped
 * @property {number} [position]   Microseconds.
 */

/**
 * Each field: id, label (UI), description, icon (symbolic name), group, get(track, state) → string.
 * `timed` marks fields that change while playing (need a 1 s refresh).
 */
export const FIELDS = [
    {id: 'title', label: 'Title', description: 'Song, film or video title', icon: 'emblem-music-symbolic', group: 'Track',
        get: t => t.title},
    {id: 'artist', label: 'Artist', description: 'Performing artist(s) or channel', icon: 'avatar-default-symbolic', group: 'Track',
        get: t => t.artist},
    {id: 'album', label: 'Album', description: 'Album name', icon: 'media-optical-symbolic', group: 'Track',
        get: t => t.album},
    {id: 'album-artist', label: 'Album artist', description: 'Album artist, or the channel for browser media', icon: 'system-users-symbolic', group: 'Track',
        get: t => t.albumArtist},
    {id: 'year', label: 'Year', description: 'Release year', icon: 'x-office-calendar-symbolic', group: 'Track',
        get: t => t.year},
    {id: 'track-number', label: 'Track number', description: 'Position on the album', icon: 'view-list-ordered-symbolic', group: 'Track',
        get: t => (t.trackNumber ? String(t.trackNumber) : '')},
    {id: 'disc-number', label: 'Disc number', description: 'Disc of a multi-disc release', icon: 'media-optical-symbolic', group: 'Track',
        get: t => (t.discNumber ? String(t.discNumber) : '')},
    {id: 'genre', label: 'Genre', description: 'Genre tags', icon: 'tag-symbolic', group: 'Track',
        get: t => t.genre},
    {id: 'composer', label: 'Composer', description: 'Composer(s)', icon: 'document-edit-symbolic', group: 'Track',
        get: t => t.composer},

    {id: 'show', label: 'Show', description: 'TV series name', icon: 'video-display-symbolic', group: 'Video',
        get: t => t.show},
    {id: 'season', label: 'Season', description: 'e.g. “Season 2”', icon: 'video-display-symbolic', group: 'Video',
        get: t => (t.season !== null && t.season !== undefined ? `Season ${t.season}` : '')},
    {id: 'episode-code', label: 'Episode code', description: 'e.g. “S02E05”', icon: 'video-display-symbolic', group: 'Video',
        get: t => (t.episode !== null && t.episode !== undefined
            ? `S${pad2(t.season ?? 1)}E${pad2(t.episode)}` : '')},
    {id: 'episode-title', label: 'Episode title', description: 'Episode name when available', icon: 'video-display-symbolic', group: 'Video',
        get: t => t.episodeTitle},
    {id: 'station', label: 'Station', description: 'Radio or stream name', icon: 'network-wireless-symbolic', group: 'Video',
        get: t => t.station},

    {id: 'duration', label: 'Duration', description: 'Total length', icon: 'preferences-system-time-symbolic', group: 'Time',
        get: t => (t.length > 0 ? formatTime(t.length) : '')},
    {id: 'elapsed', label: 'Elapsed time', description: 'Current position', icon: 'preferences-system-time-symbolic', group: 'Time', timed: true,
        get: (t, s) => (s?.position >= 0 && (t.length > 0 || s.position > 0) ? formatTime(s.position) : '')},
    {id: 'remaining', label: 'Remaining time', description: 'Time left, e.g. “−2:43”', icon: 'preferences-system-time-symbolic', group: 'Time', timed: true,
        get: (t, s) => (t.length > 0 && s?.position >= 0 ? `−${formatTime(Math.max(0, t.length - s.position))}` : '')},
    {id: 'progress', label: 'Progress', description: 'e.g. “1:02 / 3:45”', icon: 'preferences-system-time-symbolic', group: 'Time', timed: true,
        get: (t, s) => (t.length > 0 && s?.position >= 0 ? `${formatTime(s.position)} / ${formatTime(t.length)}` : '')},

    {id: 'player', label: 'Player name', description: 'e.g. “Spotify”, “VLC media player”', icon: 'applications-multimedia-symbolic', group: 'Source',
        get: (t, s) => s?.playerName ?? ''},
    {id: 'status', label: 'Playback status', description: 'Playing, Paused or Stopped', icon: 'media-playback-start-symbolic', group: 'Source',
        get: (t, s) => s?.status ?? ''},
    {id: 'file-name', label: 'File name', description: 'Name of the local file', icon: 'text-x-generic-symbolic', group: 'Source',
        get: t => t.fileName},
    {id: 'host', label: 'Website', description: 'Host of web media, e.g. youtube.com', icon: 'web-browser-symbolic', group: 'Source',
        get: t => t.host},
];

export const FIELD_MAP = new Map(FIELDS.map(f => [f.id, f]));

/** Pseudo-field for literal text. */
export const TEXT_FIELD = {id: 'text', label: 'Custom text', description: 'Literal text, such as a symbol or label', icon: 'insert-text-symbolic', group: 'Other'};

/** Sample tracks used for previews in the preferences window. */
export const SAMPLE_TRACKS = {
    music: {
        title: 'Get Lucky', artist: 'Daft Punk, Pharrell Williams', artists: ['Daft Punk', 'Pharrell Williams'],
        album: 'Random Access Memories', albumArtist: 'Daft Punk', year: '2013', trackNumber: 8, discNumber: 1,
        genre: 'Disco, Funk', composer: 'Thomas Bangalter, Guy-Manuel de Homem-Christo', length: 369_000_000,
        artUrl: '', url: '', host: '', fileName: '', show: '', season: null, episode: null, episodeTitle: '',
        station: '', trackId: '', kind: 'music', isAd: false, playerKey: 'spotify', link: '',
    },
    video: {
        title: 'Severance', artist: '', artists: [], album: '', albumArtist: '', year: '2022', trackNumber: null,
        discNumber: null, genre: '', composer: '', length: 3_240_000_000, artUrl: '', url: '',
        host: '', fileName: 'Severance.S02E05.1080p.WEB.mkv', show: 'Severance', season: 2, episode: 5,
        episodeTitle: 'Trojan’s Horse', station: '', trackId: '', kind: 'video', isAd: false, playerKey: 'vlc', link: '',
    },
};

export const SAMPLE_STATE = {
    music: {playerName: 'Spotify', status: 'Playing', position: 62_000_000},
    video: {playerName: 'VLC media player', status: 'Playing', position: 1_325_000_000},
};

import {eq, done} from './harness.js';
import {normalize, playerKey, cleanTitle, linkSiteName} from '../lib/metadata/adapters.js';

eq(playerKey('org.mpris.MediaPlayer2.firefox.instance_1_88'), 'firefox', 'firefox key');
eq(playerKey('org.mpris.MediaPlayer2.chromium.instance12345'), 'chromium', 'chromium key');
eq(playerKey('org.mpris.MediaPlayer2.vlc'), 'vlc', 'vlc key');

let t = normalize({
    'mpris:trackid': '/com/spotify/track/4uLU6hMCjMI75M1A2tKUQC',
    'xesam:title': 'Get Lucky', 'xesam:artist': ['Daft Punk', 'Pharrell Williams'],
    'xesam:album': 'Random Access Memories', 'mpris:artUrl': 'https://i.scdn.co/image/ab67',
    'mpris:length': 369000000,
}, {busName: 'org.mpris.MediaPlayer2.spotify'});
eq([t.kind, t.artist, t.title, t.isAd], ['music', 'Daft Punk, Pharrell Williams', 'Get Lucky', false], 'spotify track');

t = normalize({'mpris:trackid': 'spotify:ad:000000012c603a6600000020316a17a1', 'xesam:title': ''},
    {busName: 'org.mpris.MediaPlayer2.spotify'});
eq([t.isAd, t.title], [true, 'Advertisement'], 'spotify ad');

t = normalize({'xesam:url': 'file:///home/me/Videos/The.Matrix.1999.1080p.BluRay.x264.mkv',
    'xesam:title': 'The.Matrix.1999.1080p.BluRay.x264.mkv'}, {busName: 'org.mpris.MediaPlayer2.vlc'});
eq([t.kind, t.title, t.year, t.fileName], ['video', 'The Matrix', '1999', 'The.Matrix.1999.1080p.BluRay.x264.mkv'], 'vlc film');

t = normalize({'xesam:url': 'file:///tv/Severance.S02E05.1080p.WEB.mkv'}, {busName: 'org.mpris.MediaPlayer2.mpv'});
eq([t.kind, t.show, t.season, t.episode], ['video', 'Severance', 2, 5], 'mpv episode');

t = normalize({'xesam:url': 'file:///music/01%20-%20Massive%20Attack%20-%20Angel.flac'}, {busName: 'org.mpris.MediaPlayer2.vlc'});
eq([t.kind, t.artist, t.title, t.trackNumber], ['music', 'Massive Attack', 'Angel', 1], 'vlc untagged audio');

t = normalize({'xesam:url': 'http://stream.example.org/radio', 'xesam:title': 'Radio Paradise',
    'vlc:nowplaying': 'Bonobo - Kerala'}, {busName: 'org.mpris.MediaPlayer2.vlc'});
eq([t.kind, t.artist, t.title, t.station], ['stream', 'Bonobo', 'Kerala', 'Radio Paradise'], 'vlc stream');

t = normalize({'xesam:title': 'Tame Impala - The Less I Know The Better (Official Video)', 'xesam:artist': ['TameImpalaVEVO'],
    'xesam:url': 'https://www.youtube.com/watch?v=x'}, {busName: 'org.mpris.MediaPlayer2.chromium.instance42'});
eq([t.kind, t.artist, t.title, t.albumArtist], ['video', 'Tame Impala', 'The Less I Know The Better', 'TameImpalaVEVO'], 'youtube split + clean');

t = normalize({'xesam:title': 'Tame Impala - Borderline (Official Audio)', 'xesam:artist': ['x']},
    {busName: 'org.mpris.MediaPlayer2.firefox.instance_1_2'}, {browserSplitTitle: false, cleanTitles: false});
eq(t.title, 'Tame Impala - Borderline (Official Audio)', 'browser options off');

eq(cleanTitle('Song Name [Official Music Video] - YouTube'), 'Song Name', 'clean title');

// Links
eq(normalize({'mpris:trackid': '/com/spotify/track/4uLU6hMCjMI75M1A2tKUQC', 'xesam:title': 'x'},
    {busName: 'org.mpris.MediaPlayer2.spotify'}).link, 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', 'spotify link from trackid');
eq(normalize({'xesam:url': 'https://open.spotify.com/episode/0123456789abcdefghijkl', 'xesam:title': 'x'},
    {busName: 'org.mpris.MediaPlayer2.spotify'}).link, 'https://open.spotify.com/episode/0123456789abcdefghijkl', 'spotify episode link');
eq(normalize({'xesam:url': 'https://www.youtube.com/watch?v=abc', 'xesam:title': 'x'},
    {busName: 'org.mpris.MediaPlayer2.chromium.instance1'}).link, 'https://www.youtube.com/watch?v=abc', 'youtube link');
eq(normalize({'xesam:url': 'file:///v/a.mkv'}, {busName: 'org.mpris.MediaPlayer2.vlc'}).link, 'file:///v/a.mkv', 'file link');
eq(normalize({'xesam:url': 'http://stream.example.org/radio', 'vlc:nowplaying': 'A - B'},
    {busName: 'org.mpris.MediaPlayer2.vlc'}).link, '', 'no link for raw streams');
eq(normalize({'mpris:trackid': 'spotify:ad:0000', 'xesam:title': ''}, {busName: 'org.mpris.MediaPlayer2.spotify'}).link, '', 'no link for ads');
eq(linkSiteName('https://www.youtube.com/watch?v=x'), 'YouTube', 'site name');
eq(linkSiteName('https://example.org/a'), 'example.org', 'site name fallback');

done('adapters');

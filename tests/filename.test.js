import {eq, done} from './harness.js';
import {parseVideoName, parseAudioName, splitUrl, splitArtistTitle} from '../lib/metadata/filename.js';

let p = parseVideoName('The.Matrix.1999.1080p.BluRay.x264-GROUP.mkv');
eq([p.title, p.year], ['The Matrix', '1999'], 'film with dots');

p = parseVideoName('Blade Runner 2049 (2017) [2160p] [HDR].mkv');
eq([p.title, p.year], ['Blade Runner 2049', '2017'], 'film whose title contains a year');

p = parseVideoName('2001.A.Space.Odyssey.1968.REMASTERED.mkv');
eq([p.title, p.year], ['2001 A Space Odyssey', '1968'], 'film starting with a number');

p = parseVideoName('Severance.S02E05.Trojans.Horse.1080p.WEB.h264-ETHEL.mkv');
eq([p.show, p.season, p.episode, p.episodeTitle], ['Severance', 2, 5, 'Trojans Horse'], 'tv episode');

p = parseVideoName('[SubsPlease] frieren - 1x03 (1080p).mkv');
eq([p.show, p.season, p.episode], ['Frieren', 1, 3], 'tv 1x03 with group tag');

p = parseVideoName('home video.mp4');
eq([p.title, p.year], ['Home Video', ''], 'plain file name');

let a = parseAudioName('03 - Radiohead - Reckoner.flac');
eq([a.trackNumber, a.artist, a.title], [3, 'Radiohead', 'Reckoner'], 'audio file name');

a = parseAudioName('Untitled.mp3');
eq([a.artist, a.title], ['', 'Untitled'], 'audio title only');

let u = splitUrl('file:///home/me/Videos/The%20Matrix%20(1999).mkv');
eq([u.scheme, u.basename, u.ext], ['file', 'The Matrix (1999).mkv', 'mkv'], 'file url');

u = splitUrl('https://www.youtube.com/watch?v=abc');
eq([u.scheme, u.host, u.basename], ['https', 'www.youtube.com', 'watch'], 'http url');

eq(splitArtistTitle('Daft Punk – Get Lucky'), {artist: 'Daft Punk', title: 'Get Lucky'}, 'split en dash');
eq(splitArtistTitle('No-split-here'), null, 'no split without spaces');

done('filename');

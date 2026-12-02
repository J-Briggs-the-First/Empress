import {eq, done} from './harness.js';
import {formatLine, formatTwoLines, parseEntry, serializeEntry, truncate, usesTimedFields} from '../lib/format.js';
import {SAMPLE_TRACKS, SAMPLE_STATE, formatTime} from '../lib/metadata/fields.js';

const m = SAMPLE_TRACKS.music, v = SAMPLE_TRACKS.video;
eq(formatLine(['artist', 'title'], m, SAMPLE_STATE.music, ' — '), 'Daft Punk, Pharrell Williams — Get Lucky', 'artist — title');
eq(formatLine(['title', 'episode-code', 'year'], v, {}, ' · '), 'Severance · S02E05 · 2022', 'video default');

const yearParen = serializeEntry({id: 'year', prefix: ' (', suffix: ')', attach: true});
eq(formatLine(['title', yearParen], v, {}, ' — '), 'Severance (2022)', 'attached year');
eq(formatLine(['title', yearParen], {...v, year: ''}, {}, ' — '), 'Severance', 'empty attached year drops cleanly');
eq(formatLine(['album', 'title'], {...m, album: ''}, {}, ' — '), 'Get Lucky', 'no dangling separator');
eq(formatLine([serializeEntry({id: 'text', text: '♪'}), 'title'], m, {}, ' '), '♪ Get Lucky', 'text item');
eq(formatLine([serializeEntry({id: 'text', text: '♪'}), 'album'], {...m, album: ''}, {}, ' '), '', 'text alone hidden');
eq(formatTwoLines(['title', 'artist', 'album'], m, {}, ' · '), ['Get Lucky', 'Daft Punk, Pharrell Williams · Random Access Memories'], 'two lines');
eq(parseEntry('{"id":"year","prefix":"("}'), {id: 'year', prefix: '('}, 'parse json entry');
eq(parseEntry('{bad json'), {id: ''}, 'bad json entry');
eq(serializeEntry({id: 'artist'}), 'artist', 'serialize plain');
eq(truncate('abcdefghij', 5), 'abcd…', 'truncate');
eq(usesTimedFields(['title', 'elapsed']), true, 'timed fields');
eq(formatTime(3_725_000_000), '1:02:05', 'format hours');
eq(formatLine(['progress'], m, SAMPLE_STATE.music, ''), '1:02 / 6:09', 'progress');

done('format');

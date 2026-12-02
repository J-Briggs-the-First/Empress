#!/usr/bin/env -S gjs -m
// A fake MPRIS player for testing Empress without real media.
//
//   gjs -m tests/mock-player.js spotify            # Artist — Title, with https artwork
//   gjs -m tests/mock-player.js vlc-movie          # untagged film file
//   gjs -m tests/mock-player.js vlc-episode        # TV episode file
//   gjs -m tests/mock-player.js youtube            # browser media
//   gjs -m tests/mock-player.js radio              # VLC internet radio stream
//
// Add "paused" as a second argument to start paused. Ctrl+C to quit.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const PRESETS = {
    'spotify': {
        bus: 'spotify', identity: 'Spotify', desktop: 'spotify',
        metadata: {
            'mpris:trackid': ['o', '/com/spotify/track/69kOkLUCkxIZYexIgSG8rq'],
            'xesam:title': ['s', 'Get Lucky (feat. Pharrell Williams and Nile Rodgers)'],
            'xesam:artist': ['as', ['Daft Punk']],
            'xesam:album': ['s', 'Random Access Memories'],
            'xesam:albumArtist': ['as', ['Daft Punk']],
            'xesam:trackNumber': ['i', 8],
            'mpris:length': ['x', 369000000],
            'mpris:artUrl': ['s', 'https://i.scdn.co/image/ab67616d0000b2739b9b36b0e22870b9f542d937'],
        },
    },
    'vlc-movie': {
        bus: 'vlc', identity: 'VLC media player', desktop: 'vlc',
        metadata: {
            'mpris:trackid': ['o', '/org/videolan/vlc/playlist/3'],
            'xesam:url': ['s', 'file:///home/user/Videos/The.Matrix.1999.1080p.BluRay.x264-GROUP.mkv'],
            'xesam:title': ['s', 'The.Matrix.1999.1080p.BluRay.x264-GROUP.mkv'],
            'mpris:length': ['x', 8160000000],
        },
    },
    'vlc-episode': {
        bus: 'vlc', identity: 'VLC media player', desktop: 'vlc',
        metadata: {
            'mpris:trackid': ['o', '/org/videolan/vlc/playlist/4'],
            'xesam:url': ['s', 'file:///home/user/TV/Severance.S02E05.Trojans.Horse.1080p.WEB.h264.mkv'],
            'mpris:length': ['x', 3240000000],
        },
    },
    'youtube': {
        bus: 'chromium.instance4242', identity: 'Chromium', desktop: 'chromium-browser',
        metadata: {
            'mpris:trackid': ['o', '/org/chromium/MediaPlayer2/TrackList/Track1'],
            'xesam:title': ['s', 'Tame Impala - The Less I Know The Better (Official Video)'],
            'xesam:artist': ['as', ['TameImpalaVEVO']],
            'xesam:url': ['s', 'https://www.youtube.com/watch?v=sBzrzS1Ag_g'],
            'mpris:length': ['x', 216000000],
        },
    },
    'radio': {
        bus: 'vlc', identity: 'VLC media player', desktop: 'vlc',
        metadata: {
            'mpris:trackid': ['o', '/org/videolan/vlc/playlist/9'],
            'xesam:url': ['s', 'http://stream.radioparadise.com/aac-320'],
            'xesam:title': ['s', 'Radio Paradise Main Mix'],
            'vlc:nowplaying': ['s', 'Bonobo - Kerala'],
        },
    },
};

const IFACES = `
<node>
  <interface name="org.mpris.MediaPlayer2">
    <method name="Raise"/><method name="Quit"/>
    <property name="CanRaise" type="b" access="read"/>
    <property name="CanQuit" type="b" access="read"/>
    <property name="HasTrackList" type="b" access="read"/>
    <property name="Identity" type="s" access="read"/>
    <property name="DesktopEntry" type="s" access="read"/>
    <property name="SupportedUriSchemes" type="as" access="read"/>
    <property name="SupportedMimeTypes" type="as" access="read"/>
  </interface>
  <interface name="org.mpris.MediaPlayer2.Player">
    <method name="Next"/><method name="Previous"/><method name="Pause"/>
    <method name="PlayPause"/><method name="Stop"/><method name="Play"/>
    <method name="Seek"><arg direction="in" type="x"/></method>
    <method name="SetPosition"><arg direction="in" type="o"/><arg direction="in" type="x"/></method>
    <method name="OpenUri"><arg direction="in" type="s"/></method>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="LoopStatus" type="s" access="readwrite"/>
    <property name="Rate" type="d" access="readwrite"/>
    <property name="Shuffle" type="b" access="readwrite"/>
    <property name="Metadata" type="a{sv}" access="read"/>
    <property name="Volume" type="d" access="readwrite"/>
    <property name="Position" type="x" access="read"/>
    <property name="MinimumRate" type="d" access="read"/>
    <property name="MaximumRate" type="d" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/>
    <property name="CanPause" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
    <property name="CanControl" type="b" access="read"/>
    <signal name="Seeked"><arg type="x"/></signal>
  </interface>
</node>`;

const presetName = ARGV[0] ?? 'spotify';
const preset = PRESETS[presetName];
if (!preset) {
    printerr(`Unknown preset "${presetName}". Choose one of: ${Object.keys(PRESETS).join(', ')}`);
    System.exit(2);
}

// Optional local artwork, e.g. EMPRESS_MOCK_ART=/path/cover.png
const mockArt = GLib.getenv('EMPRESS_MOCK_ART');
if (mockArt)
    preset.metadata['mpris:artUrl'] = ['s', Gio.File.new_for_path(mockArt).get_uri()];

const state = {
    status: ARGV[1] === 'paused' ? 'Paused' : 'Playing',
    position: 62_000_000,
    since: GLib.get_monotonic_time(),
    shuffle: false,
    loop: 'None',
    volume: 0.8,
};

function position() {
    return state.status === 'Playing' ? state.position + (GLib.get_monotonic_time() - state.since) : state.position;
}

function metadataVariant() {
    const dict = {};
    for (const [k, [type, value]] of Object.entries(preset.metadata))
        dict[k] = new GLib.Variant(type, value);
    return new GLib.Variant('a{sv}', dict);
}

const root = {
    Raise() {}, Quit() {
        loop.quit();
    },
    get CanRaise() {
        return true;
    },
    get CanQuit() {
        return true;
    },
    get HasTrackList() {
        return false;
    },
    get Identity() {
        return preset.identity;
    },
    get DesktopEntry() {
        return preset.desktop;
    },
    get SupportedUriSchemes() {
        return [];
    },
    get SupportedMimeTypes() {
        return [];
    },
};

let playerImpl;
function setStatus(s) {
    state.position = position();
    state.since = GLib.get_monotonic_time();
    state.status = s;
    playerImpl.emit_property_changed('PlaybackStatus', new GLib.Variant('s', s));
    print(`status → ${s}`);
}

const player = {
    Next() {
        print('Next');
    },
    Previous() {
        print('Previous');
    },
    Pause() {
        setStatus('Paused');
    },
    Play() {
        setStatus('Playing');
    },
    PlayPause() {
        setStatus(state.status === 'Playing' ? 'Paused' : 'Playing');
    },
    Stop() {
        setStatus('Stopped');
    },
    Seek(offset) {
        state.position = Math.max(0, position() + offset);
        state.since = GLib.get_monotonic_time();
    },
    SetPosition(_id, pos) {
        state.position = pos;
        state.since = GLib.get_monotonic_time();
        playerImpl.emit_signal('Seeked', new GLib.Variant('(x)', [pos]));
    },
    OpenUri() {},
    get PlaybackStatus() {
        return state.status;
    },
    get LoopStatus() {
        return state.loop;
    },
    set LoopStatus(v) {
        state.loop = v;
        playerImpl.emit_property_changed('LoopStatus', new GLib.Variant('s', v));
    },
    get Rate() {
        return 1.0;
    },
    set Rate(_v) {},
    get Shuffle() {
        return state.shuffle;
    },
    set Shuffle(v) {
        state.shuffle = v;
        playerImpl.emit_property_changed('Shuffle', new GLib.Variant('b', v));
    },
    get Metadata() {
        return metadataVariant().deepUnpack();
    },
    get Volume() {
        return state.volume;
    },
    set Volume(v) {
        state.volume = v;
        print(`volume → ${v.toFixed(2)}`);
    },
    get Position() {
        return position();
    },
    get MinimumRate() {
        return 1.0;
    },
    get MaximumRate() {
        return 1.0;
    },
    get CanGoNext() {
        return true;
    },
    get CanGoPrevious() {
        return true;
    },
    get CanPlay() {
        return true;
    },
    get CanPause() {
        return true;
    },
    get CanSeek() {
        return true;
    },
    get CanControl() {
        return true;
    },
};

const info = Gio.DBusNodeInfo.new_for_xml(IFACES);
const rootImpl = Gio.DBusExportedObject.wrapJSObject(info.interfaces[0], root);
playerImpl = Gio.DBusExportedObject.wrapJSObject(info.interfaces[1], player);
rootImpl.export(Gio.DBus.session, '/org/mpris/MediaPlayer2');
playerImpl.export(Gio.DBus.session, '/org/mpris/MediaPlayer2');

const busName = `org.mpris.MediaPlayer2.${preset.bus}`;
Gio.bus_own_name_on_connection(Gio.DBus.session, busName, Gio.BusNameOwnerFlags.NONE,
    () => print(`Owning ${busName} (${presetName}, ${state.status})`), () => {
        printerr(`Could not own ${busName}`);
        loop.quit();
    });

const loop = new GLib.MainLoop(null, false);
loop.run();

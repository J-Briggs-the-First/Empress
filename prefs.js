// SPDX-License-Identifier: GPL-3.0-or-later
// Empress preferences (libadwaita).
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {SAMPLE_STATE, SAMPLE_TRACKS} from './lib/metadata/fields.js';
import {BROWSERS, playerKey} from './lib/metadata/adapters.js';
import {formatLine, formatTwoLines, truncate} from './lib/format.js';
import {fmt} from './lib/prefs/widgets.js';
import {
    FieldListGroup, ReorderableListGroup, comboRow, flatIconButton, setPopupBuilder, spinRow, switchRow,
} from './lib/prefs/widgets.js';

const COMMON_PLAYERS = [
    ['spotify', 'Spotify'], ['vlc', 'VLC media player'], ['mpv', 'mpv'], ['rhythmbox', 'Rhythmbox'],
    ['firefox', 'Firefox'], ['chromium', 'Chromium'], ['chrome', 'Google Chrome'], ['brave', 'Brave'],
    ['microsoft-edge', 'Microsoft Edge'], ['celluloid', 'Celluloid'], ['totem', 'Videos (Totem)'],
    ['strawberry', 'Strawberry'], ['elisa', 'Elisa'], ['lollypop', 'Lollypop'], ['audacious', 'Audacious'],
    ['amberol', 'Amberol'], ['quodlibet', 'Quod Libet'], ['clementine', 'Clementine'], ['shortwave', 'Shortwave'],
    ['kodi', 'Kodi'], ['cider', 'Cider'], ['tidal-hifi', 'TIDAL Hi-Fi'], ['haruna', 'Haruna'], ['smplayer', 'SMPlayer'],
];

const SEPARATORS = [
    [' — ', 'Em dash  —'], [' – ', 'En dash  –'], [' · ', 'Middle dot  ·'], [' • ', 'Bullet  •'],
    [' | ', 'Vertical bar  |'], [' / ', 'Slash  /'], [' - ', 'Hyphen  -'], ['  ', 'Wide space'],
];

const CLICK_ACTIONS = () => [
    ['popup', _('Open the popup')], ['play-pause', _('Play / pause')], ['toggle-rich', _('Toggle expanded view')],
    ['raise', _('Show the player window')], ['next', _('Next track')], ['previous', _('Previous track')],
    ['none', _('Do nothing')],
];

const CSS = `
.empress-preview {
  background-color: #1b1b1b;
  color: #ffffff;
  border-radius: 10px;
  padding: 7px 14px;
}
.empress-preview-line1 { font-size: 10.5pt; }
.empress-preview-two .empress-preview-line1 { font-size: 9pt; }
.empress-preview-two .empress-preview-line2 { font-size: 7.75pt; color: alpha(#ffffff, 0.72); }
.empress-preview-art {
  background-color: alpha(#ffffff, 0.12);
  border-radius: 4px;
  color: alpha(#ffffff, 0.7);
}
.empress-preview-caption { margin-bottom: 4px; }
row.empress-drop-target { background-color: alpha(@accent_bg_color, 0.18); }
row.empress-dragging { opacity: 0.5; }
`;

/** List MPRIS players currently on the bus: [{key, busName, identity}] */
function detectPlayers() {
    return new Promise(resolve => {
        Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'ListNames', null, new GLib.VariantType('(as)'), Gio.DBusCallFlags.NONE, 2000, null, async (conn, res) => {
                let names = [];
                try {
                    [names] = conn.call_finish(res).deepUnpack();
                } catch {
                    resolve([]);
                    return;
                }
                const mpris = names.filter(n => n.startsWith('org.mpris.MediaPlayer2.'));
                const players = await Promise.all(mpris.map(busName => new Promise(done => {
                    Gio.DBus.session.call(busName, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties',
                        'Get', new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2', 'Identity']), null,
                        Gio.DBusCallFlags.NONE, 1000, null, (c, r) => {
                            let identity = '';
                            try {
                                identity = c.call_finish(r).deepUnpack()[0].unpack();
                            } catch {}
                            done({busName, key: playerKey(busName), identity: identity || playerKey(busName)});
                        });
                })));
                resolve(players);
            });
    });
}

export default class EmpressPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings; // keep alive with the window
        window.set_default_size(940, 860);
        window.search_enabled = true;

        const display = Gdk.Display.get_default();
        const provider = new Gtk.CssProvider();
        if (provider.load_from_string)
            provider.load_from_string(CSS);
        else
            provider.load_from_data(CSS, -1);
        Gtk.StyleContext.add_provider_for_display(display, provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
        Gtk.IconTheme.get_for_display(display).add_search_path(`${this.path}/icons`);

        this._detected = [];
        detectPlayers().then(p => {
            this._detected = p;
            this._onDetected?.forEach(fn => fn(p));
        });
        this._onDetected = [];

        window.add(this._generalPage(settings));
        window.add(this._layoutPage(settings, 'music'));
        window.add(this._layoutPage(settings, 'video'));
        window.add(this._playersPage(settings, window));
        window.add(this._appearancePage(settings));
        window.add(this._advancedPage(settings, window));
    }

    // --- General ------------------------------------------------------------------------

    _generalPage(settings) {
        const page = new Adw.PreferencesPage({title: _('General'), icon_name: 'preferences-system-symbolic'});

        const position = new Adw.PreferencesGroup({
            title: _('Position'),
            description: _('Where Empress appears in the top bar.'),
        });
        position.add(comboRow(settings, 'panel-box', _('Section'), '', [
            ['left', _('Left')], ['center', _('Center')], ['right', _('Right')],
        ]));
        const auto = new Adw.SwitchRow({
            title: _('Automatic placement'),
            subtitle: _('Left section: right after Activities'),
            active: settings.get_int('panel-position') < 0,
        });
        // Not bound directly: -1 means "automatic", which the spin button cannot show.
        const index = Adw.SpinRow.new_with_range(0, 50, 1);
        index.title = _('Position in section');
        index.subtitle = _('0 is the far edge of the section');
        index.value = Math.max(0, settings.get_int('panel-position'));
        index.sensitive = !auto.active;
        auto.connect('notify::active', () => {
            index.sensitive = !auto.active;
            settings.set_int('panel-position', auto.active ? -1 : Math.round(index.value));
        });
        index.connect('notify::value', () => {
            if (!auto.active)
                settings.set_int('panel-position', Math.round(index.value));
        });
        position.add(auto);
        position.add(index);
        page.add(position);

        const visibility = new Adw.PreferencesGroup({title: _('Visibility')});
        visibility.add(switchRow(settings, 'hide-when-idle', _('Hide when nothing is playing'),
            _('Otherwise a small icon remains in the top bar')));
        visibility.add(comboRow(settings, 'paused-behaviour', _('When paused'), '', [
            ['show', _('Show normally')], ['dim', _('Dim')], ['hide', _('Hide')],
        ]));
        visibility.add(spinRow(settings, 'hide-paused-after', _('Hide after pausing for'),
            _('Seconds; 0 keeps it visible'), 0, 3600, 5));
        visibility.add(switchRow(settings, 'show-status-icon', _('Playback indicator'),
            _('Show a play or pause symbol next to the text')));
        page.add(visibility);

        const text = new Adw.PreferencesGroup({title: _('Long titles')});
        text.add(spinRow(settings, 'max-width-chars', _('Maximum length'), _('In characters'), 8, 200));
        text.add(comboRow(settings, 'overflow-mode', _('Overflow'), '', [
            ['ellipsize', _('Truncate with ellipsis')], ['marquee', _('Scroll back and forth')],
        ]));
        const speed = spinRow(settings, 'marquee-speed', _('Scrolling speed'), _('Pixels per second'), 5, 200, 5);
        const syncSpeed = () => (speed.sensitive = settings.get_string('overflow-mode') === 'marquee');
        settings.connect('changed::overflow-mode', syncSpeed);
        syncSpeed();
        text.add(speed);
        page.add(text);

        const buttons = new Adw.PreferencesGroup({title: _('Top bar buttons')});
        buttons.add(switchRow(settings, 'show-control-previous', _('Previous')));
        buttons.add(switchRow(settings, 'show-control-play-pause', _('Play / pause')));
        buttons.add(switchRow(settings, 'show-control-next', _('Next')));
        buttons.add(switchRow(settings, 'show-rich-toggle', _('Expanded view toggle'),
            _('Switch between text only and artwork with details')));
        page.add(buttons);

        const mouse = new Adw.PreferencesGroup({title: _('Mouse')});
        mouse.add(comboRow(settings, 'left-click-action', _('Left click'), '', CLICK_ACTIONS()));
        mouse.add(comboRow(settings, 'middle-click-action', _('Middle click'), '', CLICK_ACTIONS()));
        mouse.add(comboRow(settings, 'right-click-action', _('Right click'), '', CLICK_ACTIONS()));
        mouse.add(comboRow(settings, 'scroll-action', _('Scroll wheel'), '', [
            ['none', _('Do nothing')], ['volume', _('Change player volume')], ['track', _('Change track')],
        ]));
        page.add(mouse);
        return page;
    }

    // --- Music / Video layouts ------------------------------------------------------------

    _layoutPage(settings, kind) {
        const isMusic = kind === 'music';
        const page = new Adw.PreferencesPage({
            title: isMusic ? _('Music') : _('Video'),
            icon_name: isMusic ? 'audio-x-generic-symbolic' : 'video-x-generic-symbolic',
        });

        page.add(this._previewGroup(settings, kind));

        page.add(new FieldListGroup({
            settings,
            key: `panel-fields-${kind}`,
            title: _('Top bar'),
            description: isMusic
                ? _('Fields shown in the top bar for songs, podcasts and radio. Drag rows or use the arrows to reorder.')
                : _('Fields shown in the top bar for films, episodes and web videos. Drag rows or use the arrows to reorder.'),
        }));
        page.add(new FieldListGroup({
            settings,
            key: `detail-fields-${kind}`,
            title: _('Expanded view and popup'),
            description: _('Shown next to the artwork and in the popup. The first field is the headline; the rest follow below it.'),
        }));
        return page;
    }

    _previewGroup(settings, kind) {
        const group = new Adw.PreferencesGroup({title: _('Preview')});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 10});

        const makeBar = caption => {
            const wrap = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
            wrap.append(new Gtk.Label({label: caption, xalign: 0, css_classes: ['caption', 'dim-label', 'empress-preview-caption']}));
            const bar = new Gtk.Box({spacing: 8, css_classes: ['empress-preview'], halign: Gtk.Align.START});
            wrap.append(bar);
            return [wrap, bar];
        };

        const [compactWrap, compactBar] = makeBar(_('Top bar'));
        const compactLabel = new Gtk.Label({css_classes: ['empress-preview-line1'], ellipsize: Pango.EllipsizeMode.NONE});
        compactBar.append(compactLabel);

        const [richWrap, richBar] = makeBar(_('Expanded view'));
        const art = new Gtk.Image({
            icon_name: kind === 'music' ? 'audio-x-generic-symbolic' : 'video-x-generic-symbolic',
            css_classes: ['empress-preview-art'], pixel_size: 16, valign: Gtk.Align.CENTER,
        });
        const lines = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, valign: Gtk.Align.CENTER});
        const line1 = new Gtk.Label({xalign: 0, css_classes: ['empress-preview-line1']});
        const line2 = new Gtk.Label({xalign: 0, css_classes: ['empress-preview-line2']});
        lines.append(line1);
        lines.append(line2);
        richBar.append(art);
        richBar.append(lines);

        box.append(compactWrap);
        box.append(richWrap);
        group.add(box);

        const update = () => {
            const track = SAMPLE_TRACKS[kind];
            const state = SAMPLE_STATE[kind];
            const sep = settings.get_string('separator');
            const max = settings.get_int('max-width-chars');
            compactLabel.label = truncate(formatLine(settings.get_strv(`panel-fields-${kind}`), track, state, sep) || track.title, max);

            const detail = settings.get_strv(`detail-fields-${kind}`);
            const size = settings.get_int('art-size');
            art.set_size_request(size, size);
            if (settings.get_int('rich-lines') === 2) {
                const [a, b] = formatTwoLines(detail, track, state, sep);
                const headline = truncate(a || track.title, max);
                if (settings.get_boolean('title-bold'))
                    line1.set_markup(`<b>${GLib.markup_escape_text(headline, -1)}</b>`);
                else
                    line1.set_text(headline);
                line2.set_text(truncate(b, max));
                line2.visible = Boolean(b);
                richBar.add_css_class('empress-preview-two');
            } else {
                line1.set_text(truncate(formatLine(detail, track, state, sep) || track.title, max));
                line2.visible = false;
                richBar.remove_css_class('empress-preview-two');
            }
        };
        const keys = [`panel-fields-${kind}`, `detail-fields-${kind}`, 'separator', 'max-width-chars',
            'rich-lines', 'art-size', 'title-bold'];
        keys.forEach(k => settings.connect(`changed::${k}`, update));
        update();
        return group;
    }

    // --- Players ----------------------------------------------------------------------------

    _playersPage(settings, window) {
        const page = new Adw.PreferencesPage({title: _('Players'), icon_name: 'multimedia-player-symbolic'});

        const playerItems = exclude => () => {
            const seen = new Set();
            const items = [];
            for (const p of this._detected) {
                if (seen.has(p.key))
                    continue;
                seen.add(p.key);
                items.push({label: p.identity, description: fmt(_('Running now · %s'), p.key), value: p.key,
                    icon: 'media-playback-start-symbolic', disabled: exclude().includes(p.key)});
            }
            for (const [key, label] of COMMON_PLAYERS) {
                if (seen.has(key))
                    continue;
                items.push({label, description: key, value: key, disabled: exclude().includes(key)});
            }
            return items;
        };

        // Selection
        const selection = new Adw.PreferencesGroup({
            title: _('Which player to show'),
            description: _('When several players are open, Empress shows one of them. You can always switch from the popup.'),
        });
        selection.add(switchRow(settings, 'pause-others', _('One player at a time'),
            _('When a player starts, pause any other player that is playing')));
        selection.add(comboRow(settings, 'selection-mode', _('Mode'), '', [
            ['auto', _('Most recently played')], ['preferred', _('Preferred order')], ['pinned', _('One player only')],
        ]));
        const pinned = new Adw.EntryRow({title: _('Pinned player'), show_apply_button: true});
        pinned.text = settings.get_string('pinned-player');
        pinned.connect('apply', () => settings.set_string('pinned-player', pinned.text.trim().toLowerCase()));
        const pick = new Gtk.MenuButton({icon_name: 'view-more-symbolic', css_classes: ['flat'], valign: Gtk.Align.CENTER,
            tooltip_text: _('Choose a player')});
        setPopupBuilder(pick, () => {
            const pop = new Gtk.Popover({position: Gtk.PositionType.BOTTOM});
            const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list'],
                margin_top: 6, margin_bottom: 6, margin_start: 6, margin_end: 6, width_request: 320});
            for (const item of playerItems(() => [])()) {
                const row = new Adw.ActionRow({title: item.label, subtitle: item.description, activatable: true, use_markup: false});
                row.connect('activated', () => {
                    pop.popdown();
                    pinned.text = item.value;
                    settings.set_string('pinned-player', item.value);
                });
                list.append(row);
            }
            pop.set_child(new Gtk.ScrolledWindow({child: list, propagate_natural_height: true, max_content_height: 360,
                propagate_natural_width: true, hscrollbar_policy: Gtk.PolicyType.NEVER}));
            return pop;
        });
        pinned.add_suffix(pick);
        selection.add(pinned);
        page.add(selection);

        const preferred = new ReorderableListGroup({
            settings, key: 'preferred-players',
            title: _('Preferred order'),
            description: _('Used in “Preferred order” mode. A playing player always wins over a paused one.'),
            emptyText: _('No players — add one with +'),
            addItems: playerItems(() => settings.get_strv('preferred-players')),
            customPrompt: _('Other player name'),
        });
        page.add(preferred);

        const syncMode = () => {
            const mode = settings.get_string('selection-mode');
            pinned.sensitive = mode === 'pinned';
            preferred.sensitive = mode === 'preferred';
        };
        settings.connect('changed::selection-mode', syncMode);
        syncMode();

        page.add(new ReorderableListGroup({
            settings, key: 'ignored-players',
            title: _('Ignored players'),
            description: _('These players are never shown, for example a browser playing background audio.'),
            reorderable: false,
            emptyText: _('No ignored players'),
            addItems: () => {
                const ignored = settings.get_strv('ignored-players');
                return playerItems(() => ignored)().concat(
                    BROWSERS.filter(b => !COMMON_PLAYERS.some(([k]) => k === b))
                        .map(b => ({label: b, description: _('Web browser'), value: b, disabled: ignored.includes(b)})));
            },
            customPrompt: _('Other player name'),
        }));

        const handling = new Adw.PreferencesGroup({title: _('Media handling')});
        handling.add(switchRow(settings, 'parse-filenames', _('Tidy file names'),
            _('“The.Matrix.1999.1080p.mkv” becomes “The Matrix — 1999” when a file has no tags')));
        handling.add(switchRow(settings, 'browser-split-title', _('Split browser titles'),
            _('“Artist - Song” in YouTube and other sites becomes separate artist and title')));
        handling.add(switchRow(settings, 'clean-titles', _('Clean up titles'),
            _('Remove “(Official Video)”, “[Lyrics]”, “- YouTube” and similar')));
        handling.add(comboRow(settings, 'spotify-ads', _('Spotify advertisements'), '', [
            ['label', _('Show as “Advertisement”')], ['hide', _('Hide Empress during ads')],
        ]));
        page.add(handling);

        // Running now
        const running = new Adw.PreferencesGroup({title: _('Running now')});
        const refresh = flatIconButton('view-refresh-symbolic', _('Refresh'));
        running.set_header_suffix(refresh);
        let runningRows = [];
        const fill = players => {
            runningRows.forEach(r => running.remove(r));
            runningRows = [];
            if (players.length === 0) {
                const r = new Adw.ActionRow({title: _('No media players detected'), css_classes: ['dim-label']});
                running.add(r);
                runningRows.push(r);
                return;
            }
            for (const p of players) {
                const r = new Adw.ActionRow({title: p.identity, subtitle: p.busName, use_markup: false, subtitle_selectable: true});
                r.add_prefix(new Gtk.Image({icon_name: 'audio-speakers-symbolic'}));
                const ignore = flatIconButton('action-unavailable-symbolic', _('Ignore this player'), () => {
                    const list = settings.get_strv('ignored-players');
                    if (!list.includes(p.key)) {
                        list.push(p.key);
                        settings.set_strv('ignored-players', list);
                        window.add_toast(new Adw.Toast({title: fmt(_('“%s” will be ignored'), p.identity), timeout: 3}));
                    }
                });
                r.add_suffix(ignore);
                running.add(r);
                runningRows.push(r);
            }
        };
        this._onDetected.push(fill);
        refresh.connect('clicked', () => detectPlayers().then(p => {
            this._detected = p;
            fill(p);
        }));
        page.add(running);
        return page;
    }

    // --- Appearance ------------------------------------------------------------------------

    _appearancePage(settings) {
        const page = new Adw.PreferencesPage({title: _('Appearance'), icon_name: 'preferences-desktop-appearance-symbolic'});

        // Separator
        const sepGroup = new Adw.PreferencesGroup({title: _('Separator'), description: _('Placed between fields.')});
        const options = [...SEPARATORS.map(([v, l]) => [v, l]), ['__custom__', _('Custom…')]];
        const sepCombo = new Adw.ComboRow({title: _('Style'), model: Gtk.StringList.new(options.map(o => o[1]))});
        const custom = new Adw.EntryRow({title: _('Custom separator'), show_apply_button: true});
        const syncSep = () => {
            const value = settings.get_string('separator');
            const i = SEPARATORS.findIndex(([v]) => v === value);
            sepCombo.selected = i >= 0 ? i : options.length - 1;
            custom.visible = i < 0;
            if (i < 0 && custom.text !== value)
                custom.text = value;
        };
        sepCombo.connect('notify::selected', () => {
            const choice = options[sepCombo.selected][0];
            if (choice === '__custom__') {
                custom.visible = true;
                if (!custom.text)
                    custom.text = settings.get_string('separator');
                return;
            }
            if (choice !== settings.get_string('separator'))
                settings.set_string('separator', choice);
        });
        custom.connect('apply', () => settings.set_string('separator', custom.text));
        settings.connect('changed::separator', syncSep);
        syncSep();
        sepGroup.add(sepCombo);
        sepGroup.add(custom);
        page.add(sepGroup);

        // Expanded view
        const rich = new Adw.PreferencesGroup({
            title: _('Expanded view'),
            description: _('Artwork, posters and extra details in the top bar. Switch views with a right-click or the eye button in the top bar.'),
        });
        const linesRow = new Adw.ComboRow({title: _('Text layout'), model: Gtk.StringList.new([_('One line'), _('Two lines')])});
        linesRow.selected = settings.get_int('rich-lines') - 1;
        linesRow.connect('notify::selected', () => settings.set_int('rich-lines', linesRow.selected + 1));
        settings.connect('changed::rich-lines', () => (linesRow.selected = settings.get_int('rich-lines') - 1));
        rich.add(linesRow);
        rich.add(switchRow(settings, 'title-bold', _('Bold headline'), _('In the two-line layout')));
        rich.add(spinRow(settings, 'art-size', _('Artwork size'), _('Pixels, in the top bar'), 14, 40));
        rich.add(spinRow(settings, 'art-radius', _('Artwork corner radius'), _('Pixels'), 0, 20));
        rich.add(spinRow(settings, 'popup-art-size', _('Popup artwork size'), _('Pixels'), 64, 400, 8));
        page.add(rich);

        // Text
        const textGroup = new Adw.PreferencesGroup({title: _('Text')});
        const fontExpander = new Adw.ExpanderRow({
            title: _('Custom font'),
            subtitle: _('Otherwise the system interface font is used'),
            show_enable_switch: true,
        });
        settings.bind('use-custom-font', fontExpander, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);
        const fontRow = new Adw.ActionRow({title: _('Font')});
        const fontButton = new Gtk.FontDialogButton({
            dialog: new Gtk.FontDialog({title: _('Choose a font')}),
            valign: Gtk.Align.CENTER,
            use_font: true,
            use_size: true,
        });
        fontButton.font_desc = Pango.FontDescription.from_string(settings.get_string('custom-font'));
        fontButton.connect('notify::font-desc', () => {
            const desc = fontButton.font_desc?.to_string();
            if (desc && desc !== settings.get_string('custom-font'))
                settings.set_string('custom-font', desc);
        });
        fontRow.add_suffix(fontButton);
        fontExpander.add_row(fontRow);
        textGroup.add(fontExpander);

        const colorExpander = new Adw.ExpanderRow({title: _('Custom text colour'), show_enable_switch: true});
        settings.bind('use-custom-color', colorExpander, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);
        const colorRow = new Adw.ActionRow({title: _('Colour')});
        const colorButton = new Gtk.ColorDialogButton({
            dialog: new Gtk.ColorDialog({title: _('Choose a colour'), with_alpha: true}),
            valign: Gtk.Align.CENTER,
        });
        const rgba = new Gdk.RGBA();
        if (rgba.parse(settings.get_string('custom-color')))
            colorButton.rgba = rgba;
        colorButton.connect('notify::rgba', () => settings.set_string('custom-color', colorButton.rgba.to_string()));
        colorRow.add_suffix(colorButton);
        colorExpander.add_row(colorRow);
        textGroup.add(colorExpander);
        page.add(textGroup);

        const layout = new Adw.PreferencesGroup({title: _('Layout')});
        layout.add(spinRow(settings, 'item-spacing', _('Spacing'), _('Pixels between artwork, text and buttons'), 0, 24));
        layout.add(switchRow(settings, 'show-player-icon', _('Player icon'), _('Show the application icon, e.g. Spotify or VLC')));
        page.add(layout);
        return page;
    }

    // --- Advanced ------------------------------------------------------------------------------

    _advancedPage(settings, window) {
        const page = new Adw.PreferencesPage({title: _('Advanced'), icon_name: 'emblem-system-symbolic'});

        const tmdb = new Adw.PreferencesGroup({
            title: _('Online posters'),
            description: _('Look up film and TV posters on The Movie Database when a local video has no artwork. ' +
                'Only the cleaned-up title and year are sent, and results are cached. Off by default.'),
        });
        tmdb.add(switchRow(settings, 'tmdb-enabled', _('Look up posters on TMDB')));
        const key = new Adw.PasswordEntryRow({title: _('API key or read access token')});
        settings.bind('tmdb-api-key', key, 'text', Gio.SettingsBindFlags.DEFAULT);
        tmdb.add(key);
        const link = new Adw.ActionRow({
            title: _('Get a free TMDB API key'),
            subtitle: _('This product uses the TMDB API but is not endorsed or certified by TMDB.'),
            activatable: true,
        });
        link.add_suffix(new Gtk.Image({icon_name: 'adw-external-link-symbolic'}));
        link.connect('activated', () =>
            new Gtk.UriLauncher({uri: 'https://www.themoviedb.org/settings/api'}).launch(window, null, null));
        tmdb.add(link);
        const syncTmdb = () => (key.sensitive = settings.get_boolean('tmdb-enabled'));
        settings.connect('changed::tmdb-enabled', syncTmdb);
        syncTmdb();
        page.add(tmdb);

        const cache = new Adw.PreferencesGroup({title: _('Artwork cache')});
        cache.add(spinRow(settings, 'art-cache-max-mb', _('Maximum size'), _('Megabytes; oldest artwork is removed first'), 5, 1000, 5));
        const clearRow = new Adw.ActionRow({title: _('Clear cache'), subtitle: cacheSummary()});
        const clear = new Gtk.Button({label: _('Clear'), valign: Gtk.Align.CENTER, css_classes: ['destructive-action']});
        clear.connect('clicked', () => {
            clearCache();
            clearRow.subtitle = cacheSummary();
            window.add_toast(new Adw.Toast({title: _('Artwork cache cleared'), timeout: 2}));
        });
        clearRow.add_suffix(clear);
        cache.add(clearRow);
        page.add(cache);

        const diag = new Adw.PreferencesGroup({title: _('Diagnostics')});
        diag.add(switchRow(settings, 'debug', _('Debug logging'),
            _('View with: journalctl -f -o cat /usr/bin/gnome-shell')));
        page.add(diag);

        const reset = new Adw.PreferencesGroup();
        const resetRow = new Adw.ActionRow({title: _('Reset all settings'), subtitle: _('Restore every option to its default')});
        const resetButton = new Gtk.Button({label: _('Reset…'), valign: Gtk.Align.CENTER});
        resetButton.connect('clicked', () => {
            const dialog = new Adw.MessageDialog({
                transient_for: window,
                heading: _('Reset all settings?'),
                body: _('Layouts, players and appearance will return to their defaults. This cannot be undone.'),
            });
            dialog.add_response('cancel', _('Cancel'));
            dialog.add_response('reset', _('Reset'));
            dialog.set_response_appearance('reset', Adw.ResponseAppearance.DESTRUCTIVE);
            dialog.connect('response', (_d, response) => {
                if (response === 'reset') {
                    settings.settings_schema.list_keys().forEach(k => settings.reset(k));
                    window.add_toast(new Adw.Toast({title: _('Settings reset'), timeout: 2}));
                }
            });
            dialog.present();
        });
        resetRow.add_suffix(resetButton);
        reset.add(resetRow);
        page.add(reset);

        const about = new Adw.PreferencesGroup({title: _('About')});
        const aboutRow = new Adw.ActionRow({
            title: this.metadata.name,
            subtitle: fmt(_('Version %s · Now playing for the GNOME top bar, via MPRIS'), this.metadata['version-name'] ?? this.metadata.version),
        });
        aboutRow.add_prefix(new Gtk.Image({icon_name: 'empress-symbolic', pixel_size: 32}));
        about.add(aboutRow);
        page.add(about);
        return page;
    }
}

// --- Cache helpers (prefs process only) ------------------------------------------------------

function cacheDir() {
    return Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_cache_dir(), 'empress']));
}

function cacheSummary() {
    let bytes = 0, count = 0;
    try {
        const en = cacheDir().get_child('art').enumerate_children('standard::size', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while ((info = en.next_file(null))) {
            bytes += info.get_size();
            count++;
        }
    } catch {}
    return fmt(_('%d images, %s'), count, GLib.format_size(bytes));
}

function clearCache() {
    const root = cacheDir();
    try {
        const art = root.get_child('art');
        const en = art.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while ((info = en.next_file(null)))
            art.get_child(info.get_name()).delete(null);
    } catch {}
    try {
        root.get_child('tmdb.json').delete(null);
    } catch {}
}

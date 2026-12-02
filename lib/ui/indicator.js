// SPDX-License-Identifier: GPL-3.0-or-later
// The top-bar button: [app icon] [artwork] [status] [text] [controls] [expand toggle]
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {formatLine, formatTwoLines, usesTimedFields} from '../format.js';
import {ScrollingLabel} from './marquee.js';
import {PopupContent} from './popup.js';
import {appIconFor, fallbackIconName} from './util.js';

const TRACK_SKIP_THROTTLE_US = 400_000;
const VOLUME_STEP = 0.05;

function makeButton(iconName, accessibleName, onClick) {
    const button = new St.Button({
        style_class: 'empress-control',
        can_focus: true,
        track_hover: true,
        accessible_name: accessibleName,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Icon({icon_name: iconName, style_class: 'system-status-icon empress-control-icon'}),
    });
    button.connect('clicked', onClick);
    return button;
}

/** Converts a Pango font description string into St CSS declarations. */
function fontToCss(desc) {
    const fd = Pango.FontDescription.from_string(desc);
    const parts = [];
    const family = fd.get_family();
    if (family)
        parts.push(`font-family: "${family.replace(/"/g, '')}";`);
    const size = fd.get_size();
    if (size > 0)
        parts.push(`font-size: ${fd.get_size_is_absolute() ? `${size / Pango.SCALE}px` : `${size / Pango.SCALE}pt`};`);
    const mask = fd.get_set_fields();
    if (mask & Pango.FontMask.WEIGHT)
        parts.push(`font-weight: ${fd.get_weight()};`);
    if (mask & Pango.FontMask.STYLE) {
        const style = fd.get_style();
        parts.push(`font-style: ${style === Pango.Style.ITALIC ? 'italic' : style === Pango.Style.OBLIQUE ? 'oblique' : 'normal'};`);
    }
    return parts.join(' ');
}

export const EmpressIndicator = GObject.registerClass(
class EmpressIndicator extends PanelMenu.Button {
    /**
     * @param {object} deps
     * @param {Gio.Settings} deps.settings
     * @param {import('../mpris/manager.js').PlayerManager} deps.manager
     * @param {import('../art.js').ArtCache} deps.art
     * @param {import('../tmdb.js').TmdbClient} deps.tmdb
     * @param {string} deps.path   extension directory
     * @param {() => void} deps.openPreferences
     */
    _init({settings, manager, art, tmdb, path, openPreferences}) {
        super._init(0.5, 'Empress', false);
        this.add_style_class_name('empress-indicator');
        this.accessible_name = _('Now playing');

        this._settings = settings;
        this._manager = manager;
        this._art = art;
        this._tmdb = tmdb;
        this._openPreferences = openPreferences;
        this._artKey = null;
        this._artUri = null;
        this._tickId = 0;
        this._pausedTimerId = 0;
        this._scrollAccum = 0;
        this._lastSkip = 0;
        this._signals = [];

        this._box = new St.BoxLayout({style_class: 'empress-box', y_align: Clutter.ActorAlign.CENTER});
        this.add_child(this._box);

        this._idleIcon = new St.Icon({
            gicon: Gio.FileIcon.new(Gio.File.new_for_path(`${path}/icons/empress-symbolic.svg`)),
            style_class: 'system-status-icon empress-idle-icon',
        });
        this._appIcon = new St.Icon({style_class: 'empress-app-icon', icon_size: 16, y_align: Clutter.ActorAlign.CENTER});
        this._artBin = new St.Bin({style_class: 'empress-art', y_align: Clutter.ActorAlign.CENTER});
        this._artFallback = new St.Icon({style_class: 'empress-art-fallback'});
        this._statusIcon = new St.Icon({style_class: 'empress-status-icon', icon_size: 12, y_align: Clutter.ActorAlign.CENTER});

        this._textBox = new St.BoxLayout({vertical: true, style_class: 'empress-text', y_align: Clutter.ActorAlign.CENTER});
        this._line1 = new ScrollingLabel({style_class: 'empress-line1'});
        this._line2 = new ScrollingLabel({style_class: 'empress-line2'});
        this._textBox.add_child(this._line1);
        this._textBox.add_child(this._line2);

        const act = fn => () => this._player && fn(this._player);
        this._controls = new St.BoxLayout({style_class: 'empress-controls', y_align: Clutter.ActorAlign.CENTER});
        this._prevButton = makeButton('media-skip-backward-symbolic', _('Previous'), act(p => p.previous()));
        this._playButton = makeButton('media-playback-start-symbolic', _('Play'), act(p => p.playPause()));
        this._nextButton = makeButton('media-skip-forward-symbolic', _('Next'), act(p => p.next()));
        [this._prevButton, this._playButton, this._nextButton].forEach(b => this._controls.add_child(b));

        this._richToggle = makeButton('view-reveal-symbolic', _('Show artwork and details'),
            () => this._settings.set_boolean('rich-mode', !this._settings.get_boolean('rich-mode')));
        this._richToggle.add_style_class_name('empress-rich-toggle');

        for (const a of [this._idleIcon, this._appIcon, this._artBin, this._statusIcon, this._textBox,
            this._controls, this._richToggle])
            this._box.add_child(a);

        this._popup = new PopupContent(this.menu, {settings, manager, openPreferences});

        this._signals.push([manager, manager.connect('changed', () => this._sync())]);
        this._signals.push([manager, manager.connect('players-changed', () => this._popup.sync())]);
        this._signals.push([settings, settings.connect('changed', (_s, key) => this._onSettingChanged(key))]);

        this._applyStyle();
        this._sync();
    }

    get _player() {
        return this._manager.active;
    }

    _onSettingChanged(key) {
        if (['panel-box', 'panel-position'].includes(key))
            return;
        if (['use-custom-font', 'custom-font', 'use-custom-color', 'custom-color', 'item-spacing',
            'title-bold', 'art-size', 'art-radius', 'rich-lines', 'show-player-icon'].includes(key)) {
            this._applyStyle();
            this._artKey = null;
        }
        if (key === 'tmdb-enabled' || key === 'tmdb-api-key')
            this._artKey = null;
        this._sync();
    }

    // --- Styling ----------------------------------------------------------------

    _applyStyle() {
        const s = this._settings;
        this._box.set_style(`spacing: ${s.get_int('item-spacing')}px;`);

        let css = '';
        if (s.get_boolean('use-custom-font'))
            css += fontToCss(s.get_string('custom-font'));
        if (s.get_boolean('use-custom-color'))
            css += ` color: ${s.get_string('custom-color')};`;
        this._baseCss = css;
    }

    _setLineStyles(rich, twoLines) {
        const bold = rich && twoLines && this._settings.get_boolean('title-bold') ? ' font-weight: bold;' : '';
        this._line1.setLabelStyle(`${this._baseCss}${bold}`);
        this._line2.setLabelStyle(this._baseCss);
        this._textBox[twoLines ? 'add_style_class_name' : 'remove_style_class_name']('empress-two-lines');
    }

    // --- Rendering --------------------------------------------------------------

    _setShown(shown) {
        this.visible = shown;
        if (this.container)
            this.container.visible = shown;
        if (!shown && this.menu.isOpen)
            this.menu.close();
    }

    _sync() {
        const s = this._settings;
        const p = this._player;
        this._stopTick();
        this._clearPausedTimer();

        const scroll = {mode: s.get_string('overflow-mode'), maxChars: s.get_int('max-width-chars'), speed: s.get_int('marquee-speed')};
        this._line1.configure(scroll);
        this._line2.configure(scroll);

        if (!p) {
            this._renderIdle();
            this._popup.setPlayer(null, null);
            return;
        }

        const paused = p.status !== 'Playing';
        const pausedMode = s.get_string('paused-behaviour');
        let hidden = paused && pausedMode === 'hide';
        const hideAfter = s.get_int('hide-paused-after');
        if (paused && hideAfter > 0 && !hidden) {
            const elapsedS = (GLib.get_monotonic_time() - p.statusChangedAt) / 1e6;
            if (elapsedS >= hideAfter)
                hidden = true;
            else
                this._schedulePausedTimer(hideAfter - elapsedS);
        }
        if (p.track.isAd && s.get_string('spotify-ads') === 'hide')
            hidden = true;
        if (hidden) {
            this._setShown(false);
            this._popup.setPlayer(p, this._artUri);
            return;
        }
        this._setShown(true);
        this._idleIcon.visible = false;

        const t = p.track;
        const kind = t.kind === 'video' ? 'video' : 'music';
        const rich = s.get_boolean('rich-mode');
        const entries = s.get_strv(`${rich ? 'detail' : 'panel'}-fields-${kind}`);
        const sep = s.get_string('separator');
        const state = {playerName: p.identity, status: p.status, position: p.position};

        let line1, line2 = '';
        const twoLines = rich && s.get_int('rich-lines') === 2;
        if (twoLines)
            [line1, line2] = formatTwoLines(entries, t, state, sep);
        else
            line1 = formatLine(entries, t, state, sep);
        if (!line1)
            line1 = t.title || p.identity;

        this._setLineStyles(rich, twoLines && Boolean(line2));
        this._line1.setText(line1);
        this._line2.setText(line2);
        this._line2.visible = twoLines && Boolean(line2);
        this._textBox.visible = true;

        this._box.opacity = paused && pausedMode === 'dim' ? 150 : 255;

        // Status glyph: play while playing, pause while paused, stop when stopped
        const showStatus = s.get_boolean('show-status-icon');
        this._statusIcon.visible = showStatus;
        if (showStatus) {
            this._statusIcon.icon_name = {
                Playing: 'media-playback-start-symbolic',
                Paused: 'media-playback-pause-symbolic',
            }[p.status] ?? 'media-playback-stop-symbolic';
        }

        // App icon
        const appIcon = s.get_boolean('show-player-icon') ? appIconFor(p) : null;
        this._appIcon.visible = Boolean(appIcon);
        if (appIcon)
            this._appIcon.gicon = appIcon;

        // Controls
        this._prevButton.visible = s.get_boolean('show-control-previous');
        this._playButton.visible = s.get_boolean('show-control-play-pause');
        this._nextButton.visible = s.get_boolean('show-control-next');
        this._prevButton.reactive = p.canGoPrevious;
        this._nextButton.reactive = p.canGoNext;
        this._prevButton.opacity = p.canGoPrevious ? 255 : 110;
        this._nextButton.opacity = p.canGoNext ? 255 : 110;
        this._playButton.child.icon_name = paused ? 'media-playback-start-symbolic' : 'media-playback-pause-symbolic';
        this._playButton.accessible_name = paused ? _('Play') : _('Pause');
        this._controls.visible = this._prevButton.visible || this._playButton.visible || this._nextButton.visible;

        this._richToggle.visible = s.get_boolean('show-rich-toggle');
        this._richToggle.child.icon_name = rich ? 'view-conceal-symbolic' : 'view-reveal-symbolic';
        this._richToggle.accessible_name = rich ? _('Hide artwork and details') : _('Show artwork and details');

        // Artwork (expanded view only in the panel, always prepared for the popup)
        this._artBin.visible = rich;
        this._updateArt(p);

        this._popup.setPlayer(p, this._artUri);

        if (!paused && usesTimedFields(entries))
            this._startTick();
    }

    _renderIdle() {
        const hide = this._settings.get_boolean('hide-when-idle');
        this._setShown(!hide);
        this._box.opacity = 255;
        this._idleIcon.visible = true;
        for (const a of [this._appIcon, this._artBin, this._statusIcon, this._textBox, this._controls])
            a.visible = false;
        this._richToggle.visible = false;
        this._artKey = null;
        this._artUri = null;
    }

    // --- Artwork -------------------------------------------------------------------

    _artStyle(size, radius, uri) {
        const bg = uri ? `background-image: url("${uri}"); background-size: cover;` : '';
        return `width: ${size}px; height: ${size}px; border-radius: ${radius}px; ${bg}`;
    }

    _showFallbackArt(p) {
        const size = this._settings.get_int('art-size');
        const radius = this._settings.get_int('art-radius');
        this._artBin.set_style(this._artStyle(size, radius, null));
        this._artBin.add_style_class_name('empress-art-empty');
        // Use the app icon as placeholder artwork, unless it is already shown separately.
        const gicon = this._settings.get_boolean('show-player-icon') ? null : appIconFor(p);
        if (gicon)
            this._artFallback.gicon = gicon;
        else
            this._artFallback.icon_name = fallbackIconName(p.track);
        this._artFallback.icon_size = Math.round(size * 0.7);
        this._artBin.set_child(this._artFallback);
    }

    async _updateArt(p) {
        const t = p.track;
        const key = `${p.busName}|${t.artUrl}|${t.title}|${t.show}|${t.year}`;
        if (key === this._artKey)
            return;
        this._artKey = key;
        this._artUri = null;
        this._showFallbackArt(p);

        let uri = await this._art.resolve(t.artUrl);
        if (!uri && t.kind === 'video' && this._tmdb.enabled) {
            const result = await this._tmdb.lookup(t);
            if (result?.poster)
                uri = await this._art.resolve(result.poster);
            if (result?.year && !t.year && this._artKey === key) {
                t.year = result.year;
                this._artKey = `${p.busName}|${t.artUrl}|${t.title}|${t.show}|${t.year}`;
                this._artUri = uri;
                this._applyArt(uri);
                this._sync();
                return;
            }
        }
        if (this._artKey !== key)
            return; // a newer track arrived meanwhile
        this._artUri = uri;
        this._applyArt(uri);
        this._popup.setPlayer(p, uri);
    }

    _applyArt(uri) {
        if (!uri)
            return;
        const size = this._settings.get_int('art-size');
        const radius = this._settings.get_int('art-radius');
        this._artBin.set_child(null);
        this._artBin.remove_style_class_name('empress-art-empty');
        this._artBin.set_style(this._artStyle(size, radius, uri));
    }

    // --- Timers -----------------------------------------------------------------------

    _startTick() {
        this._tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            this._tickId = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopTick() {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
    }

    _schedulePausedTimer(seconds) {
        this._pausedTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.ceil(seconds * 1000) + 50, () => {
            this._pausedTimerId = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearPausedTimer() {
        if (this._pausedTimerId) {
            GLib.source_remove(this._pausedTimerId);
            this._pausedTimerId = 0;
        }
    }

    // --- Input -----------------------------------------------------------------------

    _runAction(action) {
        const p = this._player;
        switch (action) {
        case 'popup':
            this.menu.toggle();
            break;
        case 'play-pause':
            p?.playPause();
            break;
        case 'toggle-rich':
            this._settings.set_boolean('rich-mode', !this._settings.get_boolean('rich-mode'));
            break;
        case 'raise':
            p?.raise();
            break;
        case 'next':
            p?.next();
            break;
        case 'previous':
            p?.previous();
            break;
        default:
            break;
        }
    }

    vfunc_event(event) {
        const type = event.type();
        if (type === Clutter.EventType.BUTTON_PRESS) {
            const keys = {1: 'left-click-action', 2: 'middle-click-action', 3: 'right-click-action'};
            const key = keys[event.get_button()];
            if (key) {
                this._runAction(this._settings.get_string(key));
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        }
        if (type === Clutter.EventType.TOUCH_BEGIN) {
            this._runAction(this._settings.get_string('left-click-action'));
            return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.SCROLL)
            return this._onScroll(event);
        return Clutter.EVENT_PROPAGATE;
    }

    _onScroll(event) {
        const action = this._settings.get_string('scroll-action');
        const p = this._player;
        if (action === 'none' || !p)
            return Clutter.EVENT_PROPAGATE;

        let steps = 0;
        switch (event.get_scroll_direction()) {
        case Clutter.ScrollDirection.UP:
            steps = 1;
            break;
        case Clutter.ScrollDirection.DOWN:
            steps = -1;
            break;
        case Clutter.ScrollDirection.SMOOTH: {
            const [, dy] = event.get_scroll_delta();
            this._scrollAccum -= dy;
            if (Math.abs(this._scrollAccum) >= 1) {
                steps = Math.trunc(this._scrollAccum);
                this._scrollAccum -= steps;
            }
            break;
        }
        default:
            break;
        }
        if (!steps)
            return Clutter.EVENT_STOP;

        if (action === 'volume') {
            p.changeVolume(steps * VOLUME_STEP);
        } else if (action === 'track') {
            const now = GLib.get_monotonic_time();
            if (now - this._lastSkip < TRACK_SKIP_THROTTLE_US)
                return Clutter.EVENT_STOP;
            this._lastSkip = now;
            if (steps > 0)
                p.previous();
            else
                p.next();
        }
        return Clutter.EVENT_STOP;
    }

    _onDestroy() {
        this._stopTick();
        this._clearPausedTimer();
        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];
        this._popup?.destroy();
        this._popup = null;
        super._onDestroy();
    }
});

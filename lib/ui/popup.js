// SPDX-License-Identifier: GPL-3.0-or-later
// Popup menu content: artwork, details, progress, transport controls and player switcher.
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {resolveGroups} from '../format.js';
import {formatTime} from '../metadata/fields.js';
import {linkSiteName} from '../metadata/adapters.js';
import {appIconFor, fallbackIconName} from './util.js';

Gio._promisify(GdkPixbuf.Pixbuf, 'get_file_info_async', 'get_file_info_finish');

// Height/width limits for popup artwork: from a wide 16:9 thumbnail to a tall 2:3 poster.
const MIN_RATIO = 9 / 16;
const MAX_RATIO = 3 / 2;
const VIDEO_PLACEHOLDER_RATIO = 9 / 16;

/** @type {Map<string, number>} artwork URI → height / width */
const _ratioCache = new Map();

async function imageRatio(uri) {
    if (_ratioCache.has(uri))
        return _ratioCache.get(uri);
    let ratio = 1;
    try {
        const path = Gio.File.new_for_uri(uri).get_path();
        const [, width, height] = await GdkPixbuf.Pixbuf.get_file_info_async(path, null);
        if (width > 0 && height > 0)
            ratio = height / width;
    } catch {
        // Unknown format: fall back to square.
    }
    _ratioCache.set(uri, ratio);
    return ratio;
}

/** Drop cached image ratios (called when the extension is disabled). */
export function clearRatioCache() {
    _ratioCache.clear();
}

/** Reveal a local file in the file manager, or open its folder if that is not available. */
function showInFiles(uri) {
    Gio.DBus.session.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1',
        'org.freedesktop.FileManager1', 'ShowItems', new GLib.Variant('(ass)', [[uri], '']), null,
        Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
            try {
                conn.call_finish(res);
            } catch {
                const parent = Gio.File.new_for_uri(uri).get_parent();
                if (parent)
                    Gio.AppInfo.launch_default_for_uri(parent.get_uri(), global.create_app_launch_context(0, -1));
            }
        });
}

function fmt(template, ...args) {
    let i = 0;
    return template.replace(/%s/g, () => String(args[i++] ?? ''));
}

function iconButton(iconName, styleClass, accessibleName, onClick) {
    const button = new St.Button({
        style_class: `empress-popup-button ${styleClass ?? ''}`,
        can_focus: true,
        accessible_name: accessibleName,
        child: new St.Icon({icon_name: iconName, style_class: 'popup-menu-icon'}),
    });
    button.connect('clicked', onClick);
    return button;
}

export class PopupContent {
    /**
     * @param {PopupMenu.PopupMenu} menu
     * @param {object} deps
     * @param {import('gi://Gio').Settings} deps.settings
     * @param {import('../mpris/manager.js').PlayerManager} deps.manager
     * @param {() => void} deps.openPreferences
     */
    constructor(menu, {settings, manager, openPreferences}) {
        this._menu = menu;
        this._settings = settings;
        this._manager = manager;
        this._player = null;
        this._tickId = 0;

        menu.box.add_style_class_name('empress-menu');
        this._build(openPreferences);

        this._openId = menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                this.sync();
                this._startTick();
            } else {
                this._stopTick();
            }
        });
    }

    _build(openPreferences) {
        // --- Now playing card ---
        this._card = new PopupMenu.PopupBaseMenuItem({activate: false, hover: false, can_focus: false, style_class: 'empress-card-item'});
        const card = new St.BoxLayout({vertical: true, x_expand: true, style_class: 'empress-card'});
        this._card.add_child(card);
        this._cardBox = card;

        // Artwork; clicking it opens what is playing (web page, or the file in Files).
        this._art = new St.Bin({style_class: 'empress-popup-art', x_expand: true, y_expand: true});
        this._artIcon = new St.Icon({style_class: 'empress-popup-art-fallback', icon_size: 64});
        this._hintLabel = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        this._hintIcon = new St.Icon({icon_name: 'external-link-symbolic', icon_size: 14});
        this._hint = new St.BoxLayout({
            style_class: 'empress-art-hint',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.END,
            x_expand: true,
            y_expand: true,
            visible: false,
        });
        this._hint.add_child(this._hintIcon);
        this._hint.add_child(this._hintLabel);
        const stack = new St.Widget({layout_manager: new Clutter.BinLayout()});
        stack.add_child(this._art);
        stack.add_child(this._hint);
        this._artButton = new St.Button({
            style_class: 'empress-popup-art-button',
            x_align: Clutter.ActorAlign.CENTER,
            can_focus: true,
            track_hover: true,
            child: stack,
        });
        this._artButton.connect('clicked', () => this._openLink());
        const syncHint = () => {
            this._hint.visible = this._artButton.reactive &&
                (this._artButton.hover || this._artButton.has_key_focus());
        };
        this._artButton.connect('notify::hover', syncHint);
        this._artButton.connect('key-focus-in', syncHint);
        this._artButton.connect('key-focus-out', syncHint);
        card.add_child(this._artButton);

        this._title = new St.Label({style_class: 'empress-popup-title', x_align: Clutter.ActorAlign.CENTER});
        this._subtitle = new St.Label({style_class: 'empress-popup-subtitle', x_align: Clutter.ActorAlign.CENTER, opacity: 225});
        this._meta = new St.Label({style_class: 'empress-popup-meta', x_align: Clutter.ActorAlign.CENTER, opacity: 160});
        for (const l of [this._title, this._subtitle, this._meta]) {
            l.clutter_text.line_wrap = true;
            l.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
            l.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            l.clutter_text.line_alignment = Pango.Alignment.CENTER;
            card.add_child(l);
        }

        // Progress (the shell's own slider, so it follows the theme)
        this._progressBox = new St.BoxLayout({vertical: true, style_class: 'empress-progress'});
        this._slider = new Slider(0);
        this._slider.accessible_name = _('Position');
        this._slider.x_expand = true;
        this._dragging = false;
        this._slider.connect('drag-begin', () => (this._dragging = true));
        this._slider.connect('drag-end', () => {
            this._dragging = false;
            this._seekToSlider();
        });
        // Keyboard and scroll changes arrive without a drag.
        this._slider.connect('notify::value', () => {
            if (!this._dragging && !this._settingSlider)
                this._seekToSlider();
            else if (this._dragging)
                this._elapsed.text = formatTime(this._slider.value * (this._player?.track.length ?? 0));
        });
        const times = new St.BoxLayout({style_class: 'empress-progress-times'});
        this._elapsed = new St.Label({style_class: 'empress-time', x_expand: true, opacity: 170});
        this._total = new St.Label({style_class: 'empress-time', x_align: Clutter.ActorAlign.END, opacity: 170});
        times.add_child(this._elapsed);
        times.add_child(this._total);
        this._progressBox.add_child(this._slider);
        this._progressBox.add_child(times);
        card.add_child(this._progressBox);

        // Transport controls
        const controls = new St.BoxLayout({style_class: 'empress-popup-controls', x_align: Clutter.ActorAlign.CENTER});
        const act = fn => () => this._player && fn(this._player);
        this._shuffle = iconButton('media-playlist-shuffle-symbolic', 'empress-flat empress-toggle', _('Shuffle'), act(p => p.toggleShuffle()));
        this._prev = iconButton('media-skip-backward-symbolic', 'empress-flat', _('Previous'), act(p => p.previous()));
        this._play = iconButton('media-playback-start-symbolic', 'icon-button empress-play', _('Play'), act(p => p.playPause()));
        this._next = iconButton('media-skip-forward-symbolic', 'empress-flat', _('Next'), act(p => p.next()));
        this._loop = iconButton('media-playlist-repeat-symbolic', 'empress-flat empress-toggle', _('Repeat'), act(p => p.cycleLoop()));
        [this._shuffle, this._prev, this._play, this._next, this._loop].forEach(b => controls.add_child(b));
        card.add_child(controls);

        this._menu.addMenuItem(this._card);

        // --- Empty state ---
        this._empty = new PopupMenu.PopupMenuItem(_('Nothing is playing'), {reactive: false});
        this._empty.add_style_class_name('empress-empty');
        this._menu.addMenuItem(this._empty);

        // --- Player switcher ---
        this._playersSeparator = new PopupMenu.PopupSeparatorMenuItem(_('Players'));
        this._menu.addMenuItem(this._playersSeparator);
        this._playersSection = new PopupMenu.PopupMenuSection();
        this._menu.addMenuItem(this._playersSection);

        // --- Footer ---
        this._menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._raiseItem = this._menu.addAction('', () => this._player?.raise(), 'window-new-symbolic');
        this._menu.addAction(_('Empress Settings'), openPreferences, 'preferences-system-symbolic');
    }

    /**
     * @param {import('../mpris/player.js').Player|null} player
     * @param {string|null} artUri
     */
    setPlayer(player, artUri) {
        this._player = player;
        this._artUri = artUri;
        if (this._menu.isOpen)
            this.sync();
    }

    sync() {
        const p = this._player;
        const hasPlayer = Boolean(p);
        this._card.visible = hasPlayer;
        this._empty.visible = !hasPlayer;
        this._raiseItem.visible = hasPlayer && p.canRaise;
        this._syncPlayers();
        if (!p)
            return;

        const t = p.track;
        const kind = t.kind === 'video' ? 'video' : 'music';
        const entries = this._settings.get_strv(`detail-fields-${kind}`);
        const sep = this._settings.get_string('separator');
        const state = {playerName: p.identity, status: p.status, position: p.position};
        const groups = resolveGroups(entries, t, state);
        this._title.text = groups[0] ?? t.title ?? p.identity;
        this._subtitle.text = groups[1] ?? '';
        this._subtitle.visible = groups.length > 1;
        this._meta.text = groups.slice(2).join(sep);
        this._meta.visible = groups.length > 2;

        // Artwork
        this._syncArt(p);

        // Controls
        const playing = p.status === 'Playing';
        this._play.child.icon_name = playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._play.accessible_name = playing ? _('Pause') : _('Play');
        this._play.reactive = p.canPlayPause;
        this._prev.reactive = p.canGoPrevious;
        this._next.reactive = p.canGoNext;
        this._prev.opacity = p.canGoPrevious ? 255 : 100;
        this._next.opacity = p.canGoNext ? 255 : 100;

        const shuffle = p.shuffle;
        this._shuffle.visible = shuffle !== null;
        this._shuffle[shuffle ? 'add_style_pseudo_class' : 'remove_style_pseudo_class']('checked');
        this._shuffle.opacity = shuffle ? 255 : 130;
        const loop = p.loopStatus;
        this._loop.visible = loop !== null;
        this._loop.child.icon_name = loop === 'Track' ? 'media-playlist-repeat-song-symbolic' : 'media-playlist-repeat-symbolic';
        this._loop[loop && loop !== 'None' ? 'add_style_pseudo_class' : 'remove_style_pseudo_class']('checked');
        this._loop.opacity = loop && loop !== 'None' ? 255 : 130;

        this._raiseItem.label.text = _('Open %s').format(p.identity);
        this._updateProgress();
    }

    _syncArt(p) {
        const t = p.track;
        const width = this._settings.get_int('popup-art-size');
        this._cardBox.set_width(Math.max(width, 280));
        const radius = Math.round(this._settings.get_int('art-radius') * width / 24 / 2) + 6;
        const uri = this._artUri;

        // Square for music; artwork's own shape (within limits) when known; 16:9 placeholder for video.
        const applySize = ratio => {
            const r = Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
            this._art.set_size(width, Math.round(width * r));
        };
        if (uri) {
            this._art.set_child(null);
            this._art.set_style(`background-image: url("${uri}"); background-size: cover; border-radius: ${radius}px;`);
            if (_ratioCache.has(uri)) {
                applySize(_ratioCache.get(uri));
            } else {
                applySize(t.kind === 'video' ? VIDEO_PLACEHOLDER_RATIO : 1);
                imageRatio(uri).then(ratio => {
                    if (this._artUri === uri)
                        applySize(ratio);
                });
            }
        } else {
            applySize(t.kind === 'video' ? VIDEO_PLACEHOLDER_RATIO : 1);
            this._art.set_style(`border-radius: ${radius}px;`);
            const gicon = appIconFor(p);
            if (gicon)
                this._artIcon.gicon = gicon;
            else
                this._artIcon.icon_name = fallbackIconName(t);
            this._art.set_child(this._artIcon);
        }

        // Link
        const link = t.link;
        this._artButton.reactive = Boolean(link);
        this._artButton.can_focus = Boolean(link);
        if (link) {
            const isFile = link.startsWith('file:');
            this._hintIcon.icon_name = isFile ? 'folder-open-symbolic' : 'external-link-symbolic';
            this._hintLabel.text = isFile ? _('Show in Files') : fmt(_('Open on %s'), linkSiteName(link));
            this._artButton.accessible_name = this._hintLabel.text;
        } else {
            this._hint.visible = false;
            this._artButton.accessible_name = '';
        }
    }

    _openLink() {
        const link = this._player?.track.link;
        if (!link)
            return;
        this._menu.close();
        if (link.startsWith('file:')) {
            showInFiles(link);
            return;
        }
        try {
            Gio.AppInfo.launch_default_for_uri(link, global.create_app_launch_context(0, -1));
        } catch (e) {
            console.warn(`[Empress] Could not open ${link}: ${e.message}`);
        }
    }

    _syncPlayers() {
        const players = this._manager.players;
        const show = players.length > 1;
        this._playersSeparator.visible = show;
        this._playersSection.actor.visible = show;
        // Only rebuild when something visible changed, so hover state is not lost every tick.
        const signature = show ? players.map(p => `${p.busName}|${p.track.title}|${p === this._player}`).join('\n') : '';
        if (signature === this._playersSignature)
            return;
        this._playersSignature = signature;
        this._playersSection.removeAll();
        if (!show)
            return;
        for (const p of players) {
            const label = p.track.title ? `${p.identity} — ${p.track.title}` : p.identity;
            const item = new PopupMenu.PopupImageMenuItem(label, appIconFor(p) ?? fallbackIconName(p.track));
            item.label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            item.label.style = 'max-width: 22em;';
            if (p === this._player)
                item.setOrnament(PopupMenu.Ornament.CHECK ?? PopupMenu.Ornament.DOT);
            else
                item.setOrnament(PopupMenu.Ornament.NONE);
            item.connect('activate', () => this._manager.select(p.busName));
            this._playersSection.addMenuItem(item);
        }
    }

    _seekToSlider() {
        const p = this._player;
        if (p?.canSeek && p.track.length > 0)
            p.setPosition(this._slider.value * p.track.length);
    }

    _updateProgress() {
        const p = this._player;
        const length = p?.track.length ?? 0;
        const show = Boolean(p) && length > 0;
        this._progressBox.visible = show;
        if (!show || this._dragging)
            return;
        const pos = p.position;
        this._settingSlider = true;
        this._slider.value = Math.min(1, Math.max(0, pos / length));
        this._settingSlider = false;
        this._slider.reactive = p.canSeek;
        this._slider.can_focus = p.canSeek;
        this._elapsed.text = formatTime(pos);
        this._total.text = formatTime(length);
    }

    _startTick() {
        if (this._tickId)
            return;
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._updateProgress();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTick() {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
    }

    destroy() {
        this._stopTick();
        if (this._openId) {
            this._menu.disconnect(this._openId);
            this._openId = 0;
        }
        this._player = null;
    }
}

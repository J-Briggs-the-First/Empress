// SPDX-License-Identifier: GPL-3.0-or-later
// A label that either truncates with an ellipsis or scrolls back and forth when text is too long.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {truncate} from '../format.js';

const PAUSE_MS = 1800;

export const ScrollingLabel = GObject.registerClass(
class EmpressScrollingLabel extends St.Widget {
    _init(params = {}) {
        super._init({
            layout_manager: new Clutter.FixedLayout(),
            clip_to_allocation: true,
            y_align: Clutter.ActorAlign.CENTER,
            ...params,
        });
        this._label = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        this._label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this._label.clutter_text.single_line_mode = true;
        this.add_child(this._label);

        this._text = '';
        this._mode = 'ellipsize';
        this._maxChars = 48;
        this._speed = 30;
        this._layoutId = 0;
        this._pauseId = 0;
        this._scrolling = false;

        this.connect('notify::mapped', () => {
            if (this.mapped)
                this._queueLayout();
            else
                this._stop();
        });
        this.connect('destroy', () => this._stop());
    }

    get label() {
        return this._label;
    }

    get text() {
        return this._text;
    }

    /** Applies inline CSS to the inner label. */
    setLabelStyle(style) {
        style ||= null;
        if (style === this._style)
            return;
        this._style = style;
        this._label.set_style(style);
        this._queueLayout();
    }

    configure({mode, maxChars, speed}) {
        const changed = mode !== this._mode || maxChars !== this._maxChars;
        this._mode = mode;
        this._maxChars = maxChars;
        this._speed = Math.max(5, speed);
        if (changed)
            this._apply();
    }

    setText(text) {
        text = text ?? '';
        if (text === this._text)
            return;
        this._text = text;
        this._apply();
    }

    _apply() {
        this._stop();
        const chars = Array.from(this._text).length;
        const animations = St.Settings.get().enable_animations;

        if (this._mode !== 'marquee' || chars <= this._maxChars || !animations) {
            this._label.text = truncate(this._text, this._maxChars);
            this.set_width(-1);
            this._scrolling = false;
            return;
        }
        this._label.text = this._text;
        this._scrolling = true;
        this._queueLayout();
    }

    _queueLayout() {
        if (this._layoutId || !this._scrolling)
            return;
        this._layoutId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._layoutId = 0;
            this._layoutScroll();
            return GLib.SOURCE_REMOVE;
        });
    }

    _layoutScroll() {
        if (!this._scrolling || !this.mapped)
            return;
        this._stop(false);
        const [, natural] = this._label.get_preferred_width(-1);
        const chars = Math.max(1, Array.from(this._text).length);
        const width = Math.round(natural * this._maxChars / chars);
        this.set_width(width);
        this._distance = Math.max(0, natural - width);
        this._label.translation_x = 0;
        if (this._distance > 0)
            this._scrollTo(-this._distance);
    }

    _scrollTo(target) {
        // Each leg starts from a timer, never synchronously from the previous leg's callback:
        // when the actor is unmapped the shell completes eases instantly, which would recurse.
        this._pauseId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PAUSE_MS, () => {
            this._pauseId = 0;
            if (!this._scrolling || !this.mapped)
                return GLib.SOURCE_REMOVE;
            this._label.ease({
                translation_x: target,
                duration: Math.round(this._distance / this._speed * 1000),
                mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
                onStopped: finished => {
                    if (finished && this._scrolling && this.mapped)
                        this._scrollTo(target === 0 ? -this._distance : 0);
                },
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    _stop(clearIdle = true) {
        if (this._pauseId) {
            GLib.source_remove(this._pauseId);
            this._pauseId = 0;
        }
        if (clearIdle && this._layoutId) {
            GLib.source_remove(this._layoutId);
            this._layoutId = 0;
        }
        this._label.remove_all_transitions();
        this._label.translation_x = 0;
    }
});

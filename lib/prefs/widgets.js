// SPDX-License-Identifier: GPL-3.0-or-later
// Reusable preference widgets (GTK 4 / libadwaita). Only imported by prefs.js — never by the shell.
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {FIELDS, FIELD_MAP, TEXT_FIELD} from '../metadata/fields.js';
import {parseEntry, serializeEntry} from '../format.js';

/** printf-style %s / %d substitution (independent of String.prototype.format). */
export function fmt(template, ...args) {
    let i = 0;
    return template.replace(/%[sd]/g, () => String(args[i++] ?? ''));
}

// --- Simple bound rows --------------------------------------------------------------

export function switchRow(settings, key, title, subtitle = '') {
    const row = new Adw.SwitchRow({title, subtitle});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

export function spinRow(settings, key, title, subtitle, lower, upper, step = 1) {
    const row = Adw.SpinRow.new_with_range(lower, upper, step);
    row.title = title;
    row.subtitle = subtitle ?? '';
    settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

/**
 * Combo row for a string/enum key.
 *
 * @param {Array<[string, string]>} options  [value, label]
 */
export function comboRow(settings, key, title, subtitle, options) {
    const row = new Adw.ComboRow({
        title,
        subtitle: subtitle ?? '',
        model: Gtk.StringList.new(options.map(o => o[1])),
    });
    const sync = () => {
        const i = options.findIndex(o => o[0] === settings.get_string(key));
        if (i >= 0 && row.selected !== i)
            row.selected = i;
    };
    sync();
    row.connect('notify::selected', () => {
        const value = options[row.selected]?.[0];
        if (value !== undefined && value !== settings.get_string(key))
            settings.set_string(key, value);
    });
    const id = settings.connect(`changed::${key}`, sync);
    row.connect('destroy', () => settings.disconnect(id));
    return row;
}

export function flatIconButton(iconName, tooltip, onClick) {
    const button = new Gtk.Button({
        icon_name: iconName,
        tooltip_text: tooltip,
        valign: Gtk.Align.CENTER,
        css_classes: ['flat'],
    });
    if (onClick)
        button.connect('clicked', onClick);
    return button;
}

/**
 * Build a MenuButton's popover lazily, and rebuild it each time it opens so its content is current.
 */
export function setPopupBuilder(button, build) {
    button.set_create_popup_func(btn => {
        const popover = build();
        popover.connect('closed', () => {
            // Defer: the popover must not be replaced while it is still closing.
            const id = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                if (btn.get_popover() === popover)
                    btn.set_popover(null);
                return GLib.SOURCE_REMOVE;
            });
            void id;
        });
        btn.set_popover(popover);
    });
}

// --- Reorderable string-list group --------------------------------------------------

/**
 * A preferences group showing a GSettings string array as reorderable rows
 * (drag and drop, plus up/down buttons for keyboard users).
 */
export const ReorderableListGroup = GObject.registerClass(
class EmpressReorderableListGroup extends Adw.PreferencesGroup {
    /**
     * @param {object} params
     * @param {Gio.Settings} params.settings
     * @param {string} params.key
     * @param {string} params.title
     * @param {string} [params.description]
     * @param {boolean} [params.reorderable]
     * @param {string} [params.emptyText]
     * @param {() => Array<{label: string, description?: string, value: string, disabled?: boolean}>} [params.addItems]
     * @param {string} [params.customPrompt] when set, the add menu offers a free-text entry
     */
    constructor({settings, key, title, description = '', reorderable = true, emptyText = '', addItems = null, customPrompt = ''}) {
        super({title, description});
        this._settings = settings;
        this._key = key;
        this._reorderable = reorderable;
        this._emptyText = emptyText;
        this._addItems = addItems;
        this._customPrompt = customPrompt;
        this._rows = [];

        const header = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
        const reset = flatIconButton('edit-undo-symbolic', _('Restore defaults'), () => this._settings.reset(this._key));
        header.append(reset);
        if (addItems || customPrompt) {
            this._addButton = new Gtk.MenuButton({
                icon_name: 'list-add-symbolic',
                tooltip_text: _('Add'),
                css_classes: ['flat'],
                valign: Gtk.Align.CENTER,
            });
            setPopupBuilder(this._addButton, () => this._buildAddPopover());
            header.append(this._addButton);
        }
        this.set_header_suffix(header);

        this._changedId = settings.connect(`changed::${key}`, () => {
            if (!this._selfWrite)
                this._rebuild();
        });
        this.connect('destroy', () => settings.disconnect(this._changedId));
        this._rebuild();
    }

    get entries() {
        return this._settings.get_strv(this._key);
    }

    _write(list, rebuild = true) {
        this._selfWrite = !rebuild;
        this._settings.set_strv(this._key, list);
        this._selfWrite = false;
    }

    /** @returns {{title: string, subtitle?: string, icon?: string}} */
    describe(entry) {
        return {title: entry};
    }

    /** Hook for subclasses to add editor widgets to a row. */
    decorateRow(_row, _entry, _index) {}

    _rebuild() {
        for (const row of this._rows)
            this.remove(row);
        this._rows = [];

        const entries = this.entries;
        if (entries.length === 0 && this._emptyText) {
            const row = new Adw.ActionRow({title: this._emptyText, css_classes: ['dim-label'], use_markup: false});
            this.add(row);
            this._rows.push(row);
            return;
        }

        entries.forEach((entry, index) => {
            const info = this.describe(entry);
            const row = new Adw.ActionRow({title: info.title, subtitle: info.subtitle ?? '', use_markup: false});

            if (this._reorderable) {
                const handle = new Gtk.Image({icon_name: 'list-drag-handle-symbolic', css_classes: ['dim-label']});
                row.add_prefix(handle);
                this._attachDnd(row, index);
            } else if (info.icon) {
                row.add_prefix(new Gtk.Image({icon_name: info.icon}));
            }

            this.decorateRow(row, entry, index);

            if (this._reorderable) {
                const up = flatIconButton('go-up-symbolic', _('Move up'), () => this._move(index, index - 1));
                const down = flatIconButton('go-down-symbolic', _('Move down'), () => this._move(index, index + 1));
                up.sensitive = index > 0;
                down.sensitive = index < entries.length - 1;
                row.add_suffix(up);
                row.add_suffix(down);
            }
            const remove = flatIconButton('user-trash-symbolic', _('Remove'), () => {
                const list = this.entries;
                list.splice(index, 1);
                this._write(list);
            });
            row.add_suffix(remove);

            this.add(row);
            this._rows.push(row);
        });
    }

    _move(from, to) {
        const list = this.entries;
        if (to < 0 || to >= list.length || from === to)
            return;
        const [item] = list.splice(from, 1);
        list.splice(to, 0, item);
        this._write(list);
    }

    _attachDnd(row, index) {
        const source = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
        source.connect('prepare', () => Gdk.ContentProvider.new_for_value(String(index)));
        source.connect('drag-begin', (src, _drag) => {
            const paintable = new Gtk.WidgetPaintable({widget: row});
            src.set_icon(paintable, Math.round(row.get_width() / 2), Math.round(row.get_height() / 2));
            row.add_css_class('empress-dragging');
        });
        source.connect('drag-end', () => row.remove_css_class('empress-dragging'));
        row.add_controller(source);

        const target = Gtk.DropTarget.new(GObject.TYPE_STRING, Gdk.DragAction.MOVE);
        target.connect('enter', () => {
            row.add_css_class('empress-drop-target');
            return Gdk.DragAction.MOVE;
        });
        target.connect('leave', () => row.remove_css_class('empress-drop-target'));
        target.connect('drop', (_t, value) => {
            row.remove_css_class('empress-drop-target');
            const from = parseInt(value, 10);
            if (Number.isNaN(from))
                return false;
            this._move(from, index);
            return true;
        });
        row.add_controller(target);
    }

    _buildAddPopover() {
        const popover = new Gtk.Popover({position: Gtk.PositionType.BOTTOM});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6,
            margin_top: 6, margin_bottom: 6, margin_start: 6, margin_end: 6});
        popover.set_child(box);

        if (this._addItems) {
            const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list'],
                width_request: 340});
            for (const item of this._addItems()) {
                const row = new Adw.ActionRow({
                    title: item.label,
                    subtitle: item.description ?? '',
                    use_markup: false,
                    activatable: !item.disabled,
                    sensitive: !item.disabled,
                });
                if (item.icon)
                    row.add_prefix(new Gtk.Image({icon_name: item.icon}));
                row.connect('activated', () => {
                    popover.popdown();
                    this.onAdd(item.value);
                });
                list.append(row);
            }
            const scroller = new Gtk.ScrolledWindow({
                hscrollbar_policy: Gtk.PolicyType.NEVER,
                propagate_natural_height: true,
                propagate_natural_width: true,
                max_content_height: 420,
                child: list,
            });
            box.append(scroller);
        }

        if (this._customPrompt) {
            const entry = new Adw.EntryRow({title: this._customPrompt, show_apply_button: true});
            entry.connect('apply', () => {
                const text = entry.text.trim();
                if (!text)
                    return;
                popover.popdown();
                this.onAdd(text);
            });
            const wrap = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list']});
            wrap.append(entry);
            box.append(wrap);
        }
        return popover;
    }

    /** Default add behaviour: append unless already present. */
    onAdd(value) {
        const list = this.entries;
        if (!list.includes(value))
            list.push(value);
        this._write(list);
    }
});

// --- Field layout group -----------------------------------------------------------

export const FieldListGroup = GObject.registerClass(
class EmpressFieldListGroup extends ReorderableListGroup {
    constructor(params) {
        super({
            ...params,
            reorderable: true,
            emptyText: _('No fields — add one with +'),
            addItems: () => {
                const used = new Set(this.entries.map(e => parseEntry(e).id));
                return [
                    ...FIELDS.map(f => ({
                        label: _(f.label), description: _(f.description), icon: f.icon,
                        value: f.id, disabled: used.has(f.id),
                    })),
                    {label: _(TEXT_FIELD.label), description: _(TEXT_FIELD.description), icon: TEXT_FIELD.icon, value: 'text'},
                ];
            },
        });
    }

    describe(raw) {
        const e = parseEntry(raw);
        if (e.id === 'text')
            return {title: `“${e.text ?? ''}”`, subtitle: _('Custom text')};
        const f = FIELD_MAP.get(e.id);
        const bits = [];
        if (e.prefix)
            bits.push(fmt(_('before: “%s”'), e.prefix));
        if (e.suffix)
            bits.push(fmt(_('after: “%s”'), e.suffix));
        if (e.attach)
            bits.push(_('joined to previous'));
        return {title: f ? _(f.label) : e.id, subtitle: bits.join(' · ')};
    }

    onAdd(value) {
        const list = this.entries;
        if (value === 'text')
            list.push(serializeEntry({id: 'text', text: '♪'}));
        else
            list.push(value);
        this._write(list);
    }

    decorateRow(row, raw, index) {
        const menu = new Gtk.MenuButton({
            icon_name: 'document-edit-symbolic',
            tooltip_text: _('Edit'),
            css_classes: ['flat'],
            valign: Gtk.Align.CENTER,
        });
        setPopupBuilder(menu, () => this._buildEditor(row, index));
        row.add_suffix(menu);
    }

    _buildEditor(row, index) {
        const popover = new Gtk.Popover();
        const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list'],
            margin_top: 6, margin_bottom: 6, margin_start: 6, margin_end: 6, width_request: 320});
        popover.set_child(list);

        const entry = parseEntry(this.entries[index]);
        const update = patch => {
            const entries = this.entries;
            const current = {...parseEntry(entries[index]), ...patch};
            entries[index] = serializeEntry(current);
            this._write(entries, false);
            const info = this.describe(entries[index]);
            row.title = info.title;
            row.subtitle = info.subtitle ?? '';
        };

        if (entry.id === 'text') {
            const text = new Adw.EntryRow({title: _('Text'), text: entry.text ?? ''});
            text.connect('changed', () => update({text: text.text}));
            list.append(text);
        }
        const prefix = new Adw.EntryRow({title: _('Text before'), text: entry.prefix ?? ''});
        prefix.connect('changed', () => update({prefix: prefix.text}));
        const suffix = new Adw.EntryRow({title: _('Text after'), text: entry.suffix ?? ''});
        suffix.connect('changed', () => update({suffix: suffix.text}));
        const attach = new Adw.SwitchRow({
            title: _('Join to previous item'),
            subtitle: _('Skip the separator, e.g. “Title (2019)”'),
            active: Boolean(entry.attach),
        });
        attach.connect('notify::active', () => update({attach: attach.active}));
        list.append(prefix);
        list.append(suffix);
        list.append(attach);

        const hint = new Gtk.Label({
            label: _('Text before and after only appears when the field has a value.'),
            wrap: true, xalign: 0, css_classes: ['dim-label', 'caption'],
            margin_start: 12, margin_end: 12, margin_top: 6, margin_bottom: 6,
        });
        const hintRow = new Gtk.ListBoxRow({activatable: false, selectable: false, child: hint});
        list.append(hintRow);
        return popover;
    }
});

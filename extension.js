// SPDX-License-Identifier: GPL-3.0-or-later
// Empress — now playing for the GNOME top bar, powered by MPRIS.
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ArtCache} from './lib/art.js';
import {PlayerManager} from './lib/mpris/manager.js';
import {TmdbClient} from './lib/tmdb.js';
import {EmpressIndicator} from './lib/ui/indicator.js';
import {clearIconCache} from './lib/ui/util.js';
import {clearRatioCache} from './lib/ui/popup.js';

export default class EmpressExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        const debug = msg => {
            if (this._settings?.get_boolean('debug'))
                console.log(`[Empress] ${msg}`);
        };

        this._manager = new PlayerManager(this._settings, debug);
        this._art = new ArtCache(this._settings, debug);
        this._tmdb = new TmdbClient(this._settings, this._art.session, debug);
        this._indicator = new EmpressIndicator({
            settings: this._settings,
            manager: this._manager,
            art: this._art,
            tmdb: this._tmdb,
            path: this.path,
            openPreferences: () => this.openPreferences(),
        });

        Main.panel.addToStatusArea(this.uuid, this._indicator, this._targetIndex(), this._boxName());
        this._placementIds = ['panel-box', 'panel-position'].map(key =>
            this._settings.connect(`changed::${key}`, () => this._reposition()));

        this._manager.start();
    }

    disable() {
        this._placementIds?.forEach(id => this._settings.disconnect(id));
        this._placementIds = null;
        this._indicator?.destroy();
        this._indicator = null;
        this._manager?.destroy();
        this._manager = null;
        this._tmdb?.destroy();
        this._tmdb = null;
        this._art?.destroy();
        this._art = null;
        this._settings = null;
        clearIconCache();
        clearRatioCache();
    }

    _boxName() {
        return this._settings.get_string('panel-box');
    }

    _box() {
        return {left: Main.panel._leftBox, center: Main.panel._centerBox, right: Main.panel._rightBox}[this._boxName()];
    }

    /** Index within the chosen box, skipping our own container. */
    _targetIndex() {
        const pos = this._settings.get_int('panel-position');
        if (pos >= 0)
            return pos;
        const box = this._boxName();
        if (box === 'left') {
            // Right after Activities / the workspace indicator.
            const activities = Main.panel.statusArea.activities?.container;
            const children = Main.panel._leftBox.get_children().filter(c => c !== this._indicator?.container);
            const i = activities ? children.indexOf(activities) : -1;
            return i >= 0 ? i + 1 : 0;
        }
        if (box === 'right')
            return 0;
        return -1; // center: append after the clock
    }

    _reposition() {
        const container = this._indicator?.container;
        if (!container)
            return;
        container.get_parent()?.remove_child(container);
        const box = this._box();
        const children = box.get_children().length;
        let index = this._targetIndex();
        if (index < 0 || index > children)
            index = children;
        box.insert_child_at_index(container, index);
    }
}

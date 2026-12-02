#!/usr/bin/env -S gjs -m
// Screenshot an area of a (nested/headless) GNOME Shell for visual checks:
//   gjs -m tests/screenshot.js /abs/out.png [x y w h]
// The Shell only accepts screenshot calls from allow-listed bus names, so this script owns one.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const [out, x = '0', y = '0', w = '0', h = '0'] = ARGV;
const loop = new GLib.MainLoop(null, false);
Gio.bus_own_name_on_connection(Gio.DBus.session, 'org.gnome.Screenshot', Gio.BusNameOwnerFlags.NONE, () => {
    const area = Number(w) > 0;
    const [method, sig, args] = area
        ? ['ScreenshotArea', '(iiiibs)', [Number(x), Number(y), Number(w), Number(h), false, out]]
        : ['Screenshot', '(bbs)', [false, false, out]];
    Gio.DBus.session.call('org.gnome.Shell.Screenshot', '/org/gnome/Shell/Screenshot',
        'org.gnome.Shell.Screenshot', method, new GLib.Variant(sig, args), null,
        Gio.DBusCallFlags.NONE, 5000, null, (c, r) => {
            try {
                const [ok, file] = c.call_finish(r).deepUnpack();
                print(ok ? file : 'failed');
            } catch (e) {
                printerr(e.message);
            }
            loop.quit();
        });
}, () => {
    printerr('Could not own org.gnome.Screenshot');
    loop.quit();
});
loop.run();

// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
export const MPRIS_PATH = '/org/mpris/MediaPlayer2';
export const ROOT_IFACE = 'org.mpris.MediaPlayer2';
export const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';

const ROOT_XML = `
<node>
  <interface name="org.mpris.MediaPlayer2">
    <method name="Raise"/>
    <method name="Quit"/>
    <property name="CanRaise" type="b" access="read"/>
    <property name="CanQuit" type="b" access="read"/>
    <property name="Identity" type="s" access="read"/>
    <property name="DesktopEntry" type="s" access="read"/>
  </interface>
</node>`;

const PLAYER_XML = `
<node>
  <interface name="org.mpris.MediaPlayer2.Player">
    <method name="Next"/>
    <method name="Previous"/>
    <method name="Pause"/>
    <method name="PlayPause"/>
    <method name="Stop"/>
    <method name="Play"/>
    <method name="Seek"><arg direction="in" type="x" name="Offset"/></method>
    <method name="SetPosition">
      <arg direction="in" type="o" name="TrackId"/>
      <arg direction="in" type="x" name="Position"/>
    </method>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="LoopStatus" type="s" access="readwrite"/>
    <property name="Rate" type="d" access="readwrite"/>
    <property name="Shuffle" type="b" access="readwrite"/>
    <property name="Metadata" type="a{sv}" access="read"/>
    <property name="Volume" type="d" access="readwrite"/>
    <property name="Position" type="x" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/>
    <property name="CanPause" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
    <property name="CanControl" type="b" access="read"/>
    <signal name="Seeked"><arg type="x" name="Position"/></signal>
  </interface>
</node>`;

export const RootProxy = Gio.DBusProxy.makeProxyWrapper(ROOT_XML);
export const PlayerProxy = Gio.DBusProxy.makeProxyWrapper(PLAYER_XML);

/**
 * Create a proxy without blocking the compositor.
 *
 * @param {Function} Wrapper   Result of makeProxyWrapper.
 * @param {string} busName
 * @param {Gio.Cancellable} cancellable
 * @returns {Promise<Gio.DBusProxy>}
 */
export function createProxy(Wrapper, busName, cancellable) {
    return new Promise((resolve, reject) => {
        Wrapper(Gio.DBus.session, busName, MPRIS_PATH, (proxy, error) => {
            if (error)
                reject(error);
            else
                resolve(proxy);
        }, cancellable, Gio.DBusProxyFlags.GET_INVALIDATED_PROPERTIES);
    });
}

/**
 * Read a property directly (bypassing the cache), e.g. Position, which players do not announce.
 *
 * @returns {Promise<any>} unpacked value
 */
export function getProperty(busName, iface, name, cancellable = null) {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call(busName, MPRIS_PATH, 'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', [iface, name]), null, Gio.DBusCallFlags.NONE, 2000,
            cancellable, (conn, res) => {
                try {
                    const reply = conn.call_finish(res);
                    resolve(reply.deepUnpack()[0].recursiveUnpack());
                } catch (e) {
                    reject(e);
                }
            });
    });
}

/** Set a property asynchronously (fire and forget, errors are logged by the caller). */
export function setProperty(busName, iface, name, variant) {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call(busName, MPRIS_PATH, 'org.freedesktop.DBus.Properties', 'Set',
            new GLib.Variant('(ssv)', [iface, name, variant]), null, Gio.DBusCallFlags.NONE, 2000,
            null, (conn, res) => {
                try {
                    conn.call_finish(res);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
    });
}

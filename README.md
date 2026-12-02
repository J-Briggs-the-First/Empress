# Empress

**Now playing for the GNOME top bar.** Empress reads [MPRIS](https://specifications.freedesktop.org/mpris-spec/latest/) over D-Bus (hence the name) and shows what is playing in Spotify, VLC, mpv, Firefox, Chromium, Rhythmbox and any other MPRIS player. It sits at the left of the top bar.

- **Compact view:** `Artist — Title` for music, `Title — Year` for films, `Show — S02E05` for episodes.
- **Expanded view:** switched with a right-click or the eye button in the top bar. It shows album art or a poster next to a bold headline and a second line of details.
- **Popup:** large artwork, details, a seekable progress bar, shuffle, previous, play/pause, next, repeat, a player switcher and "Open player".
  - Artwork keeps a constant width and takes the image's own shape: square album art, 16:9 video thumbnails, 2:3 film posters.
  - Clicking the artwork opens what is playing: the YouTube or Spotify page, or the local file in Files.
- **One player at a time:** when a player starts, Empress pauses any other player that is playing. You can turn this off under Players.
- **Fully configurable layouts:** separate layouts for music and video, for both the top bar and the expanded view. Add, remove and reorder fields (drag and drop or arrows). Each field can have text before and after it, and can be joined to the previous field (for example `Title (2019)`).

GNOME Shell 45–48 (developed and tested on Ubuntu 24.04, GNOME 46).

## Install (development)

```bash
make install   # compiles the schema and symlinks this folder into ~/.local/share/gnome-shell/extensions
```

Then restart GNOME Shell. On X11, press <kbd>Alt</kbd>+<kbd>F2</kbd>, type `r` and press Enter. On Wayland, log out and back in. Then:

```bash
make enable
```

Open the settings with `make prefs`, or choose **Empress Settings** in the popup.

## Fields

| Field | Example |
|---|---|
| Title, Artist, Album, Album artist, Year, Genre, Composer | `Get Lucky`, `Daft Punk`, `2013` |
| Track number, Disc number | `8` |
| Show, Season, Episode code, Episode title | `Severance`, `Season 2`, `S02E05` |
| Station (radio and streams) | `Radio Paradise` |
| Duration, Elapsed, Remaining, Progress | `6:09`, `1:02`, `−5:07`, `1:02 / 6:09` |
| Player name, Playback status, File name, Website | `Spotify`, `Paused`, `youtube.com` |
| Custom text | `♪` |

Empty fields are skipped together with their separator, so the text never has dangling ` — `.

## Player handling

| Player | What Empress does |
|---|---|
| Spotify | Clean artist and title, downloaded album art. Ads can be labelled or hidden. |
| VLC, mpv, Celluloid, Totem, Haruna | Tidies release file names (`The.Matrix.1999.1080p.mkv` becomes `The Matrix — 1999`, `Show.S02E05…` becomes `Show — S02E05`). Shows "now playing" for internet radio. |
| Firefox, Chromium, Brave, Edge… | Splits `Artist - Song` titles and removes `(Official Video)`, `- YouTube` and similar. YouTube and Twitch are treated as video. |
| Everything else | Standard MPRIS metadata. |

When several players are open, Empress shows the most recently started one. You can change this to a preferred order or one pinned player, ignore players entirely, or switch from the popup.

### Optional online posters

Under **Advanced** you can enable poster lookups on [TMDB](https://www.themoviedb.org/) for local videos that have no artwork. This needs your own free API key. Only the cleaned-up title and year are sent, and results are cached in `~/.cache/empress`. It is off by default.
*This product uses the TMDB API but is not endorsed or certified by TMDB.*

## Development

```bash
make test     # unit tests (gjs) for file-name parsing, player adapters and the formatter
make check    # syntax-check every module (needs node)
make pack     # build dist/empress@j-briggs-the-first.github.io.shell-extension.zip
make logs     # follow GNOME Shell's log; enable "Debug logging" in Advanced for more detail
```

`tests/mock-player.js` is a fake MPRIS player for trying layouts without real media:

```bash
gjs -m tests/mock-player.js spotify        # or: vlc-movie, vlc-episode, youtube, radio  [paused]
```

### Layout

```
extension.js            lifecycle and top-bar placement
prefs.js                libadwaita preferences window
lib/mpris/              D-Bus proxies, player objects, active-player selection
lib/metadata/           field registry, per-player adapters, file-name parser   (pure JS, unit tested)
lib/format.js           layout → text                                         (pure JS, unit tested)
lib/art.js, lib/tmdb.js artwork cache and optional poster lookup
lib/ui/                 top-bar indicator, popup, scrolling label
lib/prefs/              reusable preference widgets (reorderable lists, field editor)
```

## License

GPL-3.0-or-later. See `LICENSE`.

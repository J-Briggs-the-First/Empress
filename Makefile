UUID      := empress@j-briggs-the-first.github.io
EXT_DIR   := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: all schemas test check install uninstall pack enable disable prefs logs clean

all: schemas

schemas:
	glib-compile-schemas --strict schemas/

test:
	@for f in tests/*.test.js; do gjs -m $$f || exit 1; done

# Parse every module (catches syntax errors without loading the shell). Needs node.
check:
	@for f in $$(find . -name '*.js' -not -path './dist/*'); do \
		node --check --input-type=module < $$f >/dev/null 2>&1 || { echo "Syntax error in $$f"; node --check --input-type=module < $$f; exit 1; }; \
	done; echo "Syntax OK"

install: schemas
	@mkdir -p "$(dir $(EXT_DIR))"
	@if [ -e "$(EXT_DIR)" ] && [ ! -L "$(EXT_DIR)" ]; then echo "$(EXT_DIR) exists and is not a symlink; remove it first"; exit 1; fi
	ln -sfn "$(CURDIR)" "$(EXT_DIR)"
	@echo "Installed as a symlink. On X11: Alt+F2, type r, Enter. On Wayland: log out and back in."

# Only removes the symlink created by `make install`.
uninstall:
	@if [ -L "$(EXT_DIR)" ]; then unlink "$(EXT_DIR)"; echo "Removed $(EXT_DIR)"; else echo "No symlink at $(EXT_DIR)"; fi

pack: schemas
	@mkdir -p dist  # gnome-extensions pack crashes if the output directory is missing
	gnome-extensions pack --force --out-dir=dist \
		--extra-source=lib --extra-source=icons --extra-source=LICENSE \
		--schema=schemas/org.gnome.shell.extensions.empress.gschema.xml .

enable:
	gnome-extensions enable $(UUID)

disable:
	gnome-extensions disable $(UUID)

prefs:
	gnome-extensions prefs $(UUID)

logs:
	journalctl -f -o cat /usr/bin/gnome-shell /usr/bin/gjs

clean:
	rm -f schemas/gschemas.compiled dist/$(UUID).shell-extension.zip

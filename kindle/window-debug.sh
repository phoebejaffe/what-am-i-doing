#!/bin/sh
# Name: Window Debug
# DontUseFBInk
# Read-only: copies window layout rules and browser page sources to
# /mnt/us/window-debug so we can find what reserves the bottom of the screen.
OUT=/mnt/us/window-debug
rm -rf "$OUT"
mkdir -p "$OUT/files"
R="$OUT/report.txt"
echo "Collecting, about a minute..."

section() { echo; echo "=== $*"; }
{
    section tools
    for t in xwininfo xprop xdotool wmctrl awesome awesome-client lipc-probe gdbus evtest; do
        echo "$t: $(command -v $t || echo missing)"
    done
    section processes
    ps 2>/dev/null | grep -E 'awesome|Xorg|/X |pillow|mesquite|appmgr' | grep -v grep
    section "window manager properties"
    command -v lipc-probe >/dev/null 2>&1 && lipc-probe -v com.lab126.winmgr 2>&1
    section "window tree"
    command -v xprop >/dev/null 2>&1 && DISPLAY=:0.0 xprop -root 2>&1 | head -n 60
    section "layout files mentioning the bars"
    grep -rlE 'searchBar|search_bar|SearchBar|KB_HEIGHT|chrome' /etc/xdg /usr/share/awesome 2>/dev/null
} > "$R" 2>&1

# Code and styles only: no browser history, cookies or storage.
for d in /etc/xdg/awesome /usr/share/awesome /var/local/mesquite/browser; do
    [ -d "$d" ] || continue
    find "$d/" -type f \( -name '*.lua' -o -name '*.html' -o -name '*.css' -o -name '*.js' -o -name 'config.xml' \) 2>/dev/null |
    while read -r f; do
        mkdir -p "$OUT/files/$(dirname "$f")" && cp "$f" "$OUT/files/$f"
    done
done
echo "files copied: $(find "$OUT/files" -type f | wc -l)" >> "$R"
echo "Done. Plug in the Kindle."
sleep 3

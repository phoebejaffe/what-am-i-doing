#!/bin/sh
# Name: Window Debug
# DontUseFBInk
# Read-only: copies the browser app's code and styles (including the shared
# framework it loads) to /mnt/us/window-debug, to find what limits page height.
OUT=/mnt/us/window-debug
rm -rf "$OUT"
mkdir -p "$OUT/files"
R="$OUT/report.txt"
echo "Collecting, about a minute..."

{
    echo "=== app folders"
    ls -l /var/local/mesquite /var/local/mesquite/browser
} > "$R" 2>&1

# Code and styles only: no browser history, cookies or storage.
# The trailing slash and -follow reach folders that are symlinks.
for d in /var/local/mesquite /var/local/mesquite/shared /usr/share/webkit-1.0; do
    [ -d "$d" ] || continue
    find "$d/" -follow -type f 2>/dev/null |
    while read -r f; do
        case "$f" in
            *.html|*.css|*.js|*/config.xml)
                mkdir -p "$OUT/files/$(dirname "$f")" && cp "$f" "$OUT/files/$f" ;;
        esac
    done
done
echo "files copied: $(find "$OUT/files" -type f | wc -l)" >> "$R"
echo "Done. Plug in the Kindle."
sleep 3

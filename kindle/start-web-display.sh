#!/bin/sh
# Name: Start Web Display
# Author: Devin
# DontUseFBInk

LOG=/mnt/us/webdisplay-start.log
: > "$LOG"
FIRMWARE=$(sed -n '1p' /etc/prettyversion.txt 2>/dev/null)
echo "firmware: ${FIRMWARE:-unknown}" >> "$LOG"

DISPLAY_URL=""
if [ -f /mnt/us/webdisplay.conf ]; then
    . /mnt/us/webdisplay.conf
fi

if [ -z "$DISPLAY_URL" ]; then
    echo "DISPLAY_URL is empty in webdisplay.conf"
    echo "DISPLAY_URL empty" >> "$LOG"
    sleep 4
    exit 1
fi

try_lipc()
{
    LABEL="$1"
    shift
    OUTPUT=$(lipc-set-prop "$@" 2>&1)
    STATUS=$?
    if [ -n "$OUTPUT" ]; then
        printf '%s\n' "$OUTPUT" | sed 's/key=[^&[:space:]]*/key=REDACTED/g' >> "$LOG"
    fi
    echo "$LABEL exit: $STATUS" >> "$LOG"
}

# Extract the generated URL's query or fragment parameters. They contain
# only URL-encoded data, so they can safely become a JavaScript string.
PARAMS=""
AFTER_Q=${DISPLAY_URL#*kindle.html\?}
if [ "$AFTER_Q" != "$DISPLAY_URL" ]; then
    PARAMS=$AFTER_Q
else
    AFTER_H=${DISPLAY_URL#*kindle.html\#}
    if [ "$AFTER_H" != "$DISPLAY_URL" ]; then
        PARAMS=$AFTER_H
    fi
fi
printf 'window.WAID_PARAMS="%s";\n' "$PARAMS" > /mnt/us/kindle-config.js
echo "params extracted: $(echo "$PARAMS" | sed 's/key=[^&]*/key=REDACTED/')" >> "$LOG"
[ -f /mnt/us/kindle-config.js ] && echo "kindle-config.js: present" >> "$LOG"

LOCAL_PAGE=/mnt/us/kindle.html
if [ -f "$LOCAL_PAGE" ]; then
    echo "local kindle.html: present" >> "$LOG"
    # Local files avoid GitHub Pages TLS and cannot lose query strings: the
    # configuration is read from kindle-config.js instead of the URL.
    TARGET_URL="file:///mnt/us/kindle.html"
    USE_REDIRECT=0
else
    TARGET_URL=$DISPLAY_URL
    USE_REDIRECT=1
    echo "local kindle.html missing; using remote URL fallback" >> "$LOG"
fi

# Hide the PW1 status and search bars BEFORE launching the browser.
# Mesquite computes its content viewport at layout time; if the bars are
# already gone, the page may get the full 1024px panel instead of 897px.
HIDE_STATUS_BAR='{"pillowId":"default_status_bar","function":"nativeBridge.hideMe();"}'
HIDE_SEARCH_BAR='{"pillowId":"search_bar","function":"nativeBridge.hideMe();"}'
try_lipc early-hide-status-bar com.lab126.pillow interrogatePillow "$HIDE_STATUS_BAR"
try_lipc early-hide-search-bar com.lab126.pillow interrogatePillow "$HIDE_SEARCH_BAR"

try_lipc preventScreenSaver com.lab126.powerd preventScreenSaver 1

# Hide the browser chrome. Mesquite reads /var/local/mesquite/browser/config.xml;
# the "fullscreen" viewmode hides the toolbar/address bar and pinchzoom=off
# keeps the fixed layout intact. This is the same patch the kindle-dash
# project uses on the Paperwhite 1. The browser rewrites its config
# occasionally, so re-apply on every start.
BDIR=/var/local/mesquite/browser
CFG=$BDIR/config.xml
if [ -f "$CFG" ]; then
    lipc-set-prop com.lab126.appmgrd stop "app://com.lab126.browser" >> "$LOG" 2>&1
    sleep 1
    if grep -q 'viewmodes="application"' "$CFG" 2>/dev/null; then
        sed 's/viewmodes="application"/viewmodes="fullscreen"/g' "$CFG" > "$CFG.new" && mv "$CFG.new" "$CFG"
        echo "chrome patch: viewmodes fullscreen applied" >> "$LOG"
    elif grep -q 'viewmodes="fullscreen"' "$CFG" 2>/dev/null; then
        echo "chrome patch: viewmodes already fullscreen" >> "$LOG"
    else
        echo "chrome patch: no viewmodes entry recognized" >> "$LOG"
    fi
    if grep -q 'pinchzoom" value="yes"' "$CFG" 2>/dev/null; then
        sed 's/pinchzoom" value="yes"/pinchzoom" value="no"/g' "$CFG" > "$CFG.new" && mv "$CFG.new" "$CFG"
        echo "chrome patch: pinchzoom disabled" >> "$LOG"
    fi
    # Keep a diagnostic copy and patch the browser URL dispatcher for EXIT.
    DEBUG_DIR=/mnt/us/webdisplay-debug
    BJS=$BDIR/javascripts/browser.js
    mkdir -p "$DEBUG_DIR" 2>/dev/null
    cp "$CFG" "$DEBUG_DIR/browser-config.xml" 2>/dev/null
    if [ -f "$BJS" ]; then
        if grep -q 'WAID-EXIT-HOOK' "$BJS"; then
            echo "exit hook: already installed" >> "$LOG"
        elif grep -q 'var d=function(k){if(k){k=i.object.fromNameValueString(k);}' "$BJS"; then
            sed 's|var d=function(k){if(k){k=i.object.fromNameValueString(k);}|var d=function(k){if(k \&\& String(k).indexOf("waidExit=1") !== -1) { i.storage.store({ name: "lastUrl", value: "file:///mnt/us/kindle.html" }); i.applicationManager.back(); return; } /*WAID-EXIT-HOOK*/ if(k){k=i.object.fromNameValueString(k);}|g' "$BJS" > "$BJS.new"
            if grep -q 'WAID-EXIT-HOOK' "$BJS.new"; then
                mv "$BJS.new" "$BJS"
                echo "exit hook: installed in go dispatcher" >> "$LOG"
            else
                rm -f "$BJS.new"
                echo "exit hook: insertion failed" >> "$LOG"
            fi
        else
            echo "exit hook: unsupported browser.js dispatcher" >> "$LOG"
        fi
        # A page link triggers visit, so restore Pillow bars before returning.
        if grep -q 'WAID-EXIT-RESTORE-HOOK' "$BJS"; then
            echo "exit hook: bars restore already installed in visit handler" >> "$LOG"
        elif grep -q 'WAID-EXIT-VISIT-HOOK' "$BJS"; then
            sed 's|if(b.url && String(b.url).indexOf("waidExit=1") !== -1) { i.storage.store({ name: "lastUrl", value: "file:///mnt/us/kindle.html" }); i.applicationManager.back(); return; } /\*WAID-EXIT-VISIT-HOOK\*/ |if(b.url \&\& String(b.url).indexOf("waidExit=1") !== -1) { i.storage.store({ name: "lastUrl", value: "file:///mnt/us/kindle.html" }); try { i.messaging.sendMessage("com.lab126.pillow","interrogatePillow",{"pillowId":"search_bar","function":"nativeBridge.showMe();"}); i.messaging.sendMessage("com.lab126.pillow","interrogatePillow",{"pillowId":"default_status_bar","function":"nativeBridge.showMe(); nativeBridge.setIntLipcProperty(\\\"com.lab126.powerd\\\",\\\"preventScreenSaver\\\",0);"}); } catch(e) {} setTimeout(function(){ i.applicationManager.back(); }, 700); return; } /*WAID-EXIT-RESTORE-HOOK*/ |g' "$BJS" > "$BJS.new"
            if grep -q 'WAID-EXIT-RESTORE-HOOK' "$BJS.new"; then
                mv "$BJS.new" "$BJS"
                echo "exit hook: upgraded to restore bars and back out" >> "$LOG"
            else
                rm -f "$BJS.new"
                echo "exit hook: bars restore upgrade failed" >> "$LOG"
            fi
        elif grep -q 'var f=function(b){i.storage.store({name:"lastUrl",value:b.url});}' "$BJS"; then
            sed 's|var f=function(b){i.storage.store({name:"lastUrl",value:b.url});}|var f=function(b){if(b.url \&\& String(b.url).indexOf("waidExit=1") !== -1) { i.storage.store({ name: "lastUrl", value: "file:///mnt/us/kindle.html" }); try { i.messaging.sendMessage("com.lab126.pillow","interrogatePillow",{"pillowId":"search_bar","function":"nativeBridge.showMe();"}); i.messaging.sendMessage("com.lab126.pillow","interrogatePillow",{"pillowId":"default_status_bar","function":"nativeBridge.showMe(); nativeBridge.setIntLipcProperty(\\\"com.lab126.powerd\\\",\\\"preventScreenSaver\\\",0);"}); } catch(e) {} setTimeout(function(){ i.applicationManager.back(); }, 700); return; } /*WAID-EXIT-RESTORE-HOOK*/ i.storage.store({name:"lastUrl",value:b.url});}|g' "$BJS" > "$BJS.new"
            if grep -q 'WAID-EXIT-RESTORE-HOOK' "$BJS.new"; then
                mv "$BJS.new" "$BJS"
                echo "exit hook: installed bars restore in visit handler" >> "$LOG"
            else
                rm -f "$BJS.new"
                echo "exit hook: bars restore install failed" >> "$LOG"
            fi
        else
            echo "exit hook: unsupported visit handler" >> "$LOG"
        fi
        # Experiment: the page view stays 897px tall inside a 1024px window.
        # Rotating to landscape and back makes the browser lay it out again.
        if grep -q 'WAID-ROTATE' "$BJS"; then
            echo "rotate hook: already installed" >> "$LOG"
        else
            sed 's|j.info("initialized");};|j.info("initialized");/*WAID-ROTATE*/setTimeout(function(){i.device.orientation="landscape";setTimeout(function(){i.device.orientation="portrait";},6000);},12000);/*WAID-ROTATE-END*/};|' "$BJS" > "$BJS.new"
            if grep -q 'WAID-ROTATE' "$BJS.new"; then
                mv "$BJS.new" "$BJS"
                echo "rotate hook: installed" >> "$LOG"
            else
                rm -f "$BJS.new"
                echo "rotate hook: insertion failed" >> "$LOG"
            fi
        fi
        cp "$BJS" "$DEBUG_DIR/browser.js" 2>/dev/null
    else
        echo "exit hook: browser.js not found" >> "$LOG"
    fi
    VIEWMODES=$(sed -n 's/.*viewmodes="\([^"]*\)".*/\1/p' "$CFG" | head -n 1)
    echo "browser viewmodes after patch: ${VIEWMODES:-unknown}" >> "$LOG"
else
    echo "chrome patch: $CFG not found (browser never run?)" >> "$LOG"
fi

# PW1's Mesquite browser uses ?view= rather than the newer #going?url form.
# Percent-encode the target once so its own separators do not become
# parameters of the outer app:// URI. The sed order matters: percent first.
ENCODED_URL=$(printf '%s' "$TARGET_URL" | sed -e 's/%/%25/g' -e 's/&/%26/g' -e 's/?/%3F/g' -e 's/#/%23/g')
TARGET_APP="app://com.lab126.browser/?view=$ENCODED_URL"

REDIRECT=/mnt/us/kindle-webdisplay-redirect.html
ESCAPED_URL=$(printf '%s' "$TARGET_URL" | sed 's/&/\&amp;/g')
cat > "$REDIRECT" <<EOF2
<html><head><meta http-equiv="refresh" content="0;url=$ESCAPED_URL"></head><body></body></html>
EOF2
REDIRECT_APP="app://com.lab126.browser/?view=file:///mnt/us/kindle-webdisplay-redirect.html"

# Probe the public health route without sending the Kindle key. This helps
# separate device HTTPS/Wi-Fi failures from a problem inside the page.
HEALTH_URL="https://calendar-sync-bh2byranwa-uw.a.run.app/health"
HEALTH_HOST=calendar-sync-bh2byranwa-uw.a.run.app
if command -v getent >/dev/null 2>&1; then
    getent hosts "$HEALTH_HOST" >> "$LOG" 2>&1
    echo "dns-probe getent exit: $?" >> "$LOG"
elif command -v nslookup >/dev/null 2>&1; then
    nslookup "$HEALTH_HOST" >> "$LOG" 2>&1
    echo "dns-probe nslookup exit: $?" >> "$LOG"
else
    echo "dns-probe skipped: getent and nslookup unavailable" >> "$LOG"
fi
if command -v curl >/dev/null 2>&1; then
    curl -fsS --connect-timeout 10 --max-time 15 -o /dev/null \
        -w 'https-health-probe http=%{http_code}\n' \
        "$HEALTH_URL" >> "$LOG" 2>&1
    echo "https-health-probe curl exit: $?" >> "$LOG"
elif command -v wget >/dev/null 2>&1; then
    wget -T 10 -O /dev/null "$HEALTH_URL" >> "$LOG" 2>&1
    echo "https-health-probe wget exit: $?" >> "$LOG"
elif command -v busybox >/dev/null 2>&1; then
    busybox wget -T 10 -O /dev/null "$HEALTH_URL" >> "$LOG" 2>&1
    echo "https-health-probe busybox-wget exit: $?" >> "$LOG"
else
    echo "https-health-probe skipped: curl, wget, and busybox unavailable" >> "$LOG"
fi

# URL launch requests can be swallowed if Mesquite is not yet initialized.
try_lipc browser-warmup com.lab126.appmgrd start "app://com.lab126.browser"
sleep 2
try_lipc direct-url-1 com.lab126.appmgrd start "$TARGET_APP"
sleep 1
try_lipc direct-url-2 com.lab126.appmgrd start "$TARGET_APP"
if [ "$USE_REDIRECT" = "1" ]; then
    sleep 1
    try_lipc redirect-file com.lab126.appmgrd start "$REDIRECT_APP"
fi

# Re-hide the Pillow bars in case they reappeared during app switching.
HIDE_STATUS_BAR='{"pillowId":"default_status_bar","function":"nativeBridge.hideMe();"}'
HIDE_SEARCH_BAR='{"pillowId":"search_bar","function":"nativeBridge.hideMe();"}'
try_lipc rehide-status-bar com.lab126.pillow interrogatePillow "$HIDE_STATUS_BAR"
try_lipc rehide-search-bar com.lab126.pillow interrogatePillow "$HIDE_SEARCH_BAR"
# Install the exit watcher. The dashboard HOME link backs out of the browser,
# which makes the browser leave the foreground; this daemon notices and
# restores the status bar, search bar, screensaver, and the browser's normal
# chrome so the Kindle is fully usable again. All restoration happens here in
# the shell, where lipc is proven to work, instead of inside browser.js.
cat > /tmp/webdisplay-watcher.sh <<'WEOF'
#!/bin/sh
LOG=/mnt/us/webdisplay-start.log
# Outlive the launcher, and hold nothing open on /mnt/us (that blocks USB).
trap '' HUP INT TERM
cd /
echo "watcher: started, pid $$" >> "$LOG"
ACTIVE=""
N=0
while [ $N -lt 24 ]; do
    sleep 5
    N=$((N+1))
    ACTIVE=$(lipc-get-prop com.lab126.appmgrd activeApp 2>/dev/null)
    case "$ACTIVE" in
        *browser*) break ;;
    esac
done
case "$ACTIVE" in
    *browser*) ;;
    *) echo "watcher: browser never became active; exiting" >> "$LOG"; exit 0 ;;
esac
echo "watcher: browser active; watching for exit" >> "$LOG"
# Stretch the browser window over the whole panel using the window manager's
# own debug command, and record the window sizes before and after. This
# shell has no `command` builtin, so run tools directly and log any error.
window_tree()
{
    echo "--- windows $1 resize ---" >> "$LOG"
    DISPLAY=:0.0 xwininfo -root -tree 2>&1 | head -n 40 | sed 's/key=[^&[:space:]]*/key=REDACTED/g' >> "$LOG"
}
# The rotation runs about 12 to 18 seconds after the browser loads.
sleep 30
window_tree before
OUTPUT=$(lipc-set-prop com.lab126.winmgr debugInfo resizeAppWindow 2>&1)
echo "watcher: resize-app-window exit: $? $OUTPUT" >> "$LOG"
sleep 3
window_tree after
# Two misses in a row, so a momentary app switch does not restore early.
MISSES=0
while [ $MISSES -lt 2 ]; do
    sleep 2
    ACTIVE=$(lipc-get-prop com.lab126.appmgrd activeApp 2>/dev/null)
    case "$ACTIVE" in
        *browser*) MISSES=0 ;;
        *) MISSES=$((MISSES+1)) ;;
    esac
done
echo "watcher: browser left foreground (now ${ACTIVE:-unknown}); restoring kindle chrome" >> "$LOG"
restore()
{
    LABEL="$1"
    shift
    OUTPUT=$(lipc-set-prop "$@" 2>&1)
    echo "watcher: $LABEL exit: $? $OUTPUT" >> "$LOG"
}
restore show-search-bar com.lab126.pillow interrogatePillow '{"pillowId":"search_bar","function":"nativeBridge.showMe();"}'
restore show-status-bar com.lab126.pillow interrogatePillow '{"pillowId":"default_status_bar","function":"nativeBridge.showMe();"}'
restore allow-screensaver com.lab126.powerd preventScreenSaver 0
lipc-set-prop com.lab126.appmgrd stop "app://com.lab126.browser" >/dev/null 2>&1
sleep 1
CFG=/var/local/mesquite/browser/config.xml
if [ -f "$CFG" ] && grep -q 'viewmodes="fullscreen"' "$CFG" 2>/dev/null; then
    sed 's/viewmodes="fullscreen"/viewmodes="application"/g' "$CFG" > "$CFG.new" && mv "$CFG.new" "$CFG"
    echo "watcher: browser viewmodes restored to application" >> "$LOG"
fi
BJS=/var/local/mesquite/browser/javascripts/browser.js
if grep -q 'WAID-ROTATE' "$BJS" 2>/dev/null; then
    sed 's|/\*WAID-ROTATE\*/.*/\*WAID-ROTATE-END\*/||' "$BJS" > "$BJS.new" && mv "$BJS.new" "$BJS"
    echo "watcher: rotate hook removed" >> "$LOG"
fi
rm -f /tmp/webdisplay-watcher.pid
echo "watcher: restore complete; exiting" >> "$LOG"
WEOF
if [ -f /tmp/webdisplay-watcher.pid ]; then
    kill -9 $(cat /tmp/webdisplay-watcher.pid) 2>/dev/null || true
fi
# A new session keeps the watcher out of the launcher's process group.
DETACH=""
if command -v setsid >/dev/null 2>&1; then
    DETACH=setsid
elif command -v nohup >/dev/null 2>&1; then
    DETACH=nohup
fi
echo "watcher: detaching with ${DETACH:-nothing}" >> "$LOG"
$DETACH sh /tmp/webdisplay-watcher.sh </dev/null >/dev/null 2>&1 &
echo $! > /tmp/webdisplay-watcher.pid
echo "watcher: installed with pid $(cat /tmp/webdisplay-watcher.pid)" >> "$LOG"

ACTIVE_APP=$(lipc-get-prop com.lab126.appmgrd activeApp 2>&1)
ACTIVE_APP=$(printf '%s' "$ACTIVE_APP" | sed 's/key=[^&[:space:]]*/key=REDACTED/g')
echo "active app after launch: ${ACTIVE_APP:-unknown}" >> "$LOG"

echo "Web display start commands sent."
echo "Sleep is disabled until Stop Web Display runs or the Kindle reboots."
echo "Diagnostic log: webdisplay-start.log"
sleep 3

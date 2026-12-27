#!/bin/bash
# Runs on a load machine at boot. Everything it needs arrives as instance
# metadata, set by machines.sh: the run, its classes, the test project's key,
# the debug token, and the load scripts as they are on the machine that
# started the run. Its output goes to the serial port, which machines.sh reads.
set -u
meta() {
    curl -sf -H 'Metadata-Flavor: Google' \
        "http://metadata.google.internal/computeMetadata/v1/instance/attributes/$1"
}
log() { echo "[load] $(date -u +%H:%M:%S) $*"; }

RUN=$(meta run-id)
CLASSES=$(meta classes)
MINUTES=$(meta minutes)
STAGGER=$(meta stagger)
REF=$(meta git-ref)
NODE=$(meta node-version)

log "run $RUN, classes $CLASSES, $MINUTES minutes, ref $REF"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq && apt-get install -y -qq git xz-utils >/dev/null

curl -sfL "https://nodejs.org/dist/v$NODE/node-v$NODE-linux-x64.tar.xz" |
    tar -xJ -C /opt
export PATH="/opt/node-v$NODE-linux-x64/bin:$PATH"

cd /root
git clone -q --filter=blob:none https://github.com/wordplaydev/wordplay.git
cd wordplay && git checkout -q "$REF"
meta load-files | base64 -d | tar -xz -C tests/load
meta env-dev > .env.wordplay-dev
export WORDPLAY_LOAD_KEY="$(meta load-key)"
export WORDPLAY_LOAD_DEBUG_TOKEN="$(meta debug-token)"

npm ci --ignore-scripts --no-audit --no-fund >/dev/null 2>&1 || { log "npm ci failed"; exit 1; }
npx playwright install --with-deps chromium >/dev/null 2>&1 || { log "playwright install failed"; exit 1; }
log "ready"

# The machine's load every 30 seconds, so a starved run is visible.
( while true; do log "load $(cut -d' ' -f1-3 /proc/loadavg) mem $(free -g | awk '/Mem:/{print $3 "/" $2 " GB"}')"; sleep 30; done ) &
WATCH=$!

for c in $CLASSES; do
    npx tsx tests/load/driveClass.ts "$RUN" "$c" 0 1 "$MINUTES" > "/root/class-$c.log" 2>&1 &
    sleep "$STAGGER"
done
wait $(jobs -p | grep -v "^$WATCH$")
kill "$WATCH"
for c in $CLASSES; do
    log "class $c: $(grep -A3 '"signIns"' "/root/class-$c.log" | tr -d ' \n')"
done
log "done"

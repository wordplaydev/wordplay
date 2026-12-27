#!/bin/bash
# Start, watch and delete load machines on the test project.
#
#   machines.sh start <run> <name> <zone> <type> "<classes>" <minutes> [stagger seconds]
#   machines.sh watch <name> <zone>      # the machine's progress, from its serial port
#   machines.sh delete <name> <zone>
#
# Uses your own gcloud sign-in. Machines are spot, delete themselves after two
# hours whatever happens, and carry the test project's key in their metadata,
# so they must be deleted after the run.
set -euo pipefail
PROJECT=wordplay-dev
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"

case "${1:-}" in
start)
    RUN=$2 NAME=$3 ZONE=$4 TYPE=$5 CLASSES=$6 MINUTES=$7 STAGGER=${8:-60}
    KEY_FILE=${WORDPLAY_LOAD_KEY_FILE:-$ROOT/wordplay-dev-service-key.json}
    TOKEN=${WORDPLAY_LOAD_DEBUG_TOKEN:?set WORDPLAY_LOAD_DEBUG_TOKEN}
    WORK=$(mktemp -d)
    trap 'rm -rf "$WORK"' EXIT
    # The scripts as they are here, so a run need not wait for them to merge.
    tar -cz -C "$ROOT/tests/load" --exclude results --exclude vm . | base64 > "$WORK/files"
    printf '%s' "$TOKEN" > "$WORK/token"
    gcloud compute instances create "$NAME" --project "$PROJECT" --zone "$ZONE" \
        --machine-type "$TYPE" --image-family debian-12 --image-project debian-cloud \
        --boot-disk-size 50GB --boot-disk-type pd-balanced \
        --provisioning-model SPOT --instance-termination-action DELETE \
        --max-run-duration 2h --no-service-account --no-scopes \
        --metadata "run-id=$RUN,classes=$CLASSES,minutes=$MINUTES,stagger=$STAGGER,git-ref=$(git -C "$ROOT" rev-parse origin/dev),node-version=$(cat "$ROOT/.nvmrc")" \
        --metadata-from-file "startup-script=$HERE/startup.sh,load-files=$WORK/files,load-key=$KEY_FILE,debug-token=$WORK/token,env-dev=$ROOT/.env.wordplay-dev" \
        --format "value(name,zone,status)"
    ;;
watch)
    gcloud compute instances get-serial-port-output "$2" --project "$PROJECT" --zone "$3" 2>/dev/null |
        grep -a '\[load\]' | tail -"${4:-20}"
    ;;
delete)
    gcloud compute instances delete "$2" --project "$PROJECT" --zone "$3" --quiet
    ;;
*)
    sed -n 2,9p "$0"
    exit 1
    ;;
esac

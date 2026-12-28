#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/../.."
label=com.quiver.weekly-seo
app="$HOME/Library/Application Support/QuiverSEO"
logs="$HOME/Library/Logs/QuiverSEO"
plist="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"
node_bin="$(node -p 'process.execPath')"
mkdir -p "$app" "$logs" "$(dirname "$plist")"

# launchd cannot rely on a Desktop checkout or the interactive shell PATH.
node_modules/.bin/esbuild scripts/seo/weekly-check.ts --platform=node --target=node22 \
  --bundle --outfile="$app/weekly-check.cjs"
"$node_bin" --check "$app/weekly-check.cjs"
python3 - "$label" "$node_bin" "$app" "$logs" "$plist" <<'PY'
import plistlib
import sys

label, node, app, logs, plist = sys.argv[1:]
with open(plist, "wb") as output:
    plistlib.dump({
        "Label": label,
        "ProgramArguments": [node, app + "/weekly-check.cjs"],
        "StartCalendarInterval": {"Weekday": 1, "Hour": 3, "Minute": 15},
        "StandardOutPath": logs + "/audit.log",
        "StandardErrorPath": logs + "/errors.log",
        "ProcessType": "Background",
    }, output)
PY
plutil -lint "$plist"
if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label"
fi
launchctl bootstrap "$domain" "$plist"
launchctl print "$domain/$label"

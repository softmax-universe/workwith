#!/bin/bash
# Started (and kept alive) by launchd, as ~/.codinger/run.sh <checkout>: the job
# deploy/mac/install.sh writes. The settings (CODINGER_*, PORT) come from ~/.codinger/desk.env.
# With CODINGER_SUPERVISED=1 a restart only stops the server, and launchd starts this again.
# Without it, Codinger restarts by starting a new, detached server and exiting (server/index.ts,
# restart()), whose command line names server/index.ts from the start, while it builds. So
# wait while any server of this checkout is up, then build and take over.
# A second desk on the same Mac (install.sh with NAME=) sets CODINGER_HOME in its launchd job.
set -u
W=${1:?the checkout}
cd "$W" || exit 1
D=${CODINGER_HOME:-$HOME/.codinger}
if [ -f "$D/desk.env" ]; then set -a; . "$D/desk.env"; set +a; fi
sleep 2
while pgrep -qf "$W/server/index.ts"; do sleep 5; done
# Each start adds a line to start.tries; a server that listens for a minute, or stops as asked,
# removes the file (server/desks.ts). At the third line in a row the desk does not start:
# deploy/start-failed.sh tells people and files an issue. It runs before the server, not
# beside it: launchd kills what is left of the job when the server exits.
if [ -f "$W/deploy/start-failed.sh" ]; then
  date +%s >> "$D/start.tries"
  [ "$(wc -l < "$D/start.tries" | tr -d ' ')" != 3 ] || bash "$W/deploy/start-failed.sh" "$W" "$D" >> "$D/server.log" 2>&1
fi
npx vite build >> "$D/server.log" 2>&1 || echo "vite build failed; serving the last build" >&2
exec node "$W/server/index.ts"

#!/bin/bash
# The desk did not start three times in a row (deploy/mac/run.sh counts). Tell the people who
# run it (CODINGER_NTFY, CODINGER_ALERT_CMD, as server/alert.ts does) and file an issue for the
# improvement loop, with the end of the start log. One issue for each distinct error: a second
# desk with the same error comments on the open issue. Plain bash, since node may be what broke.
#   start-failed.sh <checkout> <data folder>       DRY=1 prints and sends nothing
set -u
W=${1:?the checkout}; D=${2:?the data folder}
NAME=${CODINGER_AGENT_NAME:-Codinger}
HOST=$(hostname -s 2>/dev/null || hostname)
LOG=$D/launchd.log
# Keep the home folder and email addresses out of what leaves the machine.
scrub() { sed -e "s|$HOME|~|g" -e 's/[A-Za-z0-9._%+-]*@[A-Za-z0-9.-]*\.[A-Za-z][A-Za-z]*/<email>/g'; }
last=$(grep -v '^[[:space:]]*$' "$LOG" 2>/dev/null | tail -n 1 | scrub | cut -c1-300)
[ -n "$last" ] || last="(nothing in $(echo "$LOG" | scrub))"
# The same error with other numbers (a pid, a port) is the same error.
print=$(printf %s "$last" | sed 's/[0-9][0-9]*/N/g' | cut -c1-110)
tail_=$(tail -n 60 "$LOG" 2>/dev/null | scrub | cut -c1-400 | uniq -c | tail -n 20)
text="$NAME on $HOST does not start (3 tries in a row). Last line of its log: $last"
echo "[start-failed] $text"
[ -z "${DRY:-}" ] || { printf 'title: A desk does not start: %s\n%s\n' "$print" "$tail_"; exit 0; }

if [ -n "${CODINGER_NTFY:-}" ]; then
  case "$CODINGER_NTFY" in http://*|https://*) url=$CODINGER_NTFY ;; *) url=https://ntfy.sh/$CODINGER_NTFY ;; esac
  curl -fsS -m 15 -H "Title: $NAME" -H "Priority: high" -H "Tags: rotating_light" -d "$text" "$url" >/dev/null || echo "[start-failed] ntfy failed"
fi
[ -z "${CODINGER_ALERT_CMD:-}" ] || CODINGER_ALERT_TEXT=$text /bin/sh -c "$CODINGER_ALERT_CMD" || echo "[start-failed] the alert command failed"

# The issues repo, as server/store.ts finds it: the desk's settings, else the checkout's.
case "${CODINGER_ISSUES:-}" in off|0|false|no|OFF|Off) exit 0 ;; esac
repo_of() { tr -d '\n' < "$1" 2>/dev/null | sed -n 's/.*"issues"[[:space:]]*:[[:space:]]*{[^}]*"repo"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p'; }
if tr -d '\n' < "$D/settings.json" 2>/dev/null | grep -q '"issues"[[:space:]]*:[[:space:]]*null'; then exit 0; fi
repo=$(repo_of "$D/settings.json"); [ -n "$repo" ] || repo=$(repo_of "$W/workwith.json")
[ -n "$repo" ] || { echo "[start-failed] no issues repo: no issue"; exit 0; }
# Not again for the same error within a day (a desk that stays down is counted only once).
seen=$D/start-failed.last
if [ -f "$seen" ] && [ "$(sed -n 2p "$seen")" = "$print" ] && [ $(( $(date +%s) - $(sed -n 1p "$seen") )) -lt 86400 ]; then exit 0; fi
GH=${CODINGER_GH:-gh}
title="A desk does not start: $print"
commit=$(git -C "$W" log -1 --format='%h %s' 2>/dev/null | cut -c1-120)
body="**$NAME** on \`$HOST\` did not start three times in a row.

Checkout at: \`$commit\`

The end of its start log (the number in front: how many times in a row the line came):

\`\`\`
$tail_
\`\`\`

---
_Filed by the start script of $NAME (deploy/start-failed.sh)._
<!-- workwith-loop {\"by\":null,\"via\":\"start\",\"desk\":\"$NAME\"} -->"
n=$($GH issue list -R "$repo" --state open --search "\"$title\" in:title" --json number -q '.[0].number' 2>/dev/null)
if [ -n "$n" ]; then
  printf '%s\n' "$body" | $GH issue comment "$n" -R "$repo" --body-file - && printf '%s\n%s\n' "$(date +%s)" "$print" > "$seen"
else
  printf '%s\n' "$body" | $GH issue create -R "$repo" --title "$title" --body-file - && printf '%s\n%s\n' "$(date +%s)" "$print" > "$seen"
fi

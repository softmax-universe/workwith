# Codinger on a Mac on your tailnet

A Mac you keep on (a Mac mini at home) runs Codinger from a git checkout, on your Claude
subscription, at `https://<mac>.<tailnet>.ts.net`. `tailscale serve` gives it HTTPS and
names each person in `Tailscale-User-Login` (it strips one the browser sends), so replies
are signed by whoever wrote them. Who can reach it is your tailnet's ACLs: Codinger trusts
the header and checks nothing else.

Once, on the Mac: Homebrew, `brew install node tailscale`, Tailscale up (`sudo brew services
start tailscale; tailscale up`), Claude Code installed and logged in, Remote Login on.
Then, from a laptop with SSH to it:

```bash
deploy/mac/install.sh mini "ada@gmail.com=Ada,grace@gmail.com=Grace"
```

It clones the repository on the Mac (`~/dev/workwith`), writes `~/.codinger/desk.env` (the
settings, kept on a re-run), loads the launchd job `app.codinger.desk` and runs `tailscale
serve`. The first time, Tailscale prints a link to turn on Serve for the tailnet.

- **Changes from the laptop:** `git push mini main`. The checkout updates and Codinger
  restarts itself (`npm install` first if the packages changed). The push is refused while the
  Mac's checkout has uncommitted changes. `git push -f mini my-branch:main` tries a branch.
- **From GitHub:** Codinger's updater offers what's on origin/main every 10 minutes.
- **Made on the Mac:** commit there and push to GitHub (`gh auth login` on the Mac once), or
  fetch it from the laptop: `git fetch mini && git push origin mini/main:main`.
- **A second desk on the same Mac:** `NAME=hyperdesk PORT=4555 SERVE=8446 deploy/mac/install.sh
  mini`. It has its own checkout (`~/services/hyperdesk`), data (`~/.hyperdesk`, which its
  launchd job passes as `CODINGER_HOME`), job (`app.codinger.hyperdesk`), git remote
  (`git push hyperdesk main`) and URL (`https://<mac>.<tailnet>.ts.net:8446`), so one desk can
  work on Codinger while you talk to it from the other. Its recent folders and conversations to
  resume are only its own (`CODINGER_HISTORY=own`), though both share the user's Claude Code.
- **Settings:** edit `~/.codinger/desk.env`, then restart from the page or
  `launchctl kickstart -k gui/$(id -u)/app.codinger.desk`.

Notes:
- The job is a LaunchAgent, not a LaunchDaemon: Claude Code keeps its login in the Keychain,
  so someone must be logged in to the Mac. `sudo pmset autorestart 1` brings it back after a
  power cut (with automatic login, it comes all the way back).
- `CODINGER_SUPERVISED=1` (in `desk.env`): a restart only stops the server, handing busy
  sessions on, and launchd starts the next one; `run.sh` builds the page first. Sessions and
  tasks run in their own process groups, so they outlive the server.
- Logs: `~/.codinger/launchd.log`, `~/.codinger/server.log`.
- **A desk that does not start:** `run.sh` counts the starts in a row that did not get to a
  server that listens for a minute. At the third, `deploy/start-failed.sh` sends the alert
  (`CODINGER_NTFY`, `CODINGER_ALERT_CMD`) and files an issue with the end of `launchd.log`, the
  home folder and email addresses taken out; one issue for each distinct error.
  `DRY=1 bash deploy/start-failed.sh <checkout> <data folder>` prints what it would send. A
  `run.sh` from an older install is replaced by the checkout's when the server starts, unless
  somebody changed it.
- **Desks on one Mac look after each other** (server/desks.ts): each writes a card in
  `~/.config/codinger/desks` and asks the others each minute if they answer. When one is silent
  for five minutes, the first desk to see it sends the alert and starts a session, "Doctor:
  <name> does not answer", with the logs and the rule to repair only what can be undone. One
  doctor for each time a desk is down. `CODINGER_DOCTOR=off` in `desk.env`: this desk starts
  none. After you remove a desk, delete its card.
- A page that a server on the Mac serves (a dev server, a backend): an agent's `show_artifact`
  with its localhost url shares the port on the tailnet with `tailscale serve --https=91xx`,
  through a small proxy that names the host as localhost (server/ports.ts). The share ends
  when the server stops listening. `tailscale serve status` lists them.

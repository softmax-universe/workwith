# Build a listener

Listen puts what people say in a room into the timeline of one session. Codinger does not
record or transcribe: a **listener** does, a program of yours on a computer with a microphone.
This page says what a listener must do, so you can build one with any speech recognition.

Turn Listen on with `"listen": true` in the settings of the desk. Each session then shows
**Listen here** above its message box. Until then, the two routes below answer 404.

## The two routes

A listener talks to the desk at the address you open it at (`http://127.0.0.1:4555`, or the
name your proxy gives it). It needs the same access as the page, and no key of its own. Both
routes take and give JSON.

### `GET /api/listen`: which session listens

Ask every 1 to 2 seconds. Send the header `x-listen-worker: <a name for this listener>`
(80 characters at most): the page then shows "Listening" and the name. A listener that did not
ask for 10 seconds shows as "No listener runs".

```json
{
  "target": "k3f9x2",
  "worker": { "name": "laptop", "seen": 1766000000000 },
  "speakers": { "x1-3": "Alex Example" },
  "room": { "count": 3, "names": ["Alex Example", "Sam Example"] },
  "lines": [{ "t0": 1766000012000, "name": "Sam Example" }]
}
```

- `target`: the id of the session that listens, or `null` when none does.
- `speakers`: the names the user gave your voices, by the `cluster` you sent.
- `room`: how many people are in the room and who, when the user said so.
- `lines`: single lines the user named, by the `t0` you sent. Use them to correct a voice.

You can ignore `speakers`, `room` and `lines`: they only help a listener that tells voices apart.

### `POST /api/listen/segments`: what you heard

```json
{
  "target": "k3f9x2",
  "segments": [
    { "text": "Shall we start?", "t0": 1766000012000, "t1": 1766000013400,
      "cluster": "x1-3", "speaker": "Alex Example?" }
  ]
}
```

- `target`: the session id that `GET /api/listen` gave when the words were said.
- `text`: one utterance, 4000 characters at most. A segment with no text is dropped.
- `t0`, `t1`: when the utterance started and ended, in milliseconds since 1970 (UTC), by the
  clock of the listener. `t0` is required. Keep that clock right: the desk compares `t0` with
  the time of a Stop.
- `cluster` (optional, 40 characters at most): your id for the voice, the same for each line
  of that voice. The user can then name the voice with a click. End it in `-<number>`.
- `speaker` (optional): your guess of the name. End it in `?` when you are not sure.

The answer:

```json
{ "ok": true, "taken": 1, "dropped": 0, "target": "k3f9x2" }
```

A session that does not exist gives 404. When the post fails (the desk restarts now and then),
keep the segments and send them with the next ones.

## Stop

**The microphone must be open only while `target` is not `null`.** When `target` changes:

1. Close the microphone at once.
2. Transcribe the audio you already have, and post it with the old `target`.
3. If the new `target` is a session, open the microphone for it.

The desk also holds the Stop itself. It takes a segment only for the session that listens, or
for a session that stopped when the segment's `t0` is before the stop. It drops the rest and
counts them in `dropped`. So a listener cannot post to a session of its own choice, and one
that records after Stop gets nothing into the timeline. `dropped` above 0 means your listener
missed a Stop or its clock is wrong.

## What the desk does with a segment

Each segment is one line in the timeline of the session, with its time and its voice. Claude
does not get it at once: the lines it has not heard go with the user's next message, or when
the user presses **Send now**.

## A small listener

This one reads lines you type and posts them as speech. Put your recognition where `input()` is.

```python
import json, threading, time, urllib.request

SERVER = "http://127.0.0.1:4555"

def call(method, path, body=None):
    req = urllib.request.Request(SERVER + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"content-type": "application/json", "x-listen-worker": "typed"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read() or b"{}")

target = None
def poll():
    global target
    while True:
        try: target = call("GET", "/api/listen").get("target")
        except OSError: target = None          # no answer: stop
        time.sleep(1.5)
threading.Thread(target=poll, daemon=True).start()

while True:
    text = input()                             # your microphone and recognition go here
    now = int(time.time() * 1000)
    if target:                                 # never record or post while no session listens
        print(call("POST", "/api/listen/segments",
                   {"target": target, "segments": [{"text": text, "t0": now, "t1": now}]}))
```

# Build a listener

Listen puts what people say in a room into the timeline of one session. Codinger does not
record or transcribe: a **listener** does, a program of yours on a computer with a microphone.
This page says what a listener must do, so you can build one with any speech recognition.

Turn Listen on with `"listen": true` in the settings of the desk. Each session then shows
**Listen here** above its message box. Until then, the two routes below answer 404 with
`{ "error": "Listen is off on this desk: …", "listen": "off" }`. Log that once, and keep your
lines to send later: nothing takes them. The page of the desk then shows that a listener tries
to reach it, with a button to turn Listen on.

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
  "plugged": false,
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
  the time the user plugged the ears of the session.
- `cluster` (optional, 40 characters at most): your id for the voice, the same for each line
  of that voice. The user can then name the voice with a click. End it in `-<number>`.
- `speaker` (optional): your guess of the name. End it in `?` when you are not sure.

The answer:

```json
{ "ok": true, "taken": 1, "dropped": 0, "plugged": false }
```

A session that does not exist gives 404 (with no `listen` in the answer). Send the
`x-listen-worker` header here too: the page shows the name. When the post fails (the desk restarts now and then),
keep the segments and send them with the next ones.

## Two kinds of listener

To record and to have a session receive are two things, and the desk keeps them apart.

**A listener that follows the desk** records only for the session that `GET /api/listen` names.
The user steers it from the page: **Listen here** makes a session the `target`, and
**Stop the listener** makes the `target` `null`. When `target` changes:

1. Close the microphone at once (or stop sending, if you record for another purpose too).
2. Transcribe the audio you already have, and post it with the old `target`.
3. If the new `target` is a session, record for it.

**A listener that chose its session itself** posts to a session id you gave it, and need not
ask `GET /api/listen`. Each session takes segments by default, so nobody has to press
**Listen here** first. It can record as long as it likes. For 2 minutes after a post, the
session shows "Listening (sent by <your name>)".

## Plugged ears

The user can plug the ears of a session (**Plug ears** in its Listen bar). The session then
drops each segment and each frame whose `t0` is after that moment, from any listener, and counts
it in `dropped`. Segments said before it still go in, so a listener that transcribes a few seconds
behind loses nothing. This is the user's way to keep speech out of a session while a listener
records on.

`plugged` is in the answer to each post, and in `GET /api/listen` for the `target`. While it is
`true`, your segments for that session go nowhere. You can go on recording or pause: that is
your choice. **Listen here** unplugs the ears of the session.

## Frames of a whiteboard

A camera can send pictures of the whiteboard in the room the same way. The program that owns
the camera posts a frame when the board changed. It can be the listener, or a program of its own.

### `POST /api/listen/frames`: what the camera saw

```json
{
  "target": "k3f9x2",
  "frames": [
    { "image": "data:image/jpeg;base64,/9j/4AAQ...", "t0": 1766000012000, "note": "left board" }
  ]
}
```

- `target`: the session id, as for segments.
- `image`: one picture as a data URL: PNG, JPEG, GIF or WebP, 5 MB at most. A JPEG about
  1600 pixels wide is enough to read handwriting.
- `t0`: when the camera took the picture, in milliseconds since 1970 (UTC). It is required.
- `note` (optional, 400 characters at most): what you know about the picture, for example which
  board it shows.
- One post can hold 40 MB at most.

The answer:

```json
{ "ok": true, "taken": 1, "same": 0, "dropped": 0, "bad": 0, "plugged": false }
```

- `same`: frames with the same bytes as the last frame of the session. The desk does not keep them again.
- `dropped`: frames taken after the user plugged the ears of the session. Plugged ears keep
  frames out too.
- `bad`: frames with no picture the desk can use, or no `t0`.

Do not send video. Compare each picture with the last one you sent, and send it only when the
board changed (a camera never gives the same bytes twice, so the desk cannot do this for you).
Wait until a person who writes has moved away from the board. One frame each 10 seconds at most
is a good limit.

Each frame is one picture in the timeline of the session. Claude gets the frames it has not
seen together with the speech, with their times between the lines of speech. It gets the last 4
frames at most with one message: the earlier ones stay in the timeline only.
Frames alone do not start an automatic turn (**Auto**): only speech does, and the frames go with it.

A program that sends only frames can ask `GET /api/listen` for the `target` too. If a listener
for speech runs also, leave out the `x-listen-worker` header: the page shows one name.

```python
import base64
frame = open("board.jpg", "rb").read()         # your camera goes here
print(call("POST", "/api/listen/frames", {"target": target, "frames": [
    {"image": "data:image/jpeg;base64," + base64.b64encode(frame).decode(), "t0": int(time.time() * 1000)}]}))
```

## What the desk does with a segment

Each segment is one line in the timeline of the session, with its time and its voice. Claude
does not get it at once: the lines it has not heard go with the user's next message, or when
the user presses **Send now**. With **Auto** on in the Listen bar, Claude also takes a turn
with them by itself, every so many minutes or words, whichever comes first.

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
    if target:                                 # this one follows the desk: no target, no post
        print(call("POST", "/api/listen/segments",
                   {"target": target, "segments": [{"text": text, "t0": now, "t1": now}]}))
```

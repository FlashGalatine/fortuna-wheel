# Fortuna wire protocol

Everything rides Streamer.bot's `General.Custom` channel as JSON broadcast with
`CPH.WebsocketBroadcastJson`, keyed by a `type` field. panel-core.js re-dispatches
each payload as a same-named window `CustomEvent` (detail = the payload object).

The transport also emits two local browser events. `fortuna:connection`
reports `online` and any discarded tokens on disconnect. `fortuna:receipt`
reports the local send token, action name, command, status, optional error
and the returned queue name. A receipt timeout leaves execution uncertain.
The dock waits for the matching [sidecar result](#fortunastatus--ephemeral-sidecar-status)
before clearing an edit. It discards the outbound queue on disconnect.

`?sbport=` accepts one to five decimal digits in the range 1–65535. Invalid
shortcuts fall back to loopback port 8080. An explicit `window.__SB_WS_URL`
takes precedence. Socket construction failures follow the reconnect delay.

## Connection check

A sidecar with `instance-name.txt` beside its active config waits for the
Streamer.bot WebSocket `Hello` on every connection. It requires an exact
`info.name` match before subscribing, processing commands or sending actions.
A mismatched or missing name stops that sidecar. A missing Hello times out
after five seconds and reconnects. An empty, multiline or unreadable name
file stops startup. Without a file the original immediate subscription
remains available. This check prevents accidental profile mix-ups. It does
not authenticate the server.

## The two Streamer.bot actions

| Action (exact name) | Role |
|---|---|
| `Fortuna Push` | Called by the sidecar with a `fortunaPayload` arg → persists it to the SB global `fortuna.payload` and broadcasts it. Called by panel-core with **no** arg on connect → re-broadcasts the persisted payload (the sync-on-connect replay SB doesn't have natively). |
| `Fortuna Command` | Receives `DoAction` arguments or a trigger and broadcasts a `fortuna:command` event. The [control channel](#fortunacommand--the-control-channel) describes the chat, reward and operator paths. |

## `fortuna:update` — the persisted wheel state

The sidecar broadcasts each wheel change through **Fortuna Push**.
A new overlay requests the saved update on connect. A replay can arrive
before a sidecar is running. Only a fresh status confirms that the
sidecar is answering. [Custom themes](THEMING.md) can use the same payload.

```json
{
  "type": "fortuna:update",
  "revision": 42,
  "generatedAt": "2026-07-16T20:04:00.000Z",
  "entries": [
    { "id": "e_a1b2", "label": "Win with no jumping", "tag": "bad", "source": "streamer" },
    { "id": "e_c3d4", "label": "chatter_99", "tag": "good", "source": "chat",
      "user": "chatter_99", "userId": "u99" }
  ],
  "entryMode": { "open": false, "maxEntries": 25, "windowSec": 120,
                 "closesAt": null, "liveUntil": null, "closedReason": null },
  "settings": { "removeOnDraw": false, "defaultChatTag": "good" },
  "spin": {
    "spinId": "s_mrn41x2a",
    "entryCount": 2,
    "segments": [
      { "label": "Win with no jumping", "tag": "bad" },
      { "label": "chatter_99", "tag": "good" }
    ],
    "selectedIndex": 1,
    "selectedEntry": { "id": "e_c3d4", "label": "chatter_99", "tag": "good", "source": "chat",
                       "user": "chatter_99", "userId": "u99" },
    "seed": 987654321,
    "startedAt": "2026-07-16T20:04:00.000Z",
    "durationMs": 5024,
    "extraSpins": 5,
    "state": "spinning"
  }
}
```

- `revision` rises with every change to the wheel. A `setSettings` change sends an
  update at the same `revision`, because the wheel itself hasn't changed.
- A timed drawing expires at `entryMode.closesAt`. For an untimed drawing
  `closesAt` stays null. The sidecar refreshes `liveUntil` every 10 seconds,
  30 seconds ahead of its clock, without advancing the revision. The overlay
  schedules local expiry, including during a disconnect. Untimed updates
  without a valid `liveUntil` cannot display an invitation. A clean stop
  tries to publish closed state. A restart always starts closed.
- Both limits apply on opening and after a list change. A retained viewer
  counts toward `maxEntries`, and every row counts toward 200. A full wheel or
  viewer list leaves the drawing closed with `closedReason` and no deadline.
  Opening at a limit also reports an error. Filling the last slot succeeds.
- The dock and sidecar cap labels at 80 grapheme clusters. A second limit of
  1,024 UTF-16 units bounds combining sequences at a complete cluster. The
  wheel shows up to 22 characters (14 above 16 slices), including the ellipsis.
  The result card uses the saved label.
- `tag` is `good | bad | neutral` — it selects the reveal effect (confetti /
  rain / glow).
- `spin` is `null` until the first draw. After that it holds the in-flight block
  (`state:"spinning"`) or the last revealed block (`state:"revealed"`): every later
  update re-carries the revealed block, including after `clearEntries` and a sidecar
  restart. Compare `spinId` to tell a new draw from a replay.
  `fortuna:status.spinning` says whether a spin is in flight. The sidecar
  sends one initial `spinning` update. The same spin can appear again in
  replays or subsequent edits. The sidecar schedules the `revealed` update
  for `durationMs` plus a 300 ms grace period.
  If `removeOnDraw` / per-spin `removeAfter` is set, the drawn entry is removed
  in the same revealed broadcast.
  A spin without a reveal expires 60 seconds after its expected landing.
  Paint the current list at rest. Never announce the embedded selection
  based on elapsed time. A restart cannot resume an interrupted draw.
- `entryCount` and `segments` freeze the wheel at spin time: the slice count, and
  each slice's `label` and `tag` in order. `selectedEntry` is embedded so the reveal
  survives entry mutations. `entries` stays live, because commands still work during
  a spin and removeOnDraw takes the winner off at the reveal. Paint the frozen
  `segments` until the result clears so the rotation lands on the winner.
  `paintedEntries()` in overlay/spin-math.js falls back to `entries` if an
  older payload lacks usable segments.
- The result stays visible for up to five minutes after landing. The sidecar
  records the update's `revision` as `spin.revealRevision`. A later wheel
  edit changes the revision and drops `segments`. The overlay clears the
  card, paints the current list and eases along the shorter arc to zero over
  one second. A viewer's `!entry` and automatic closure carry the reveal
  revision forward. Settings leave the revision unchanged. A legacy reveal
  without `revealRevision` uses only its age.
- Check `revealOnShow(payload, nowMs)` on every update. Also schedule a
  local refresh at `expiresAt(spin)` when it returns a future time. A
  reconnect after expiry starts at rest. Duplicate updates and resizes keep
  the current animation. A page can start the effect once for the current
  spin, up to ten seconds after landing. [Effect cleanup](THEMING.md#swapping-the-reveal-effects)
  follows dismissal or replacement of the effect.

### Spin determinism

The sidecar chooses the winner and animation parameters once.
Each overlay computes its rotation in [spin-math.js](../overlay/spin-math.js).

```
seg           = 2π / entryCount
center(i)     = (i + 0.5) · seg
jitter        = ((seed mod 1000)/1000 − 0.5) · 0.8 · seg     // stays inside the slice
θ (target)    = extraSpins·2π + (2π − center(selectedIndex) + jitter) mod 2π
progress p    = clamp((now − startedAt) / durationMs, 0, 1)
rotation(p)   = θ · (1 − (1−p)^5)                            // ease-out quintic
```

A client connecting mid-spin computes elapsed time from `startedAt` with
its own clock. After landing it waits for a confirmed reveal. A clock offset
changes the local animation, effect age and banner deadlines. The sidecar
schedules the reveal with a separate timer.

The dock compares lists and statuses independently. The overlay compares
wheel updates. Both prefer a newer `generatedAt` even if the revision
counter reset. At equal times, or with two undated legacy messages, a
lower revision loses. A message without a usable time cannot replace a
dated one. A backward clock step followed by a restart can leave the old
view in place. [Resynchronize and refresh the clients](OPERATIONS.md#clocks-and-replay).

## `fortuna:command` — the control channel

```json
{ "type": "fortuna:command", "command": "spin", "value": "{\"removeAfter\":true}",
  "origin": "chat", "user": "flash", "userId": "u1" }
```

The action assigns `origin`. The sidecar normalizes command names before
dispatch and result matching. Values retain their case except for clear scopes.

- **`operator`** covers the dock, Stream Deck and explicit action arguments.
  The dock and sidecar send `fortunaCommand` and `fortunaValue` alongside
  `command` and `value`. The reserved pair wins. Configure fixed arguments
  only in a separate action. Only operator calls can confirm a dock request.
- **`chat`** comes from a Command trigger with `commandId`. Ignore Command
  Cooldown. Restrict `!wheel` to moderators in Streamer.bot. Command accepts
  `openEntries`, `closeEntries`, `spin`, `addEntry`, `removeEntry`,
  `removeDrawn`, `status` and explicitly scoped `clearEntries`. It warns once
  and drops refused inputs. Standalone `!entry`, `!spin` and `!status`
  ignore viewer arguments. Restrict a separate spin trigger to moderators.
- **`reward`** identifies a spin with a Twitch `redemptionId`. A direct
  redemption ignores `rawInput`. An explicit command can select another
  operation. Reward Redemption Updated cannot spin, including an explicit
  spin from a wrapper. A final status of `fulfilled` or `canceled` also
  blocks a repeat unless the source is a new Reward Redemption. Select one
  reward and keep the request queue enabled. Kick needs a separate action.

For compatibility, if `origin` is missing the sidecar treats `user` or
`userId` as chat and otherwise assumes an operator. An older action cannot
distinguish a redemption from a viewer's spin or identify chat without
either viewer field. Refresh Command to get the complete policy. These
fields describe delivery and do not authenticate a WebSocket client.

Command logs record `status` and `__status` by name only. Other Command
lines are limited to 200 characters. The event still carries the full value.

The sidecar accepts these commands. `value` is a string, with JSON where indicated.

| Command | value | Typical source |
|---|---|---|
| `addEntry` | JSON `{label, tag?}` or plain text with optional trailing `\| good\|bad\|neutral` | control page / `!wheel addEntry …` |
| `removeEntry` | entry id or exact label (case-insensitive) | control page / `!wheel removeEntry …` |
| `setTag` | JSON `{id, tag}` | control page |
| `clearEntries` | `all` \| `chat` \| `streamer` (case-insensitive). A blank operator value defaults to `all`. Chat must specify the scope. | control page / `!wheel clearEntries chat` |
| `setEntries` | JSON array of `{label, tag?, source?, user?, userId?, id?}` — batched full replace; `[]` clears, and a list with nothing usable in it is refused. An `id` is kept only if it looks like one the sidecar made (`e_…`) and no earlier row holds it; any other row gets a new one | operator scripts |
| `openEntries` | JSON `{maxEntries?, windowSec?}` | control page / `!wheel openEntries` |
| `closeEntries` | — | control page / `!wheel closeEntries` |
| `entry` | Uses the viewer name supplied by the trigger. Only chat rows participate in duplicate detection. | chat `!entry` |
| `spin` | optional JSON `{removeAfter?: bool}` | control page / `!wheel spin` / Reward Redemption trigger |
| `removeDrawn` | — removes the last revealed spin's entry | control page / `!wheel removeDrawn` |
| `setSettings` | JSON `{removeOnDraw?, defaultChatTag?}` — batched. A change sends an update at the same `revision`; anything else sends only a status | control page |
| `status` | — request a `fortuna:status` snapshot | any |
| `__status` | reserved — the sidecar's own status relay (see below) | sidecar only |

**Viewer identity.** During an open drawing, a nonempty incoming `userId`
is compared with the IDs of existing chat rows. Without an ID, the sidecar
compares the chat user names case-insensitively. A manual label can match
a viewer. Different IDs can also produce the same display name. Use the
entry ID for unambiguous removal. Removing by label takes the first match.

**Clearing.** `chat` removes viewer rows and `streamer` removes manual rows.
`all` removes both. An empty or whitespace-only direct operator value means
`all`. Use an explicit scope in scripts. The current Command action drops
a missing or invalid chat scope with a log warning. The sidecar also refuses
blank chat scopes and unknown scopes. Clearing the list preserves the last
draw. It does not by itself close an open entry window.

**Redemptions.** A busy or empty wheel refuses a spin immediately. A
refused redemption names the viewer in the dock when the event supplies a
name or ID. It never queues a later draw or refunds automatically. A
successful spin closes the current drawing. List changes remain available
and affect the next wheel.

### Action queue

Put **Fortuna Command** and **Fortuna Push** on the same blocking queue.
A successful `DoAction` reply means the request was queued. It does not
confirm execution, storage or broadcast. A page serializes its own button
requests until a reply or timeout. Other pages, connect replays, chat,
redeems and sidecar messages can still arrive together.

The sidecar sends one action at a time. A matching receipt or an 800 ms
timeout releases the next send. Only unsent snapshots can replace one another.
Starting a spin closes the drawing in that same change. The start, reveal
and identified command outcomes stay ordered. On disconnect the sidecar
discards pending work and publishes the current wheel on reconnect. It
abandons an unfinished handshake after 5 seconds, pings every 20 seconds
and reconnects if the previous ping still has no reply.

Status includes `updateAt`, the `generatedAt` of the latest requested
wheel snapshot. Confirmation requires the same revision, an entry list
and the same instant to the millisecond. Streamer.bot can trim trailing
zeros from fractional seconds when broadcasting the update.
If Push is rejected or its broadcast does not arrive
within three seconds of sending, `replayPending` becomes true. The
sidecar reports the problem until it sees its latest update on the bus.
An unrelated successful command cannot clear it. The sidecar retries
the current snapshot once after a second. If delivery still fails,
subsequent status probes can request another snapshot at most once
every three seconds. Recovery never repeats an Add or a Spin.

We called the installed Command with pairs of distinct synthetic `!entry`
arguments on two Streamer.bot 1.0.7 installations. Each round started two
requests without waiting for the first reply. A pair passed when the
broadcasts contained both original viewer identities, once each.

| Sender | Nonblocking Default | Dedicated blocking queue |
| --- | ---: | ---: |
| One connection, back to back | 0/20 | 20/20 |
| Two connections, simultaneous sends | 1/20 | 20/20 |

Across connections, arrival order can differ. We used
synthetic viewer arguments over WebSocket. Twitch delivery was outside
this test. A separate
drawing on each installation used the served control page, real sidecar
and overlay. Two distinct viewers and one repeat produced two entries.
Refreshing during the spin preserved the winner and both pages showed
the same result. No channel points were spent.

## `fortuna:status` — ephemeral sidecar status

Status must never clobber the persisted update payload, so it rides the
`Fortuna Command` relay as reserved command `__status` with the JSON in `value`
(no third SB action). Sent after a state change, after a command that fails, after a
`setSettings` that changes nothing, when saves start or stop failing, after a throw
nothing else caught, and when the sidecar connects. An unknown command
reaching the sidecar reports a failure. An ignored `entry` (closed window
or duplicate) sends nothing. Send `status` to force a snapshot. The
control page probes every 10 seconds.

For an operator call to `addEntry`, `setTag`, `openEntries`, `closeEntries`,
`spin`, `removeDrawn`, `setSettings` or `status`, include a fresh `requestId`
in the JSON object inside both `value` and `fortunaValue`. Use 1–96 ASCII
letters, digits, underscores or hyphens. A command without other options can
send just this object. Older unmarked calls still work.

The corresponding status contains `result` with that ID, the command name,
`ok` and an optional failure `message`. Match both the ID and command.
This reports the operation in sidecar memory. Saving the file and relaying
the overlay are separate steps. No result is stored in the replay. A later
status without an identified command carries `result: null`.

Match the result separately from the snapshot. A late result can settle
the same pending request without replacing a newer status or draft.
A rejected tag edit reverts to the last reported row. Highlighted tags
are unconfirmed. Check the list after a timeout or disconnect.

Open entries and the settings controls wait for a valid status on each
connection. Spin also requires the current list, matching revision and
entry count, and no unresolved tag edit or replay fault. When present,
`updateAt` sets the earliest acceptable list timestamp. An untimed
drawing may renew that timestamp without changing revision.

```json
{ "type": "fortuna:status", "connected": true,
  "generatedAt": "2026-07-16T20:04:57.000Z", "revision": 12,
  "updateAt": "2026-07-16T20:04:56.999Z", "replayPending": false,
  "result": { "requestId": "dock-3", "command": "status", "ok": true },
  "entryCount": 7, "chatEntryCount": 4,
  "entryMode": { "open": true, "closedReason": null, "maxEntries": 25, "windowSec": 120, "secondsLeft": 63 },
  "ready": false, "spinning": false,
  "lastSpin": { "label": "chatter_99", "tag": "good" },
  "settings": { "removeOnDraw": false, "defaultChatTag": "good" },
  "lastError": "", "lastErrorAt": null }
```

`ready:true` = a viewer drawing closed with entries on the wheel: it filled up
(max reached), timed out, or was closed by hand. The control page pulses the Spin
button. It clears when a spin starts, a drawing opens, `clearEntries` runs, or the
wheel empties any other way. It stays off during a spin, so a drawing closed mid-spin
shows as ready after the reveal.

The dock shows `lastError` with `lastErrorAt` when a failure is dated.
A rejected status relay is reported on the next working request so an
error cannot trigger a response loop. The text can combine these notes
in order, separated by ` · `.

1. A load warning lasts until restart. This can include a damaged config
   or a discarded last draw.
2. A save warning lasts until a write succeeds.
3. A Push warning lasts until the sidecar sees the latest snapshot broadcast.
4. A refused redemption can name the viewer alongside a retained exception.
5. The latest command failure or exception appears last. The timestamp
   belongs to this final failure and is null for file warnings alone.

A recognized operator command other than `entry` or `status` clears the
command and redemption notes before it runs. File and Push warnings
have their own recovery conditions. Polls, timers and successful chat or reward calls leave the
notes in place. A new refusal can replace an earlier one. Exceptions stay
visible through subsequent refusals. The local `fortuna-sidecar.log` escapes
control characters and retains a recent tail of about 1 MiB.

## `fortuna:error`

A C# action that catches an exception broadcasts
`{ "type": "fortuna:error", "message": "…" }`. The dock displays
**Fortuna action failed** and the message. This event has no request
ID. It may come from another dock, a viewer or replay. Inspect the action
log and the current wheel before retrying. A rejected queue receipt,
an unconfirmed operation and a sidecar status note are separate cases.
See [dock diagnostics](OPERATIONS.md#read-the-dock).

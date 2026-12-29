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

## The two Streamer.bot actions

| Action (exact name) | Role |
|---|---|
| `Fortuna Push` | Called by the sidecar with a `fortunaPayload` arg → persists it to the SB global `fortuna.payload` and broadcasts it. Called by panel-core with **no** arg on connect → re-broadcasts the persisted payload (the sync-on-connect replay SB doesn't have natively). |
| `Fortuna Command` | Relay: DoAction args `{command, value}` → re-broadcasts `{type:"fortuna:command", command, value, user?, userId?}`. WS clients can't broadcast to each other, so every control surface rides this. Chat Command triggers attach directly: SB sets its own `command` (`!entry`) + `commandId`, which the action detects and maps — `!entry` → `entry`, `!wheel <cmd> [value…]` → first word of `rawInput` = command, rest = value. `user`/`userId` are relayed automatically. Any other chat command relays lowercased with the text after it dropped, so only `entry`, `spin` and `status` work as direct triggers. A Command Cooldown trigger relays nothing. A chat command starting with `__` is refused, because those are Fortuna's own. A Twitch Reward Redemption trigger attaches directly too: `redemptionId` with no `command` → `spin`, and the viewer's `rawInput` is never relayed. Reward Redemption Updated attached directly relays nothing: `__source` identifies it, and for any source other than the plain trigger's, a `rewardStatus` of `fulfilled` or `canceled` does too. A `command` set by a separate action (Set Argument, then Run Action) wins over that default. Kick rewards aren't detected, so they need a separate action. The sidecar and control page also send `fortunaCommand` + `fortunaValue`, reserved args the action reads first, so a Set Argument for `command` or `value` inside it can't rewrite Fortuna's own traffic. It still rewrites other calls, so never add one. |

## `fortuna:update` — the persisted wheel state

Broadcast on every state change; replayed on connect. **Nothing in it is
wheel-specific** — a Magic 8-ball theme is a valid consumer (docs/THEMING.md).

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
  "entryMode": { "open": true, "maxEntries": 25, "windowSec": 120,
                 "closesAt": "2026-07-16T20:06:00.000Z", "liveUntil": null, "closedReason": null },
  "settings": { "removeOnDraw": false, "defaultChatTag": "good" },
  "spin": {
    "spinId": "s_mrn41x2a",
    "entryCount": 8,
    "segments": [
      { "label": "Win with no jumping", "tag": "bad" },
      { "label": "chatter_99", "tag": "good" }
    ],
    "selectedIndex": 3,
    "selectedEntry": { "id": "e_c3d4", "label": "chatter_99", "tag": "good", "source": "chat" },
    "seed": 987654321,
    "startedAt": "2026-07-16T20:04:00.000Z",
    "durationMs": 6000,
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
  restart. Compare `spinId` to tell a new draw from a re-carried one;
  `fortuna:status.spinning` says whether a spin is in flight. The sidecar broadcasts
  once with `state:"spinning"` at spin start and again with `state:"revealed"` after
  `durationMs` (plus a 300 ms grace so every client's animation has finished).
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
  the current animation. Effects run once per spin per page, within ten
  seconds of landing.

### Spin determinism

The winner and every animation parameter are decided ONCE, in the sidecar.
Every overlay / OBS source derives the identical animation (overlay/spin-math.js):

```
seg           = 2π / entryCount
center(i)     = (i + 0.5) · seg
jitter        = ((seed mod 1000)/1000 − 0.5) · 0.8 · seg     // stays inside the slice
θ (target)    = extraSpins·2π + (2π − center(selectedIndex) + jitter) mod 2π
progress p    = clamp((now − startedAt) / durationMs, 0, 1)
rotation(p)   = θ · (1 − (1−p)^5)                            // ease-out quintic
```

A client connecting mid-spin computes elapsed time from `startedAt` and joins
the animation in progress (or jumps straight to the rest position). Multiple
OBS sources therefore always land on the same slice at the same moment.

## `fortuna:command` — the control channel

```json
{ "type": "fortuna:command", "command": "spin", "value": "{\"removeAfter\":true}",
  "user": "flash", "userId": "u1" }
```

Commands the sidecar understands (`value` is a string; JSON where noted):

| Command | value | Typical source |
|---|---|---|
| `addEntry` | JSON `{label, tag?}` or plain text with optional trailing `\| good\|bad\|neutral` | control page / `!wheel addEntry …` |
| `removeEntry` | entry id or exact label (case-insensitive) | control page |
| `setTag` | JSON `{id, tag}` | control page |
| `clearEntries` | `all` \| `chat` \| `streamer` | control page |
| `setEntries` | JSON array of `{label, tag?, source?, user?, userId?, id?}` — batched full replace; `[]` clears, and a list with nothing usable in it is refused. An `id` is kept only if it looks like one the sidecar made (`e_…`) and no earlier row holds it; any other row gets a new one | `!wheel setEntries …` / your own scripts |
| `openEntries` | JSON `{maxEntries?, windowSec?}` | control page / `!wheel openEntries` |
| `closeEntries` | — | control page / `!wheel closeEntries` |
| `entry` | — (label = the chatter's name; deduped by `userId`) | chat `!entry` |
| `spin` | optional JSON `{removeAfter?: bool}` | control page / `!wheel spin` / Reward Redemption trigger |
| `removeDrawn` | — removes the last revealed spin's entry | control page |
| `setSettings` | JSON `{removeOnDraw?, defaultChatTag?}` — batched. A change sends an update at the same `revision`; anything else sends only a status | control page |
| `status` | — request a `fortuna:status` snapshot | any |
| `__status` | reserved — the sidecar's own status relay (see below) | sidecar only |

Only `spin` is refused during a spin. The list commands, `openEntries` and `entry`
run as usual and change `entries`, so they show on the next wheel, not this one. A
spin closes an open drawing when it starts, and `entry` is ignored until one is open
again.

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
wheel snapshot. If Push is rejected or its broadcast does not arrive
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
and an ignored `entry` (closed window or duplicate) send none. Send `status` to force a
snapshot. The control page probes every 10 seconds.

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
  "result": { "requestId": "dock-3", "command": "status", "ok": true },
  "entryCount": 7, "chatEntryCount": 4,
  "entryMode": { "open": true, "maxEntries": 25, "windowSec": 120, "secondsLeft": 63 },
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

`lastError` carries a refused command, an exception or a failed action
receipt. A failed status relay is recorded for the next working request
to avoid an error loop. A later refusal can replace an earlier refusal.
An exception stays visible until the next operator command. File diagnostics
go to `fortuna-sidecar.log` beside the config. The sidecar escapes control
characters and keeps a recent tail when the log reaches 1 MiB.

- **What clears it:** the next `addEntry`, `removeEntry`, `setTag`, `clearEntries`,
  `setEntries`, `openEntries`, `closeEntries`, `spin`, `removeDrawn` or `setSettings`
  with no `user`. That only means it didn't come from chat: a control page click, but
  also a timed action nobody may be watching. A Stream Deck action counts if it sets no
  `user`, which hasn't been checked. If that command fails too, its own failure becomes
  the note. A sidecar restart also clears
  it, because it isn't saved.
- **What doesn't:** chat commands, `!entry` and redeems, which can land while nobody
  is looking; the page's own `status` probes, which run every 10 seconds regardless;
  an unknown command; and the timers behind a reveal or a timed drawing.

`lastErrorAt` is when it happened (an ISO time, `null` with no note). The control
page shows it, so an old note reads as a past event and not a current fault.

The text can also carry two standing notes about `config.json`, ahead of the latest
failure and joined with ` · `: one about how it loaded, which lasts until a restart,
and one while saves keep failing, which ends when a save lands. No command clears
either. The one about how it loaded covers a bad saved last draw as well as a damaged
file, and a file with both problems shows both. `lastErrorAt` dates only the failure
at the end of the text, and is `null` when the text holds only standing notes.

## `fortuna:error`

`{ "type": "fortuna:error", "message": "…" }` is broadcast by the C#
actions' catch blocks. The dock shows the error without attributing it to
a specific command. It may come from another dock, chat or a replay.

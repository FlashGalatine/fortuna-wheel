# Fortuna — a Wheel of Fate overlay, driven by Streamer.bot

Fortuna is a randomizer-wheel browser-source overlay (OBS, Streamlabs, or any
Chromium ≥ 80 streaming app): load it with names, objectives, or
stipulations, hit **SPIN**, and the wheel decelerates onto a result. Entries
carry a *good / bad / neutral* tag — a good draw pops confetti, a bad draw
pours rain, neutral gets a subtle glow (all re-skinnable). Viewers can enter
drawings from chat with `!entry` or spin the wheel with Twitch channel points.
Theme designers can restyle the wheel with
CSS variables or replace the whole presentation (Magic 8-ball, crystal ball…)
— see [docs/THEMING.md](docs/THEMING.md).

![The wheel](docs/shot-wheel.png)
![A revealed draw](docs/shot-reveal.png)

- **No cloud, no accounts** — everything runs on your machine over
  Streamer.bot's WebSocket.
- **Deterministic spins** — the sidecar picks the winner once; every OBS
  source derives the identical animation and lands on the same slice at the same
  moment, and the control page shows the drawn entry as text after the reveal
  ([docs/PROTOCOL.md](docs/PROTOCOL.md)).
- **State survives restarts** — entries, settings, and the last draw persist
  in `config.json`, and a stop during a save leaves the last whole one; overlays
  repaint on reconnect via a sync-on-connect replay.

## Pieces

| Piece | What it is |
|---|---|
| `overlay/wheel.html` | The OBS browser source (canvas wheel + effects) |
| `fortuna-shared/control.html` | Streamer control page (browser tab or OBS custom dock) |
| `fortuna-sidecar.mjs` | The one Node process — owns entries, timers, and the spin decision |
| `actions/*.cs` | Two tiny Streamer.bot C# actions (+ optional auto-start launcher) |
| `mock-sb-server.mjs` | A fake Streamer.bot for styling/dev with no SB install (`npm start`) |

## Setup

Requirements: [Streamer.bot](https://streamer.bot) 1.0.4+, Node ≥ 18, OBS.

First, get the code onto the machine that runs Streamer.bot — either

```
git clone https://github.com/FlashGalatine/fortuna-wheel.git
```

or click **<> Code → Download ZIP** on the repo page and extract it. The
`<repo>` paths below refer to that folder.

### 1. Streamer.bot servers

- **WebSocket Server** (Servers/Clients → WebSocket Server): Start it on
  `127.0.0.1:8080` with **Authentication OFF**.
- **HTTP Server** (Servers/Clients → HTTP Server): Start it on `7474` and add
  two Path → Folder maps pointing into this repo:

| Path | Folder |
|---|---|
| `fortuna-overlay` | `<repo>\overlay` |
| `fortuna-shared` | `<repo>\fortuna-shared` |

### 2. The two actions

Create two actions, each with a single **Core → C# → Execute C# Code**
sub-action, named **exactly**:

- `Fortuna Push` — paste [actions/fortuna-push.cs](actions/fortuna-push.cs), then click *Save and Compile*.
- `Fortuna Command` — paste [actions/fortuna-command.cs](actions/fortuna-command.cs), then click *Save and Compile*.

**Put both actions on one blocking queue.** In Streamer.bot's action
queues, create a queue named `Fortuna`, enable **Blocking** and assign
**Fortuna Command** and **Fortuna Push** to it. Leave Default and other
plugins alone. The optional launcher does not need this queue. Save the
configuration and verify both assignments after restarting Streamer.bot.

The control page, sidecar and chat can call the same action at once.
Overlapping runs can use another call's arguments. The panel's own queue
only waits for a receipt. In [off-stream checks](docs/PROTOCOL.md#action-queue)
on two 1.0.7 installations, 39 of 40 rapid pairs mixed viewer identities on
nonblocking Default. All 40 pairs kept both identities on the blocking
queue. Check the result on your installation with a practice
drawing, two distinct entries, a repeat entry and a refresh during the spin.
Confirm two viewers and one matching winner in the dock and overlay.

Optional: `Fortuna Sidecar Start`
([actions/fortuna-sidecar-start.cs](actions/fortuna-sidecar-start.cs), needs a
System.dll reference — instructions in the file header) so SB launches the
sidecar automatically.

### 3. Chat and channel point triggers (optional)

Add these triggers straight onto the `Fortuna Command` action — no Set Argument
sub-actions needed (the action detects them itself):

- **Command** `!entry` — viewers join an open drawing; `user`/`userId` are
  relayed automatically (one entry per viewer).
- **Command** `!wheel <cmd> [value…]` — mod controls: `!wheel openEntries`,
  `!wheel closeEntries`, `!wheel addEntry Run it back | bad`, `!wheel spin`.
  Restrict this trigger to moderators in SB: by default, anyone in chat can run a
  command, and this one can wipe the wheel.
- **Twitch → Channel Reward → Reward Redemption** — pick your reward; every
  redeem spins the wheel. Anything the viewer types is ignored. Use this trigger,
  not *Reward Redemption Updated*, which fires when you approve or reject a redeem.
  Attached here, Fortuna ignores it; a separate action that sets its own `command`
  still runs on every approve and reject. Test with a real redeem, because
  Streamer.bot's Test Trigger may not set the arguments Fortuna looks for. On
  Streamer.bot 1.0.7, Test Trigger on *Reward Redemption Updated* with no reward
  picked crashed Streamer.bot itself, so avoid it.

Kick rewards aren't detected yet, so attached here they do nothing. Use a separate
action, as described below.

**Updating an existing install:**

1. Get the new files (`git pull`, or extract the new ZIP over your folder).
2. Stop the sidecar by closing its window. If `Fortuna Sidecar Start` launched it,
   end its `node.exe` in Task Manager: it has no window, and a new copy exits
   without replacing a running one.
3. Paste the current `fortuna-command.cs` into the action and click *Save and Compile*.
   *Compile* alone only tests the code and doesn't save it.
4. If you added a *Set Argument* for `command` or `value` inside `Fortuna Command`,
   delete it and use a separate action, as described below. Updating doesn't remove it.
5. Start the sidecar again, reload the control page and any OBS docks, and refresh
   the wheel's browser source.

**Set a cooldown of at least 10 seconds on a spin reward** (in its Twitch
settings). A spin takes up to about 8 seconds, and a redeem is refused while the
wheel is spinning or empty, but the viewer still loses the points. A redeem also
closes an open viewer drawing when the spin starts.

**A reward that should do something else, or a Stream Deck button,** gets its own
action: *Set Argument* `command` (and `value` if needed), then *Run Action*
`Fortuna Command`. For example, `command` = `entry` lets viewers buy their way
into an open drawing. A redeem while entries are closed does nothing, and still
costs the points.

> **Never add a *Set Argument* for `command` or `value` inside `Fortuna Command`
> itself.** A fixed `command` rewrites every trigger and Stream Deck call that
> reaches the action: with `spin`, any viewer's `!entry` spins the wheel. A fixed
> `value` replaces every Stream Deck call's value. If the sidecar or action is out of
> date, it also rewrites Fortuna's own status messages, and the wheel spins on its
> own and never stops. An out-of-date control page spins it at every status check
> until you reload it.

### 4. Run the sidecar

Double-click `start-fortuna.bat` (installs deps on first run), or
`npm ci --omit=dev && npm run sidecar`. Fortuna needs guard port 7493.
If it is in use, check which program holds it before starting another copy.
For a hidden start, check `fortuna-sidecar.log` beside your config. It keeps
about 1 MiB of recent output, including viewer names and wheel labels. Keep
it private. Use Ctrl+C for an orderly stop so Fortuna can close an open
drawing and save the current list.

### 5. OBS sources

- **Wheel overlay**: Browser source → `http://127.0.0.1:7474/fortuna-overlay/wheel.html`
  (1920×1080 recommended).
- **Control page**: open `http://127.0.0.1:7474/fortuna-shared/control.html` in
  a browser, or dock it: OBS → Docks → Custom Browser Docks.

## Using it

> **Update the sidecar and dock together.** Restart the updated sidecar,
> copy `fortuna-shared` and reload the dock. A previous sidecar can apply a
> request without returning its ID. Check the wheel before repeating any
> unconfirmed action. See the [remediation plan](docs/REMEDIATION-PLAN.md)
> for the installation checks.

1. Add entries on the control page (or `setEntries` your own list) and tag them.
   Labels keep up to 80 whole characters. The wheel shortens long labels
   to fit the slices. The card shows the full saved label.
2. **SPIN.** The result card pops with the tag's effect. “Remove it from the
   wheel” appears under the last draw; or tick *remove the drawn entry
   afterwards* / the always-on setting for elimination-style wheels. The wheel
   keeps the original slices under the pointer through the reveal, even when
   the winner leaves the list. At the next operator change or after five
   minutes, the card clears and the current list eases back to rest in a
   second. Viewer entries, automatic closure and settings edits leave the
   result in place. Changes during a spin go on the next wheel.
3. **Viewer drawings** — Set the viewer cap and time window, click *Open
   entries*, and have viewers use `!entry`. Existing viewer entries count
   toward the cap. All entries count toward the 200-slice wheel. A drawing
   closes when either limit is reached or time runs out. The Spin button
   pulses when a drawing is ready. You decide when to spin.
   The overlay hides the invitation at the deadline. An untimed drawing
   needs a fresh signal from the sidecar at least every 30 seconds.

If the sidecar stops mid-spin, restarting it won't finish or retry that draw.
The overlay waits up to a minute after landing for an official result, then
returns to the current list without announcing a winner. Check the dock and
any pending redemption before deciding whether to spin again.

The dock highlights unsaved fields. Changes survive focus changes and
status checks. Press Escape in a field to restore the last confirmed value.
A submitted command might already have run. Settings unlock after the first
valid status and each sends only its own change. A drawing with **0** seconds
is untimed. Check the status and remaining space before inviting viewers.

If the dock reports **offline**, check the Streamer.bot WebSocket connection.
If an action fails, check its exact name and **Save and Compile**. If no
sidecar replies, check the running process and its selected endpoint.
A **Default** queue warning means both actions need a dedicated blocking
queue. Confirm blocking in Streamer.bot even when the warning is absent.
The dock keeps an unconfirmed Add draft. Reconnecting never resends a spin
or an addition.

## Dev / verification

For development use Node 20.10+ and `npm ci`. This installs the pinned
`playwright-core` driver. The sidecar still runs on Node 18 with only `ws`.
Run the two verification scripts one at a time. Each starts its own mock
on loopback and exits with an error if a required port is already in use.

- `npm start` — mock Streamer.bot (HTTP :7474 + WS :8080) with a landing page;
  `/mock/fixture` broadcasts a sample wheel, POST `/mock/push` any payload.
- `npm run verify` — offline checks for spin math determinism, the real
  panel-core against the mock (subscribe case, sync replay, serialized queue),
  HTTP maps, the mock's copy of the action's mapping, a real sidecar E2E (entry CRUD,
  `!entry` dedupe/limits, spin lifecycle, list changes during a spin, channel point
  redeems, the Drawing ready flag and error note, hostile chat JSON, restart
  persistence, config saves under a burst, a kill, a stalled write and a held
  file, starts on a config that's damaged, can't be read or has no entries list, a bad
  saved config, crashes chat can't reach), and both Command and Push against a
  stub `CPH`. The launcher is compiled only. Full coverage needs Windows and
  the .NET Framework's `csc.exe`. An **INCOMPLETE** result lists skipped checks.
  The mock also exercises queue receipts, overlapping calls, errors and replay
  with two subscribers. Verify real deliveries separately in Streamer.bot.
- `npm run verify:render` — real-pixel checks in a system Edge/Chrome,
  including wheel paint, landing, effects, the return to rest, wide and
  emoji labels, stale replays, two docks, editing across polls, rejected
  requests, reconnects and timed expiry with the real sidecar.
  Writes gitignored PNGs.
- `npm run shots` — regenerates the docs screenshots.

## Ports

| Port | What |
|---|---|
| 8080 / 7474 | Streamer.bot WebSocket / HTTP (or the mock's mimics) |
| 7493 | Sidecar single-instance guard (`FORTUNA_GUARD_PORT`) |
| 7478 / 8084 / 7494 | verify-suite off-default ports |

## Author & support

Built by **Ashe "Flash" Galatine**.

- Email — [AsheJunius@gmail.com](mailto:AsheJunius@gmail.com)
- X — [@FlashGalatine](https://x.com/FlashGalatine) · BlueSky — [@projectgalatine.com](https://bsky.app/profile/projectgalatine.com)
- Twitch — [FlashGalatine](https://www.twitch.tv/FlashGalatine)
- Support — Patreon [ProjectGalatine](https://www.patreon.com/ProjectGalatine) · CashApp [$ProjectGalatine](https://cash.app/$ProjectGalatine)

## Credits & license

MIT — see [LICENSE](LICENSE). Sole runtime dependency is
[ws](https://github.com/websockets/ws) (MIT). See
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

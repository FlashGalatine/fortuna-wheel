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

- **Local control.** Fortuna uses the Streamer.bot WebSocket on your PC.
- **One result per draw.** The sidecar picks the winner and the animation
  parameters. Each browser uses the same starting time. Keep OBS and the
  sidecar on one PC or synchronize their clocks. A slow overlay clock can
  show the result before the wheel lands. A fast one can hide an open
  drawing early. If the clock moves backward, an older timestamp can also
  make an update look stale. [Clock recovery and replay](docs/OPERATIONS.md#clocks-and-replay)
  explains when to reload.
- **Saved state.** The sidecar restores entries, settings and the last
  revealed draw from `config.json`. A reconnect replays Streamer.bot's
  last update. Check the dock for a live connection before taking entries.

## Pieces

| Piece | What it is |
|---|---|
| `overlay/wheel.html` | The OBS browser source (canvas wheel + effects) |
| `fortuna-shared/control.html` | Streamer control page (browser tab or OBS custom dock) |
| `fortuna-sidecar.mjs` | The one Node process — owns entries, timers, and the spin decision |
| `actions/*.cs` | Two tiny Streamer.bot C# actions (+ optional auto-start launcher) |
| `mock-sb-server.mjs` | A fake Streamer.bot for styling/dev with no SB install (`npm start`) |

## Setup

Use [Streamer.bot](https://streamer.bot) 1.0.4 or later, OBS and Node.js.
The sidecar runs on Node 18. Use a supported Node release with the
[`writeFile` flush option](https://nodejs.org/docs/latest-v22.x/api/fs.html#fspromiseswritefilefile-data-options)
for stronger save protection. Node added it in 20.10.0 and 21.0.0.
On Node 18 the temporary file is still renamed after writing, but the
sidecar cannot request that its contents reach storage first. Keep a
backup before changing machines or switching profiles.

First, get the code onto the machine that runs Streamer.bot — either

```
git clone https://github.com/FlashGalatine/fortuna-wheel.git
```

or click **<> Code → Download ZIP** and extract it. The `<repo>` paths
below refer to that folder. For a specific release, check out its tag or
download that tag's ZIP. In the folder run `npm ci --omit=dev` to install
the locked runtime dependency before trying the hidden launcher.

**Upgrading or using two channels?** Start with the
[operator checklist](docs/OPERATIONS.md). Use separate folders for
independent wheels and protect existing state before starting either copy.

### 1. Streamer.bot servers

- **WebSocket Server** (Servers/Clients → WebSocket Server) uses
  `127.0.0.1:8080`. Fortuna currently requires an unauthenticated local
  connection. Keep the server on loopback. If the server requires
  authentication, leave its protections in place. The shared authentication
  work is deferred.
- **HTTP Server** (Servers/Clients → HTTP Server) uses port `7474`. Map only
  these two folders so the config and log stay private.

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

The optional [Fortuna Sidecar Start](actions/fortuna-sidecar-start.cs)
action starts the sidecar in the background. Replace `EDIT_ME` with the
absolute path to this installation's folder. Keep the `System.dll`
reference and click **Save and Compile**. The launcher checks the folder,
`fortuna-sidecar.mjs` and the installed `node_modules/ws`. It gives Node
five seconds to import the dependency in that folder before starting the
sidecar. If the import fails, run `npm ci --omit=dev` there. Check the dock
after launch to confirm the sidecar actually connected.

### 3. Chat and channel point triggers (optional)

Attach the commands you need directly to **Fortuna Command**. Configure
permissions in Streamer.bot before enabling them.

- **`!entry`** is open to viewers during a drawing. Extra text is ignored.
  One entry per viewer applies to chat entries only. A viewer you add by
  hand can still enter through chat and have two slices. Check for matching
  names before a draw.
- **`!wheel`** is for moderators only. It accepts `openEntries`, `closeEntries`,
  `spin`, `addEntry`, `removeEntry`, `removeDrawn` and `status` in any letter
  case. Try `!wheel addEntry Run it back | bad` or `!wheel SPIN`.
- Clearing from chat requires **`!wheel clearEntries chat`**, **`!wheel
  clearEntries streamer`** or **`!wheel clearEntries all`**. A missing or
  unknown scope leaves the wheel unchanged. Keep `setEntries`, `setTag` and
  `setSettings` on the operator controls. Check the action log for refusals.

For an optional spin reward, choose **Twitch → Channel Reward → Reward
Redemption** and select the **specific reward** for the wheel. Check the
Criteria column. **Any** can match unrelated rewards. Leave the trigger off
if you have no dedicated reward. Viewer text is ignored. Leave **Reward
Redemption Updated** disconnected. Approving or rejecting a request must
never start another spin.

**Set a cooldown of at least 15 seconds** and keep requests in the Twitch
request queue. A spin takes 5–8 seconds plus the reveal. A busy or empty
wheel immediately refuses a redemption and shows the viewer and reason in
the dock. It never retries or refunds automatically. Check the result and
reject a refused request in the queue to return points.

Test only with an approved redemption on the selected reward. **Test Trigger**
may omit required arguments. On Streamer.bot 1.0.7, testing **Reward Redemption
Updated** without a selected reward crashed the application.

Kick rewards aren't detected yet, so attached here they do nothing. Use a separate
action, as described below.

### Updating an existing installation

The current lockfile includes `ws` 8.23.4, which addresses
[GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr).
The batch file only installs missing dependencies. Update each installation
explicitly and restart its sidecar. The post-1.0.34 changes include a new
launcher preflight. Keep matching Command and Push actions.

1. Close entries and wait for the reveal and any outstanding save. Back up
   the [files and Streamer.bot state](docs/OPERATIONS.md#before-you-change-anything).
   Stop this installation's sidecar. Use Ctrl+C in its window or identify
   the exact hidden process before ending it.
2. Update the files together and run `npm ci --omit=dev`. Verify the locked
   version with `npm ls ws --depth=0`. Keep local wheel data,
   `instance-name.txt` if used, and the correct launcher path.
3. Update an older Command with `fortuna-command.cs`. If using the launcher,
   paste the new `fortuna-sidecar-start.cs` even if you installed 1.0.34.
   Restore the local `BUNDLE` and
   `System.dll` reference. Choose **Save and Compile** for each. **Compile**
   alone does not save the code. Verify the existing **Fortuna Push** against
   the supplied source and test replay. A matching Push needs no update.
4. Recheck the blocking queue, moderator restriction, reward selection and
   any custom commands. Move fixed `command` or `value` arguments out of
   **Fortuna Command** into separate actions.
5. Start just the intended sidecar, reload the dock and refresh the OBS
   browser source. Confirm the correct list and test removal, a scoped
   clear and a single draw off stream.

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

After setup, choose **one** start method. Use `npm run sidecar`,
double-click `start-fortuna.bat`, or run **Fortuna Sidecar Start**.
The batch file installs dependencies if the `ws` package is missing.
Fortuna needs guard port 7493. If it is in use, check which program holds
it before starting another copy.
For a hidden start, check `fortuna-sidecar.log` beside your config. It keeps
about 1 MiB of recent output, including viewer names and wheel labels. Keep
it private. Use Ctrl+C for an orderly stop so Fortuna can close an open
drawing and save the current list.

**When two installations take turns on the same ports**, give each one
a separate folder, including its own `config.json`. In each folder put the
exact Streamer.bot instance name on one line in `instance-name.txt` beside
the active configuration. Use different names. Restart the sidecar after
changes. A mismatched name stops the sidecar before it can send a wheel.
[Switch profiles off stream](docs/OPERATIONS.md#switch-profiles) and
verify the intended list and last result before making the source visible.
Keep both local files out of Git.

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

**Clearing the wheel.** *Clear viewer entries* removes chat rows and
keeps manual entries. *Clear ALL* asks for confirmation. The
[`clearEntries` command](docs/PROTOCOL.md#fortunacommand--the-control-channel)
also supports clearing only manual rows with `streamer`. Always give it
a scope. A blank operator value clears everything.

If the sidecar stops mid-spin, restarting it won't finish or retry that draw.
The overlay waits up to a minute after landing for an official result, then
returns to the current list without announcing a winner. Check the dock and
any pending redemption before deciding whether to spin again.

Open entries and settings unlock after the first valid status on each
connection. A drawing with **0** seconds is untimed. Check the limits and
remaining space before inviting viewers. Spin waits for current entries,
matching status and confirmed tags. If the list remains out of sync,
[check Fortuna Push](docs/OPERATIONS.md#recover-a-missing-wheel-update).

The dock highlights unsaved fields. Edits survive focus changes and
polls. Escape restores the confirmed value in a draft field. A rejected
row tag reverts to the last confirmed value. After a timeout or disconnect,
check the list before retrying. The submitted command may have run.

If the dock reports **offline**, check the Streamer.bot WebSocket connection.
If an action fails, check its exact name and **Save and Compile**. If no
sidecar replies, check the running process and its selected endpoint.
A **Default** queue warning means both actions need a dedicated blocking
queue. Confirm blocking in Streamer.bot even when the warning is absent.
The dock keeps an unconfirmed Add draft. Reconnecting never resends a spin
or an addition. A saved list alone cannot tell you whether the sidecar
is online. See [diagnostics and recovery](docs/OPERATIONS.md#read-the-dock).

## Dev / verification

For development use Node 20.10+ and `npm ci`. This installs the pinned
`playwright-core` driver. The sidecar still runs on Node 18 with only `ws`.
Run the two verification scripts one at a time. Each starts its own mock
on loopback and exits with an error if a required port is already in use.

- `npm start` starts the mock on HTTP 7474 and WebSocket 8080 by default.
  Those are also the live ports. Use the [isolated practice setup](docs/OPERATIONS.md#practice-without-a-live-bot)
  when a real bot is present. The mock supports `/mock/fixture` and a POST
  to `/mock/push`.
- `npm run verify` — offline checks for spin math determinism, the real
  panel-core against the mock (subscribe case, sync replay, serialized queue),
  HTTP maps, the mock's copy of the action's mapping, a real sidecar E2E (entry CRUD,
  `!entry` dedupe/limits, spin lifecycle, list changes during a spin, channel point
  redeems, the Drawing ready flag and error note, malformed chat and operator data, restart
  persistence, config saves under a burst, a kill, a stalled write and a held
  file, starts on a config that's damaged, can't be read or has no entries list, a bad
  saved config, crashes chat can't reach), and both Command and Push against a
  stub `CPH`. Launcher tests run the preflight against temporary copies of
  the installed package, including the Node import. They never start a
  sidecar. Full coverage needs Windows and the .NET Framework's `csc.exe`.
  An **INCOMPLETE** result lists skipped checks.
  The mock also exercises queue receipts, overlapping calls, errors and replay
  with two subscribers. Verify real deliveries separately in Streamer.bot.
- `npm run verify:render` — real-pixel checks in a system Edge/Chrome,
  including wheel paint, landing, effects, the return to rest, wide and
  emoji labels, stale replays, two docks, editing across polls, rejected
  requests, reconnects and timed expiry with the real sidecar.
  Writes gitignored PNGs.
- `npm run shots` — regenerates the docs screenshots.

## Ports

The [override table](docs/OPERATIONS.md#ports-and-overrides) covers
the sidecar, mock and browser settings. The test-only duration override
belongs in a disposable process.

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

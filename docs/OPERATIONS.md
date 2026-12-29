# Operating Fortuna

Use this guide with the [setup instructions](../README.md#setup). Keep OBS
off stream while you change profiles, rehearse a drawing or restore state.

## Before you change anything

1. Confirm the active Streamer.bot instance name, ports and OBS collection.
   Close entries. Wait for any spin to finish and any save warning to clear.
   Record the list, previous result, current program and preview.
2. Stop only this wheel's sidecar. Prefer Ctrl+C in its console. For a hidden
   launch, verify the process holding the guard port belongs to this wheel.
   Other plugins also run Node. Closing Streamer.bot can leave the sidecar
   trying to reconnect.
3. Keep a private backup for each profile. Save the working release, config,
   `instance-name.txt` if present, and the persisted `fortuna.payload` global.
   Retain any recovery copies. The log, config and replay can contain viewer
   information. Keep them outside the two HTTP mappings.
4. Save the three action sources if present, launcher folder, references,
   queue assignments, command permissions, reward selections and enabled
   flags. Record the HTTP folder mappings, dock URL, OBS browser source URL,
   dimensions and scene placement. Protect unrelated work before updating.

### What survives a restart

| Location | Contents | When it matters |
| --- | --- | --- |
| `config.json` | Entries, limits, settings, revision and the last revealed draw | The sidecar loads this file and starts with entries closed. A missing file normally seeds the three example rows. |
| `fortuna.payload` | Streamer.bot's last published update | A connecting page asks **Fortuna Push** to replay this string. It may be older than the config or still show an interrupted spin. |
| Dock status | Current connection, settings, refusals and request results | The sidecar answers a fresh status request. Local edits and unconfirmed commands need operator review after reconnect. |

The replay is **not a config file**. For example, its draw field is `spin`
while the config stores `lastSpin`. If the config is missing on an existing
installation, protect the replay **before** starting the replacement. The
first Push can replace it with the example wheel. Recover the matching
backup or verify a migration in a private copy. Keep the entry window closed
and carry forward only a confirmed result.

## Switch profiles

For independent shows, use two complete folders and distinct Streamer.bot
instance names. Copied installations can have the same instance ID. Each
folder needs its own dependencies, data, launcher path and both HTTP
mappings. Map `fortuna-overlay` to `overlay` and `fortuna-shared` to
`fortuna-shared` within that installation.

Put the exact instance name from Streamer.bot's General settings into
`instance-name.txt` beside the active config, one line in UTF-8. If using
`FORTUNA_CONFIG`, use separate **directories** for independent profiles.
The name file and log are shared by files in a single directory. The
[connection check](PROTOCOL.md#connection-check) runs on every reconnect.
Changing the file requires a sidecar restart. Using the same name for both
installations defeats the check.

1. Follow the [backup steps](#before-you-change-anything). Close the old
   dock and hide the wheel. Stop the first bot before the other takes
   ownership of the same HTTP and WebSocket ports.
2. Start the intended bot. Verify its name, mappings, dedicated blocking
   queue and the launcher's `BUNDLE` and `System.dll`. Run **Fortuna Sidecar
   Start** once, or use the console in that bot's folder. Check the log's
   startup path and the connection message.
3. Reload the dock and refresh the OBS browser source. Their URLs can be
   identical across profiles. Verify the new list, settings, closed entry
   window and previous result. A cached page may still show the first show.
4. In a rehearsal, use distinct practice labels in each profile. Open a
   timed drawing for two, submit a repeat between two distinct chat entries,
   and check it closes at two viewers. Refresh during a spin. Confirm one
   winner in the dock and OBS. Restart, switch back and repeat. Check that
   no practice entries or pending spins remain before going live.

Keep `!entry` open to viewers and `!wheel` restricted to moderators.
**Clear viewer entries** leaves manual entries in place. A manual row can
have the same label as a viewer. Check both the total and the viewer count.
Only enable a spin reward with a specific selection. Leave **Any** and
**Reward Redemption Updated** disabled. Synthetic calls exercise the relay
without testing a real user's permissions, points or refund.

## Clocks and replay

The browser subtracts `startedAt` from its local time. The sidecar sets a
separate reveal timer for the spin duration plus 300 ms. A browser clock
two seconds behind can start the animation late and still receive the
reveal before it lands. Timed drawing deadlines, untimed renewals, result
expiry and the effect window all depend on wall time.

Keep both processes on the same PC or synchronize their system clocks.
After a backward clock correction or profile change, a page may ignore an
update that looks older than its last `generatedAt`. Resynchronize first,
reload the dock, refresh the browser source and check the current result
before issuing another command. A lost reveal never justifies an automatic
second spin. See [spin timing](PROTOCOL.md#spin-determinism).

## Recover a missing wheel update

If Spin is unavailable or the dock reports a failed **Fortuna Push**, pause
the drawing. Check that Push is enabled and compiled and shares a blocking
queue with **Fortuna Command**. The sidecar retries the current snapshot
once. Leave the dock connected for the next status check so it can request
another update if needed. No Add or Spin is repeated.

Wait for the warning to clear. Confirm the names, tags, count and most
recent winner before continuing. Reloading a dock alone can fetch the same
old list. If the warning persists, close entries, let the draw and any save
finish, [back up the wheel](#before-you-change-anything) and restart only
its sidecar. Reload the dock and refresh the OBS source.

## Read the dock

| Symptom | What to check |
| --- | --- |
| **Streamer.bot offline** | Check the WebSocket endpoint and current bot. The page retries the connection. |
| **No reply from the Fortuna sidecar** | The socket opened but a status probe went unanswered. Check the launcher folder, dependency, guard port, instance name and log. A replayed list alone does not confirm startup. |
| **Waiting for the current wheel** | Check [Push and replay](#recover-a-missing-wheel-update). Spin waits for the current list and status to agree. |
| Highlighted tag | The change is unconfirmed. A refusal restores the last confirmed tag. Check the row after a timeout or reconnect. |
| Open entries disabled | Wait for a valid status and check the limits. If the sidecar stays silent, check the launcher and the connection. |
| **Default queue detected** | Put Command and Push together on one dedicated blocking queue. A custom name alone does not tell the dock whether Blocking is enabled. |
| Action rejected or **Fortuna action failed** | Check the exact action name, enabled state, references, **Save and Compile**, and the action log. A broadcast error may belong to a different client. |
| **Unconfirmed** | Verify the actual list or winner first. A receipt means Streamer.bot queued a call. A timeout can leave the outcome unknown. Reconnecting will not retry the command. |
| Busy or empty redemption | Check the named viewer and handle the request manually in the reward queue. No later spin or refund happens automatically. |
| Load or save warning | Protect the original data. Check access, free space and file locks. A failed save retries. If the sidecar could not read or protect the original, it holds saves until you fix the problem and restart. |

The sidecar writes a sibling temporary file and then renames it over the
config. An interrupted write can leave the previous **complete** save.
The most recent edit may still be pending. See the [Node requirements](../README.md#setup)
for flush support. A damaged file can be copied to `config.json.bad` or a
numbered variant before recovery. Never treat `.tmp` as a completed save.

## Ports and overrides

The launcher inherits its process environment. Check it when a working
console launch behaves differently from the hidden action.

| Setting | Read by | Default and effect |
| --- | --- | --- |
| `SB_WS_URL` | Sidecar | Full WebSocket address. A nonempty value takes precedence over `SB_WS_PORT`. |
| `SB_WS_PORT` | Sidecar and mock | 8080 on loopback. The mock uses it for the listener. |
| `SB_HTTP_PORT` | Mock | 7474. Does not reconfigure Streamer.bot's HTTP server. |
| `FORTUNA_CONFIG` | Sidecar | Path to the installed folder's `config.json`. Prefer an absolute path in an existing private directory. |
| `FORTUNA_GUARD_PORT` | Sidecar | 7493 on loopback. Changing the port does not separate data. Never let two processes write the same config. |
| `FORTUNA_SPIN_MS` | Sidecar | Unset for normal 5–8 second spins. A positive number overrides the duration in milliseconds for testing. |
| `?sbport=` | Browser pages | WebSocket port on loopback. Use 1–65535. Invalid values fall back to 8080. It does not change the HTTP port in the URL. |
| `window.__SB_WS_URL` | Browser pages | A full address set before `panel-core.js` overrides the query parameter. |
| `window.__SB_SYNC_ACTION` | Browser pages | Defaults to `Fortuna Push`. Use the exact action name when customizing a theme. |
| `?sbdebug=1` or `window.__SB_DEBUG` | Browser pages | Enables browser diagnostics. Keep any captured viewer data private. |

## Practice without a live bot

Use a separate clean copy of the same tag and two fresh PowerShell windows
in that folder. The example uses the verification ports. Stop this practice
session before running either suite. Keep the production mapping, config
and name file outside this copy. The mock does not send a Streamer.bot
instance name.

In the first window, install the runtime dependency and start the mock.

```powershell
npm ci --omit=dev
$env:SB_HTTP_PORT = '7478'
$env:SB_WS_PORT = '8084'
npm start
```

Check that the mock is listening on both of those ports before continuing.
In the second window, choose a fresh directory and start the sidecar.

```powershell
$practice = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
$env:FORTUNA_CONFIG = Join-Path $practice.FullName 'config.json'
$env:FORTUNA_GUARD_PORT = '7494'
$env:SB_WS_URL = 'ws://127.0.0.1:8084/'
npm run sidecar
```

Open the [practice dock](http://127.0.0.1:7478/fortuna-shared/control.html?sbport=8084)
and [practice wheel](http://127.0.0.1:7478/fortuna-overlay/wheel.html?sbport=8084).
Keep the query string on **both** URLs so neither page contacts port 8080.
Verify the three examples. Add a uniquely named entry and spin. Compare the
card with the dock. Stop the sidecar with Ctrl+C. Run `npm run sidecar`
again in that same second window and confirm the list and previous draw.
Finally stop both processes and close the two practice shells.

## Roll back

Go off stream. Preserve any changes since the backup. Close the drawing,
stop the sidecar and take the affected source off program. Restore only the
matching profile's files, config, instance name and persisted replay.
Use **Save and Compile** for restored C# sources and check their references.
Restore the intended queue, command restrictions, folder mappings, dock and
OBS source settings. Keep unrelated changes intact. Do not re-enable an
unrestricted reward trigger. An older sidecar may lack the instance check.

Verify the old filenames and folder paths before starting. Run one sidecar.
Confirm that a fresh status and a reconnect agree on the original wheel and
last draw. Check the original program and preview, and remove only your
temporary test scene. Stop if an unexpected list appears. Compare the
backups and the running bot's identity before another launch.

# Fortuna remediation plan

The 28 December 2026 audit covered [`main` at `e4b6305`](https://github.com/FlashGalatine/fortuna-wheel/commit/e4b63052b83d113e64b269532803756fe20e9922). That revision still reported 1.0.12 and included changes since release commit `c0ff3a2`. [Version 1.0.20](../CHANGELOG.md#1020--2026-12-28) includes those changes.

**Before the next viewer drawing, verify the action queue, the submitted limits and the space left on the wheel.** At the audit baseline, in a browser test, the operator entered 50 viewers and 60 seconds. After a routine status refresh, the page requested 25 places with no timeout. A full wheel could also invite viewers to enter and then refuse them.

The 18 November review covered this same commit. Of its 16 findings, 15 were active and FOR-14 stays deferred. The three December additions brought the total to 18 active items and one deferred. Install the FOR-01, FOR-02 and FOR-18 changes together before relying on a viewer drawing. Check FOR-17 and FOR-19 on each installation.

**Handoff · 28 December 2026.** The sprint branches address all 18 active findings. FOR-14 remains open for shared authentication. The operator accepted synthetic chat and reward tests for both installations. See [Sprint 7](#sprint-7--verify-installation-and-handoff) for the installation results and [Operating Fortuna](OPERATIONS.md) for switching and recovery.

**Pre-merge follow-up.** The installation results below cover the tagged
builds through 1.0.34. With the eight review fixes, the Sprint 5 branch
passed **551/551 standard checks and 138/138 browser checks** on Windows.
An isolated drawing kept its 50-person, 60-second limits. A rejected Push
blocked Spin until all three eligible names were visible. The saved draw
agreed with the recovered list. We also checked the three generated
screenshots and compiled the launcher against incomplete dependency copies.

These corrections still need deployment. Refresh the optional launcher
alongside the sidecar, shared browser files and overlay. Keep the local
folder and profile selector for each wheel. See the [upgrade steps](../README.md#updating-an-existing-installation).

The findings and inventory below describe the audit baseline. Dated notes in each sprint record later work.

## What the review reproduced

### FOR-02 · The control page loses drawing limits and sends unloaded settings

Use the real [control page](../fortuna-shared/control.html) and [transport](../fortuna-shared/panel-core.js) with a simulated WebSocket. Send a closed drawing status with `maxEntries=25` and `windowSec=0`. Type 50 and 60, tabbing out of each field. Repeat the original status at the indicated point. Click **Open entries** once and inspect the outgoing `value` and `fortunaValue` arguments.

| Repeat status arrives | Cap sent | Seconds sent |
| --- | ---: | ---: |
| No repeat | 50 | 60 |
| After leaving Max entries, before typing the time | 25 | 60 |
| After leaving both fields | 25 | 0 |
| On the page's own 10-second poll, before submission | 25 | 0 |
| After submission | 50 | 60 |

The page removes edit protection on blur. An incoming `__status` then replaces the input. The [sidecar](../fortuna-sidecar.mjs) accepted the 25/0 request with `closesAt` and `secondsLeft` both null. No timer was armed.

Before the first status, changing either setting sent **both** fields. Checking **Always remove drawn entries** also sent `defaultChatTag: "good"`. Applying that packet changed a saved neutral tag to good. Selecting a tag first also sent `removeOnDraw: false`.

### FOR-01 and FOR-18 · Opening and closing a drawing

- **FOR-01.** We opened a drawing, added one viewer, sent one `spin` and withheld action replies. Before the reveal, the sidecar sent Push and status twice. The first pair said closed and ready. The second said spinning. A successful `DoAction` reply acknowledges queueing. It cannot prove execution or serialize another client, a chat trigger or a reconnect. Overlapping runs could lose an entry. The test did not measure real chat traffic.
- **FOR-18.** Reopen with one retained viewer and a cap of one. The drawing reported open until a different viewer tried to join. With 200 manual entries and a viewer cap of 25, the next viewer got no slice. The sidecar reported a full wheel but left the drawing open with zero viewer entries. The viewer cap and total wheel capacity are separate limits.

### FOR-03, FOR-04, FOR-05 and FOR-11 · What the operator and viewers see

| Isolated browser case | Observed result |
| --- | --- |
| Add while disconnected, then in a separate run reject the request and send `fortuna:error` | The text cleared in both runs. The disconnected page showed an offline message. The rejected request still showed ordinary status. |
| Deliver a newer entry list followed by an older one | The control page reverted. The overlay kept the newer list. |
| Reveal D on ABCDE, remove the drawn entry, then add F | The card and pointer agreed on D at reveal. With the card gone, the [wheel](../overlay/wheel.js) painted ABCEF at the previous angle and pointed to E. The draw itself was correct. |
| Replay a timed drawing after expiry, or a spin 90 seconds past its expected end without a reveal | The entry banner stayed visible. The overdue spin still painted its frozen list. |
| Place an emoji across the 22-character label truncation boundary | The painted text contained an unpaired surrogate. Moving the emoji one position earlier kept it intact. |

## Streamer.bot integration review at the audit baseline

Both Streamer.bot 1.0.7 installations have one enabled copy each of Fortuna Command, Fortuna Push and Fortuna Sidecar Start. Command and Push share the nonblocking Default queue. The saved permissions allow `!entry` for viewers and restrict `!wheel` to moderators. The Push logic matches the reviewed source. Both profiles map the same folders. Neither launcher has a startup trigger.

| Check | Installation A | Installation B |
| --- | --- | --- |
| **FOR-17** · Saved [Command](../actions/fortuna-command.cs) compiled against the [stub CPH](../tools/action-harness.cs) | 35 of 41 mapping cases passed. Five reserved-command cases and one cooldown case failed. | 41 of 41 passed. Saved logic matches the reviewed revision. |
| Trigger inventory | An extra moderator test command is bound to Command. Both reward event types are present without a specific reward selected in the saved data. | Only the two intended chat triggers were attached. No direct reward trigger. |
| Evidence available | The running action list matched the three enabled records. All seven browser files returned HTTP 200 and matched the mapped files. | Saved actions and folder mappings checked offline. A live request remains to be tested. |

Neither profile has a Command Cooldown trigger attached. Neither has a separate probe action to delete. A blank reward selection does not establish what the service will deliver. A successful stub run cannot verify the active compiled code, trigger permissions, queue execution or a real redemption.

**FOR-19 · Switching profiles can carry state forward.** Both launchers use the same bundle. By default the sidecar uses one `config.json` and reconnects to the same local endpoint. Against a replacement mock connection it republished the fixture list, open drawing and last spin. A fresh process closes the drawing on load but can still restore the list, settings and last result. No live transfer between installations was observed. Decide whether state should be shared before switching. Test with disposable lists and separate `FORTUNA_CONFIG` paths or bundles when the shows need independent state.

## Findings from source review

| Area | Audit baseline |
| --- | --- |
| FOR-06, FOR-07, FOR-12 | The [relay](../actions/fortuna-command.cs) forwards a redemption as a spin. A busy or empty wheel refuses it. Moderator subcommands retain their original case, have no allowlist and can clear the list with a blank scope. The relay logs entire status and list messages. |
| FOR-08, FOR-09, FOR-10 | The transport uses the port parameter without checking its range. A failed socket constructor can stop retries. Repeated starts can make identical recovery copies. A hidden launch reports process creation before the sidecar is ready. |
| FOR-13, FOR-15, FOR-16 | Only chat entries participate in viewer deduplication. The [theme guide](THEMING.md) describes cancellation on every update, while the wheel cancels on reveal dismissal or replacement. The sidecar and overlay use separate clocks to schedule the reveal and animation. |

## Work in delivery order

Start with installation checks and the test harness. Implement the sidecar before the dock and overlay so they can use its new results. Group the C# changes in Sprint 5, skip Sprint 6 and verify both installations in Sprint 7.

### Sprint 0 · Check each installation off stream

**28 December 2026 · Queue verification passed on both installations.** The [paired-call results](PROTOCOL.md#action-queue) improved from 1/40 to 40/40. We verified a timed drawing, two distinct entries, one duplicate, one reveal, refresh during the spin and exact restoration of both saved payloads. Each spin still sent two initial updates before the refresh. Sprint 2 owns that part of FOR-01. A saved untimed drawing from weeks earlier still had its open flag set. Include that replay in FOR-05. The older Command, test binding and reward settings remain unchanged. Twitch chat overlap and redemptions remain untested.

Back up the actions, permissions, trigger bindings, queue assignments and wheel state. Work on one instance at a time. Confirm the serving folders, selected endpoint, intended state sharing and launcher path before starting a sidecar. Check whether the test command is still needed. Never delete a similarly named action on the strength of an old inventory.

Put **Fortuna Command** and **Fortuna Push** together on one dedicated blocking queue per installation (FOR-01). Document the setup and correct the version-specific advice in the [protocol](PROTOCOL.md). A queue name alone cannot prove blocking. Keep the launcher separate. Compare concurrent calls on a disposable instance. If approved, compare two distinct chat accounts over several rounds. Record actual chat and synthetic results separately.

**Exit check.** For each installation record the queue mode, one entry per distinct viewer, the status and update after a change, a spin with one reveal and a refresh during the spin. Verify no hang and no lost or duplicated command. Reconcile FOR-17 before relying on the older action in a real drawing. Record unavailable live checks as pending.

### Sprint 1 · Make the tests reliable

**28 December 2026 · Verified on Windows.** The original controls below exposed two false passes. In an isolated copy the corrected suite failed separately for a suppressed removal, a 60-second window, a withheld status, a missing spin update and an early mock exit. All three tools refused occupied ports without touching their owners. Interrupting the runner released all three ports. After `npm ci`, the restored suites passed **417/417 standard and 31/31 render checks** with no skips. These include 54 C# checks and 11 Windows file checks. The screenshot tool also produced all three images in a temporary folder.

A disposable copy of the suite still passed all 398 checks after omitting the remove-by-label command and changing the one-second drawing to 60 seconds. The removal assertion matched a previous list while three entries remained. The timer assertion passed in 2 ms with the window still open and no new closed-and-ready status. Only the test inputs and observation logging changed.

- In [verify.mjs](../verify.mjs), look only at events received after each operation. Fix the removal and timed-close checks. Make `statusAfter` and [the render suite's](../verify-render.mjs) `nextUpdate` fail on timeout. Require a fresh reply for claims that nothing changed.
- Refuse occupied test ports, check that this run's child processes survive startup and clean up only those children on exit or interruption. Include [the screenshot tool](../tools/shots.mjs). Pin the browser driver and report skipped checks separately.
- Bring the [mock](../mock-sb-server.mjs) closer to the installed service. It already replies before dispatch but always returns success. Include queue information, an unknown-action failure, delayed execution, optional overlap, errors and connect replay to all subscribers. Match [Push](../actions/fortuna-push.cs) trimming and validation. Exercise Command and Push exceptions with the C# harness and compile the [launcher](../actions/fortuna-sidecar-start.cs) without running it.

**Exit check.** Suppress the removal, delay closure beyond the assertion timeout, withhold a reply and occupy a test port in separate trials. Each must fail for the intended reason. Restore the controls and run both suites. Capture the December failures before fixing them and add their assertions with the corresponding fixes.

### Sprint 2 · Deliver consistent sidecar state

**28 December 2026 · Sidecar checks passed.** FOR-01, FOR-09, FOR-10 and FOR-18 passed the isolated Windows run with **445/445 standard and 31/31 render checks**, including delayed, unrelated and absent receipts, a backlogged reveal, a failed action, reconnect, both limits, clean stop, quiet renewal, repeated damaged starts and a missing pong. The legacy command arguments remain alongside the reserved pair. [Identified results](PROTOCOL.md#fortunastatus--ephemeral-sidecar-status) and the untimed deadline are available for Sprints 3 and 4. This run used the mock. Keep installation and real chat verification separate.

- **FOR-01.** Close the drawing and start a spin as one state change. Keep one send in flight, release it on a matching receipt or an 800 ms timeout and discard unsent work on disconnect. Combine only snapshots that replace earlier ones. Keep the spin start, reveal and command outcomes. A queue receipt still leaves execution unconfirmed.
- **FOR-18.** Check both limits on open and whenever the list changes. Refuse an already full drawing or close it immediately with a reason. Close on the last available slot even when manual entries take up space. Preserve the list and make readiness, timer, status and banner agree.
- **FOR-09 and FOR-10.** Keep one backup per distinct damaged file, retain the existing save protections and test repeated starts. Escape control characters and cap the local log at about 1 MB. Exclude logs from Git. Report port conflicts accurately. Use a handshake timeout and a 20-second ping to detect stalled connections.
- Prepare FOR-04 and FOR-05. Surface failed action replies without an error loop. Send closed state on orderly shutdown where possible. Current status messages have no request identifier. Provide a way to match an edit to its outcome across two docks and to tell whether an untimed drawing is still live.

**Exit check.** Under delayed replies and overlap, one spin on an open drawing emits one initial Push/status pair and a separate reveal. Verify the retained-viewer case, 199 and 200 manual entries, an edit that fills the wheel, restart, stalled socket, action failure and config recovery. Test both current and older pasted actions.

### Sprint 3 · Keep edits and report failures

**28 December 2026 · Dock checks passed.** FOR-02, FOR-04 and FOR-08 passed **445/445 standard and 88/88 render checks** on Windows with no skips. The five timing cases each sent one 50/60 request. Two separate Edge docks also ran against a real sidecar on the mock. One edited settings while the other drafted limits across the normal poll. That drawing closed after 60.003 seconds. Layout checks covered ten widths from 320 to 760 pixels. Install the Sprint 2 sidecar before refreshing the dock so it can match results.

- **FOR-02.** Keep changes from the first keystroke until the sidecar confirms that edit or the operator cancels it. Mark unsaved fields, let Escape revert a field and preserve edits made during a save. Disable settings until the first valid status after each connection. Send only the changed setting. A queue receipt, an unrelated status or an update from another dock cannot confirm an edit.
- **FOR-04.** Distinguish offline transport, rejected requests, action errors and a silent sidecar. Match failures by request where possible. Keep an unsent or rejected Add, ignore old lists and warn when a response reports Default. On timeout or disconnect preserve the draft, show uncertainty and avoid replaying a spin or addition.
- **FOR-08.** Accept only decimal ports in range 1–65535 for the local shortcut. Fall back to the default on invalid input and retry construction failures. Keep the explicit endpoint override.

**Exit check.** All five timing cases must send exactly one 50/60 request. Verify a real expiry in the mock setup, intentional zero, both setting orders, two docks, late responses, a second edit, rejection, Escape and reconnect. Check the control page and overlay with invalid and valid port settings.

### Sprint 4 · Show the right wheel between spins

**28 December 2026 · OBS review passed.** FOR-03, FOR-05 and FOR-11 passed **448/448 standard and 111/111 render checks** on Windows with no skips. With D removed and F added, the wheel kept D through the reveal, then returned to zero on ABCEF. The browser tests cover independent expiry timers, a new spin during the return, whole characters, and up to 200 slices. An offline OBS projector showed the correct winners and effects on 5, 8 and 18 slices. The owner approved all three samples, including the effects, easing and label fit. The temporary scene and input were removed. Production sources remain unchanged.

- **FOR-03.** Keep the frozen winner through the reveal. When the card clears, ease back to zero rotation in about a second and paint the current list. Verify the D-to-E case, including resize and replay.
- **FOR-05.** Hide the banner at `closesAt` even without another update. Reject stale replays. For an untimed drawing, test loss of the liveness signal separately from a valid quiet drawing. Retire an unrevealed spin a minute after its expected end. Never invent a winner or retry an interrupted spin.
- **FOR-11.** Preserve whole characters at both label limits, fit text between hub and rim and read styles once per draw.

**Exit check.** Check final angle, correct announcement, removal, stale state, old payloads, emoji and wide labels in the browser suite. Review a normal-duration spin, effects, return to rest and label fit in OBS off stream.

### Sprint 5 · Update the actions together

**28 December 2026 · Installed and verified on both profiles.** FOR-06, FOR-07, FOR-12 and FOR-17 passed **544/544 standard checks and 113/113 browser checks** on Windows with no skips. The mock and Command agreed on 73 cases. Both saved Command and launcher implementations passed **92 checks per installation**, including the original Push implementations. Both launched the correct sidecar and preserved the dedicated blocking queue, references and moderator restrictions.

Installation A's two **Any** reward triggers are now disabled. Installation B remains unbound. The operator accepted synthetic chat and redemption evidence for both profiles. No Twitch messages, points transactions or live permission tests were performed. Each installation closed at two unique viewers, ignored a duplicate, kept the manual row on a scoped clear and showed the same single reveal in the dock and OBS. Busy and empty refusals named the affected viewer. Approval and cancellation caused no repeat.

The installations share a port and an instance ID. Each now has a separate folder and an exact instance name check before sending any wheel data. See [the connection check](PROTOCOL.md#connection-check) and the Sprint 7 handoff.

- **FOR-07.** Keep `!entry` open and `!wheel` moderator-only. Accept `openEntries`, `closeEntries`, `spin`, `addEntry`, `removeEntry`, `removeDrawn` and `status` regardless of case. Permit `clearEntries` only with an explicit `all`, `chat` or `streamer` scope. Keep full-list replacement and settings off the chat path. Enforce the rule in Command, preserve the distinction between chat and operator calls and report unknown commands.
- **FOR-06.** Retain immediate refusal for an empty or busy wheel. Identify the refused redeem to the operator. Recommend at least 15 seconds of reward cooldown and keep the Twitch request queue available for refunds. Do not enqueue an extra spin or promise an automatic refund.
- **FOR-12 and FOR-17.** Log status commands by name and limit other command logs to 200 characters. Preflight the launch folder, script and `ws` dependency. Ship a placeholder path. Preserve each local folder and `System.dll` reference. Update Command and the launcher if used with **Save and Compile**. Verify Push before deciding it needs a refresh.

**Exit check.** Test mixed-case names, explicit clear scopes and refused commands. Run them against the mock and both saved Command copies after installation. Verify viewer deduplication, moderator restrictions, startup and one approved redemption on a specifically bound reward. An approval or rejection must not spin again. If no reward is configured, leave that check pending. Avoid **Test Trigger** on an unselected reward update.

### Sprint 6 · Deferred

**FOR-14** stays with the shared Streamer.bot authentication review. Skip this sprint and keep the item open.

### Sprint 7 · Verify installation and handoff

**28 December 2026 · FOR-13, FOR-15, FOR-16 and FOR-19 verified.** A clean Windows copy with only the runtime dependency passed **14/14 practice checks**. A manual label and a chat entry with the same text coexisted. Repeating the viewer did not add a slice. The dock, wheel and example theme agreed on one winner. Replay preserved the effect, clearing the result stopped it and a restart restored the list and previous draw with entries closed. Restoring a saved config also recovered its settings and revision.

The clean install also exposed [a high-severity advisory for ws](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) in the previous lockfile. We raised the dependency to 8.23.4 and verified the updated lockfile with `npm ci` and `npm audit`. The audit returned zero known vulnerabilities. Update dependencies in each folder and restart the sidecar. At that deployment the 1.0.31 action sources still matched. The follow-up changes the optional launcher.

| Check | Installation A | Installation B |
| --- | --- | --- |
| Independent data on launch | Seven entries, settings and previous result retained. Closed on return from B. | Seven entries, settings and previous result retained. The old untimed window closed. |
| Saved actions and HTTP mappings | 92 checks passed. Both maps served all seven expected files. Both unrestricted reward triggers disabled. | 92 checks passed. Both maps served all seven expected files. No reward triggers bound. |
| Synthetic drawing, mid-spin replay and restart | Closed at two distinct viewers. One matching result. Only A's test data returned. | Closed at two distinct viewers. One matching result. Only B's test data returned. |
| Wrong instance on the shared port | A's sidecar exited before sending data to B. | B's sidecar exited before sending data to A. |

We switched from A to B and back to A. Each mismatch released the guard and left the other bot's replay intact. We tested the dock in a browser and the wheel in temporary OBS previews off program. Both previews used the deployed URL and saved source dimensions. We removed the temporary scenes and checked program, preview, sources and outputs. No permanent scene or dock was added.

We rehearsed rollback in private copies, leaving both installations deployed. For each profile we compiled all three previous actions against the harness, checked references, queue, permissions, both mappings and seven original assets, and restored the exact prior replay. Neither installation had a prior config. The rollback retained the reward safeguards. Real Twitch delivery, permission enforcement and point transfers were outside the approved test.

With the [protocol example](PROTOCOL.md#spin-determinism), three isolated browser clocks agreed on the selected slice. At the scheduled reveal a clock two seconds behind still had 1.7 seconds of animation left. A clock two seconds ahead hid an invitation with a second remaining. All three ignored an older timestamp and accepted a fresh update after the revision reset. See [clock recovery](OPERATIONS.md#clocks-and-replay).

- **FOR-13.** Document that viewer deduplication covers chat entries only. A manually added label can match a viewer.
- **FOR-15 and FOR-16.** Correct the effect lifecycle, clear scopes, error reporting, environment overrides and release numbering. Distinguish Node 18 compatibility from the save flush available since Node 20.10. Document why animation, reveal and stale-update checks need synchronized clocks.
- **FOR-19.** Follow the README from a clean folder. Stop the previous sidecar before changing profiles. Check the intended config, stored Push replay, mapped files, launcher, dock and OBS source on each installation. Test a restart and a switch in both directions with distinguishable synthetic lists.

**Exit check.** Record results separately for both profiles. Confirm that only the intended state appears on reconnect, the viewer window closes at its limit, and rollback restores the original actions, state, mappings and scene. Identify any missing live evidence before declaring a profile ready.

## Verification and releases

Use Node 20.10+ for development. Run `npm ci`, then run `npm run verify` and `npm run verify:render` sequentially. Use a disposable config and the mock ports 7478, 8084 and 7494. Use Windows with the .NET Framework compiler and a supported Chromium browser for the full run.

The 28 December audit baseline passed **398/398 standard checks and 31/31 render checks**. Sprint 7 passed **544/544 standard checks and 113/113 render checks** on Windows with no skips. The clean installation, clock comparisons, deployment checks and rollback rehearsals are separate from those totals.

Keep one PR and tagged release per implementation sprint, stack dependencies in order and use merge commits after maintainer review. Update both changelogs and package versions together. Use the commit count before the release commit for the patch number. Maintain compatibility with the previous pasted actions for one release. The original planning PR carried no release, deployment or action changes.

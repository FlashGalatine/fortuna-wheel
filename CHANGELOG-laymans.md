# Coming in the next update

- The dock no longer warns that an update went missing when Streamer.bot shortens its timestamp.
- The dock waits for your saved limits before opening entries. Spin waits until the list matches the wheel.
- A missed wheel update can recover automatically. A rejected tag change goes back to its confirmed value, and late replies leave newer edits alone.
- The eight-ball example keeps a dismissed answer hidden. You can generate the three documentation screenshots again.
- If you use automatic startup, update **Fortuna Sidecar Start** and keep your local folder path. It now checks that Node can load the connection library.

---

# What's New in 1.0.34

*2026-12-28*

- **Update the wheel's connection library in each folder.** Stop the sidecar, update the files and run `npm ci --omit=dev`. Restart the sidecar for the channel you plan to use. If your Streamer.bot actions already match 1.0.31, you can keep them.
- Follow the [operator guide](docs/OPERATIONS.md) to practice a draw, switch channels without mixing wheels or restore a backup.
- Check how viewer names, manual entries and drawing limits interact. Learn what to do if the dock loses contact or the result appears before the wheel stops.

---

# What's New in 1.0.31

*2026-12-28*

- Moderators can use mixed case with `!wheel`. Clearing entries now requires a choice of `all`, `chat` or `streamer`.
- When the wheel is busy or empty, the dock tells you whose spin it refused so you can handle the refund. Approving or canceling a redemption will not spin the wheel again.
- Running two channels on one PC? Give each wheel its own folder and set the channel's Streamer.bot instance name in `instance-name.txt`. The sidecar will stop if the wrong bot answers.
- Update Command and the optional launcher in Streamer.bot together. The launcher now points out missing files before it starts.

---

# What's New in 1.0.28

*2026-12-28*

**The wheel stays on the winner.** Even when a winner leaves the list, their slice stays under the pointer until the result clears. The updated wheel then turns gently back to its starting position. Long names and emoji fit better, and expired invitations disappear even if the connection drops.

Update the sidecar, overlay and shared folder together. Restart the sidecar and refresh the OBS browser source and control dock. If the sidecar stops during a draw, check the result before spinning again.

---

# What's New in 1.0.26

*2026-12-28*

**The dock keeps what you type.** A status refresh no longer resets the viewer cap or changes a timed drawing into an unlimited one. Highlighted edits stay visible until confirmed. Press Escape in a field to restore the last confirmed value. If an addition stays unconfirmed, check the list before trying again.

Use the updated sidecar, copy the shared folder and reload the dock. Confirm both actions still share a blocking queue.

---

# What's New in 1.0.24

*2026-12-28*

**Drawings stop when the wheel fills.** Existing viewers count toward the viewer cap, and manually added entries also take up space on the 200-slice wheel. A spin now closes a drawing in one step. Interrupted connections recover automatically, and repeated starts on the same damaged file keep one backup. Keep the new local log private because it can include names and wheel labels.

Restart the sidecar with the updated file. Keep Command and Push on the same blocking queue. The dock and overlay updates follow separately.

---

# What's New in 1.0.22

*2026-12-28*

**Stronger checks for wheel updates.** The tests now catch a missing removal, a late timer and a silent wheel. They leave other programs using their test ports alone. The Windows starter skips the browser test tools on first install. No action needs to be pasted again.

---

# What's New in 1.0.20

*2026-12-28*

**Give Fortuna its own blocking queue.** Follow [step 2 of setup](README.md#2-the-two-actions) for both Fortuna actions. This helps prevent two quick entries from using the same viewer's name. The queue change alone requires no new paste.

This release also includes the earlier wheel alignment and save fixes. Update the files, restart the sidecar and refresh the wheel and control page. Check the cap and countdown when opening a drawing. The fix for a status refresh replacing those values is still pending.

---

# What's New in 1.0.12

*Released: November 1, 2026*

---

## ✨ New Features

- **Spin the wheel with channel points:** You can now attach a Twitch reward straight to the `Fortuna Command` action, and a redeem spins the wheel. Anything the viewer types when redeeming is ignored.
  - Set a cooldown of at least 10 seconds on the reward. A redeem is refused while the wheel is spinning or empty, and the viewer still loses the points.
  - A redeem also closes an open viewer drawing.
  - Approving or rejecting a redeem doesn't spin the wheel when the trigger is attached directly. A separate action that sets `command` still runs each time.
  - Use the Reward Redemption trigger, and test with a real redeem rather than Streamer.bot's Test Trigger. The README has the setup.

## 🐛 Bug Fixes

- **The wheel could spin on its own and never stop:** The old instructions made it easy to add a Set Argument for `command` inside `Fortuna Command`, which caused this. Once the action, sidecar, and control page are all updated, that setup no longer spins the wheel by itself. It's still wrong, though: with `spin`, any viewer's `!entry` spins the wheel, so remove it (see How to Update).
- **A command on cooldown could still run:** It's now ignored.
- **Viewer text could run as a command:** A viewer typing into a reward could clear the wheel, for example. Now only `!wheel` passes text on as a command.
- **Viewers could change how a spin worked:** Text typed after a command like `!spin` is now dropped.

## 🔒 Security Fixes

These fixes matter most if your `!wheel` command isn't restricted to moderators.

- **One chat message could stop the wheel's helper program:** The wheel then stayed down until someone restarted it. A bad message is now refused or logged instead. One kind of error could still stop the program, during a spin's reveal or when a timed drawing closes, but no known message causes it.
- **Chat could fake what the control page showed:** A message could make it look as if the helper program was running when it wasn't, or run script on the page. Fake status messages are now refused, and the page shows chat text, including wheel entries, as plain text.

Even with these fixes, anyone who can use `!wheel` can still clear the wheel, so **keep `!wheel` restricted to moderators**.

## ⚠️ Things That Changed

- Any Twitch reward already attached directly to `Fortuna Command` now spins the wheel when redeemed. Before, it did nothing or ran the viewer's text. That includes a reward that sets `rawInput` to a command: it now spins instead of running that command, so give that reward a separate action that sets `command`.
- Chat commands other than `!wheel` now ignore any text typed after them.
- If you set `rawInput` to a command with Set Argument, that no longer works. Set `command` from a separate action instead.
- A list of wheel entries with nothing usable in it is now refused instead of emptying the wheel. A completely empty list still clears the wheel on purpose.

## 🚧 Known Issue

- **The pointer can end up on a slice other than the winner the card names:** This can happen if the list changes during a spin or while the card is showing. It happens every time the winner is removed while the card is showing and other entries remain, whether at the reveal or with "Remove it from the wheel". The card's winner is the real result. A fix is in progress.

## How to Update

1. Get the new files (`git pull`, or extract the new ZIP over your folder).
2. Stop the helper program (the sidecar) by closing its window. If the `Fortuna Sidecar Start` action launched it, it has no window, so end its `node.exe` in Task Manager. Otherwise the old copy keeps running and the new one exits, so the fixes in it don't take effect.
3. Paste the new `fortuna-command.cs` into the `Fortuna Command` action and click Save and Compile. Compile alone only tests the code and doesn't save it.
4. If you added a Set Argument for `command` or `value` inside `Fortuna Command`, delete it and use a separate action that runs `Fortuna Command`. Updating doesn't remove it.
5. Start the sidecar again, then reload the control page and any OBS docks.

## What Hasn't Been Tested Live

Redeems, approvals, rejections, and a redeem with Skip Queue turned on all worked in testing on a real Twitch channel. All of them came from the broadcaster's account with no typed text, and not during a live broadcast.

Only `addEntry` was tried live with a message that used to stop the helper program. `setEntries`, `setTag`, and `openEntries` were tested offline only. The control page's plain-text fix was checked in a browser against a test server, not on Streamer.bot. Kick hasn't been tested live: Kick rewards aren't detected yet, so they need a separate action.

---

*For technical details, see [CHANGELOG.md](./CHANGELOG.md)*

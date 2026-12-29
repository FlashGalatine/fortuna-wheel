// The sidecar owns entries, drawing windows and spin decisions. Each overlay
// animates the same result from startedAt using its own clock. Keep clocks
// synchronized when running the sidecar and OBS on different machines.
//
//   outbound  on every state change → DoAction "Fortuna Push" with the
//             pre-serialized `fortunaPayload` (docs/PROTOCOL.md); the C# action
//             persists it to the `fortuna.payload` global and broadcasts it.
//             After a state change or a failed command → a fortuna:status
//             snapshot for the control page. An ignored "entry" sends none.
//             Status is ephemeral and must not clobber the
//             persisted update payload, so it rides the "Fortuna Command" relay
//             as the reserved command "__status" (value = status JSON); the
//             control page unwraps it and the sidecar ignores its own echo. No
//             third SB action needed.
//   inbound   subscribes to General.Custom and consumes
//             { type:'fortuna:command', command, value, origin?, user?, userId? }
//             broadcasts emitted by the control page, chat triggers and reward
//             redemptions via the "Fortuna Command" action.
//
// Commands: addEntry, removeEntry, setTag, clearEntries, setEntries,
//           openEntries, closeEntries, entry, spin, removeDrawn, setSettings,
//           status. (docs/PROTOCOL.md has the full table.)
//
// The default config.json starts from config.example.json. A restart restores
// entries, settings and the last revealed draw with the drawing closed. A local
// instance-name.txt beside the config requires a matching Streamer.bot Hello.
//
// Run start-fortuna.bat or npm run sidecar. See docs/OPERATIONS.md for setup.
// SB_WS_URL overrides the full socket address. Otherwise SB_WS_PORT selects
// the loopback port (8080). FORTUNA_GUARD_PORT defaults to 7493.
// FORTUNA_CONFIG selects the config path. FORTUNA_SPIN_MS is a positive
// test-only duration override in milliseconds. Leave it unset on stream.

import { appendFileSync, closeSync, constants, ftruncateSync, lstatSync, openSync, readSync, writeSync } from 'node:fs';
import { copyFile, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { randomInt } from 'node:crypto';
import { createServer } from 'node:net';
import { basename, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = process.env.FORTUNA_CONFIG || resolve(__dirname, 'config.json');
const TEMP_PATH = `${CONFIG_PATH}.tmp`;
const BAD_PATH = `${CONFIG_PATH}.bad`;
const EXAMPLE_PATH = resolve(__dirname, 'config.example.json');
const SB_WS_URL = process.env.SB_WS_URL || `ws://127.0.0.1:${process.env.SB_WS_PORT || 8080}/`;
// Require the guard even on a hidden start. A listener might be another
// Fortuna instance or an unrelated program.
const GUARD_PORT = Number(process.env.FORTUNA_GUARD_PORT) || 7493;

const MAX_ENTRIES = 200;
const LABEL_MAX_CHARS = 80;
const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const TAGS = ['good', 'bad', 'neutral'];
// What newId('e') makes. A saved id has to look like this to be kept: findEntry trims its
// key, so a blank or padded id could never match, and it tries ids first, so an id like
// "Alpha" would catch removal by another entry's label.
const ENTRY_ID = /^e_[\w-]{1,40}$/;
const REVEAL_GRACE_MS = 300; // reveal broadcast lands after every client's animation finished
const FILE_RETRY_MIN_MS = 50;
const FILE_RETRY_MAX_MS = 5000;
const FILE_RETRY_WARN_MS = 1000; // a wait this long is more than a scanner passing by, so say so
const SHUTDOWN_SAVE_WAIT_MS = 2000;

let config = {
  entries: [], // { id, label, tag, source: 'streamer'|'chat', user? , userId? }
  entryMode: { open: false, maxEntries: 25, windowSec: 0, openedAt: null },
  settings: { removeOnDraw: false, defaultChatTag: 'good' },
  lastSpin: null, // the last spin block, persisted at state:"revealed"
  revision: 0,
};

let activeSpin = null; // in-flight spin block (state:"spinning") + its timers
let revealTimer = null;
let windowTimer = null;
let leaseTimer = null;
let closedReason = null;
let stopping = false;
let result = null; // set only during a synchronous, identified dock command
let lastStamp = 0;
function generatedAt() {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return new Date(lastStamp).toISOString();
}
let entriesReady = false; // viewer drawing closed with entries on the wheel — control page highlights Spin
let lastError = ''; // the latest failure, kept until an operator command comes in (dispatch)
let lastErrorAt = null;
let lastErrorThrew = false; // a thrown error may be the only record of it, so a refusal can't replace it
let rewardNotice = ''; // a refused redeem still needs attention when an exception is pinned

let saveDirty = false; // the config changed since the last save started
let saveLoop = null; // the running save loop, if any; there is only ever one
let saveNote = ''; // what the control page also shows while saves keep failing
let loadNote = ''; // what it also shows about how config.json loaded; only a restart ends this one
let savesHeld = false; // config.json couldn't be read or copied, so nothing may replace it this run
let tempText = null; // what config.json.tmp holds after a refused rename, so a retry can reuse it

let sbWs = null;
let expectedInstance = null;
let sbReady = false;
let sbReconnectTimer = null;
let sbMsgId = 0;

// ── Config ────────────────────────────────────────────────────────────────────

async function loadConfig() {
  // A temp file here is a save that a stopped process never finished. It never became the
  // config, so it's only in the way.
  await rm(TEMP_PATH, { force: true }).catch(() => {});
  let raw;
  try {
    raw = await readConfigFile();
  } catch (err) {
    log(`Could not read config: ${err.message}`);
    holdSaves(`could not read config.json (${err.code ?? 'error'}), so the wheel started empty and nothing will be saved over it. Fix the file and restart the sidecar.`);
    return;
  }
  const seeding = raw == null; // the example holds no wheel of the streamer's to protect
  if (seeding) {
    try {
      raw = await readFile(EXAMPLE_PATH, 'utf-8');
    } catch {
      log('No config.example.json — using built-in defaults');
      return;
    }
    try {
      await writeConfigFile(raw);
      log('Seeded config.json from config.example.json');
    } catch (err) {
      log(`Could not seed config.json from config.example.json: ${err.message}`);
    }
  }
  try {
    // An editor's byte order mark is harmless, but JSON.parse refuses it.
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
    // Valid JSON that isn't a wheel would read as an empty one, and the next save would replace it.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || (parsed.entries !== undefined && !Array.isArray(parsed.entries))) {
      throw new Error('not a config object with a list of entries');
    }
    // [] is an empty wheel on purpose. A list with nothing usable in it isn't, as in setEntries.
    if (!seeding && parsed.entries?.length && !parsed.entries.some(normalizeEntry)) {
      throw new Error('an entries list with nothing usable in it');
    }
    adoptConfig(parsed);
    // A settings-only file is allowed, but a misspelled key reads the same.
    if (!seeding && parsed.entries === undefined) await keepConfigCopy('no entries list was found in config.json');
  } catch (err) {
    log(`Bad config JSON: ${err.message}`);
    await keepConfigCopy('config.json was damaged');
  }
}

// The next save replaces this file, and it may be the only copy of the streamer's wheel.
async function keepConfigCopy(problem) {
  try {
    const copyPath = await copyConfigAside();
    addLoadNote(`${problem}, so the wheel started empty. A copy is kept as ${basename(copyPath)}.`);
  } catch (copyErr) {
    log(`Could not copy config: ${copyErr.message}`);
    holdSaves(`${problem} and no copy could be made (${copyErr.code ?? 'error'}), so the wheel started empty and nothing will be saved over it. Fix the file and restart the sidecar.`);
  }
}

// Null only when the file isn't there. Any other failure means the wheel may still be in it, so
// starting blank or seeding would overwrite it with the next save.
async function readConfigFile() {
  try {
    return await waitWhileBusy(() => readFile(CONFIG_PATH, 'utf-8'), 'Could not read config');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

// Reuse a byte-identical backup even across gaps in the numbering. Never
// overwrite a different copy, including one created while we were checking.
async function copyConfigAside() {
  const base = basename(BAD_PATH);
  const files = await readdir(dirname(BAD_PATH), { withFileTypes: true });
  let source;
  for (const file of files) {
    if (!file.isFile() || !file.name.startsWith(base) || !/^(?:\.\d+)?$/.test(file.name.slice(base.length))) continue;
    const path = resolve(dirname(BAD_PATH), file.name);
    source ??= await waitWhileBusy(() => readFile(CONFIG_PATH), 'Could not compare config');
    const prior = await readFile(path).catch(() => null);
    if (prior?.equals(source)) return path;
  }
  for (let n = 0; ; n++) {
    const copyPath = n ? `${BAD_PATH}.${n}` : BAD_PATH;
    try {
      await waitWhileBusy(() => copyFile(CONFIG_PATH, copyPath, constants.COPYFILE_EXCL), 'Could not copy config');
      return copyPath;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

// EBUSY is what a Windows sharing violation maps to: another program has the file for now, so
// wait for it. Any other error won't pass by itself, so it goes back to the caller.
async function waitWhileBusy(attempt, what) {
  for (let retryMs = FILE_RETRY_MIN_MS; ; retryMs = Math.min(retryMs * 2, FILE_RETRY_MAX_MS)) {
    try {
      return await attempt();
    } catch (err) {
      if (err.code !== 'EBUSY') throw err;
      if (retryMs >= FILE_RETRY_WARN_MS) log(`${what}, waiting for it: ${err.message}`);
      await sleep(retryMs);
    }
  }
}

// For the rest of this run, the file on disk may be the only copy of the wheel.
function holdSaves(note) {
  savesHeld = true;
  addLoadNote(note);
}

// A file can have more than one thing wrong with it: a bad saved draw is noted while the config
// is adopted, and a missing entries list after that. Each note may be the only word of it.
function addLoadNote(note) {
  loadNote = loadNote ? `${loadNote} · ${note}` : note;
  log(note);
}

function adoptConfig(parsed) {
  if (!parsed || typeof parsed !== 'object') return;
  const rows = (Array.isArray(parsed.entries) ? parsed.entries : [])
    .map((raw) => ({ savedId: raw?.id, entry: normalizeEntry(raw) }))
    .filter((row) => row.entry)
    .slice(0, MAX_ENTRIES);
  const entries = uniqueIds(rows.map((row) => row.entry));
  const lastSpin = normalizeSpin(parsed.lastSpin);
  if (lastSpin) pointWinnerAtRow(lastSpin, parsed.lastSpin.selectedEntry.id, rows);
  config = {
    entries,
    entryMode: {
      // The entry window never survives a restart open — its timer died with the
      // old process, and silently collecting entries forever would be worse.
      open: false,
      maxEntries: clampInt(parsed.entryMode?.maxEntries, 1, MAX_ENTRIES, 25),
      windowSec: clampInt(parsed.entryMode?.windowSec, 0, 3600, 0),
      openedAt: null,
    },
    settings: {
      removeOnDraw: parsed.settings?.removeOnDraw === true || parsed.settings?.removeOnDraw === 'true',
      defaultChatTag: TAGS.includes(parsed.settings?.defaultChatTag) ? parsed.settings.defaultChatTag : 'good',
    },
    lastSpin,
    revision: clampInt(parsed.revision, 0, Number.MAX_SAFE_INTEGER, 0),
  };
}

// normalizeEntry and uniqueIds can give a saved row a new id, and the saved winner has to
// follow it or removeDrawn takes the wrong row or none. A row matches on the id and label
// both were saved with, and selectedIndex settles a tie. A winner with no match can't hold a
// row's id, or removeDrawn takes that row, so it gets a new one and removeDrawn refuses. A row
// renamed by hand refuses too, which is the safe way to fail.
function pointWinnerAtRow(spin, savedId, rows) {
  const matches = rows.filter((row) => row.savedId === savedId && row.entry.label === spin.selectedEntry.label);
  const row = matches.find((match) => match === rows[spin.selectedIndex]) ?? matches[0];
  if (row) { spin.selectedEntry.id = row.entry.id; return; }
  while (rows.some((other) => other.entry.id === spin.selectedEntry.id)) spin.selectedEntry.id = newId('e');
}

// Bound the number of visible characters and the size of pathological
// combining sequences. Never keep part of the final grapheme.
function truncateLabel(text) {
  const clean = text.replace(/[\uD800-\uDFFF]/gu, '\uFFFD');
  if (clean.length <= LABEL_MAX_CHARS) return clean;
  let count = 0;
  for (const { index, segment } of characters.segment(clean)) {
    if (++count > LABEL_MAX_CHARS || index + segment.length > 1024) return clean.slice(0, index);
  }
  return clean;
}

function normalizeEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const label = truncateLabel((textOf(e.label) ?? '').trim());
  if (!label) return null;
  const out = {
    id: typeof e.id === 'string' && ENTRY_ID.test(e.id) ? e.id : newId('e'),
    label,
    tag: TAGS.includes(e.tag) ? e.tag : 'neutral',
    source: e.source === 'chat' ? 'chat' : 'streamer',
  };
  const user = textOf(e.user);
  const userId = textOf(e.userId);
  if (user != null) out.user = user.slice(0, 60);
  if (userId != null) out.userId = userId.slice(0, 60);
  return out;
}

// Removal goes by id, so a list needs each id once: the first holder keeps it. A list of
// generated ids needs this too. Rows normalized in the same millisecond differ only by
// newId's random part, which a 200-row list repeats about 1 time in 85.
function uniqueIds(entries) {
  const seen = new Set();
  for (const e of entries) {
    while (seen.has(e.id)) e.id = newId('e');
    seen.add(e.id);
  }
  return entries;
}

// Only a completed spin is worth restoring; a half-finished one is meaningless
// after a restart (its reveal timer is gone). It gets replayed to every overlay, whose
// arithmetic on these fields throws on an object, so one bad field drops the whole block.
// A save only ever writes null or a revealed spin, so null or no block means no draw yet, and
// anything else is a hand edit. The next save overwrites it, so the log and the note say which
// field, or lastSpin for a block that isn't one. A field this doesn't check goes back out as
// it came.
function normalizeSpin(s) {
  if (s == null) return null;
  const selectedEntry = normalizeEntry(s.selectedEntry);
  const { state, spinId, entryCount, selectedIndex, seed, startedAt, durationMs, extraSpins } = s;
  const bad = typeof s !== 'object' || Array.isArray(s) ? 'lastSpin'
    : state !== 'revealed' ? 'state'
    : !spinId || typeof spinId !== 'string' ? 'spinId'
    : !(Number.isInteger(entryCount) && entryCount >= 1 && entryCount <= MAX_ENTRIES) ? 'entryCount'
    : !(Number.isInteger(selectedIndex) && selectedIndex >= 0 && selectedIndex < entryCount) ? 'selectedIndex'
    : !selectedEntry ? 'selectedEntry'
    : !Number.isFinite(seed) ? 'seed'
    : typeof startedAt !== 'string' || Number.isNaN(Date.parse(startedAt)) ? 'startedAt'
    : !(Number.isFinite(durationMs) && durationMs > 0) ? 'durationMs'
    : !Number.isFinite(extraSpins) ? 'extraSpins'
    : null;
  if (!bad) return { ...s, selectedEntry };
  addLoadNote(`config.json: the saved last draw has a bad ${bad}, so it was dropped`);
  return null;
}

// One save runs at a time. A change during a save only marks the config dirty, and the loop then
// writes the newest state once, so a burst of commands can't overlap its writes or queue them up.
// A failed save stays dirty and retries by itself, because its change may be the last for a while:
// Windows refuses the rename while anything has config.json open, even a scanner only reading it.
function persist() {
  if (savesHeld) return;
  saveDirty = true;
  saveLoop ??= runSaves();
}

async function runSaves() {
  let retryMs = FILE_RETRY_MIN_MS;
  while (saveDirty) {
    saveDirty = false;
    try {
      await writeConfigFile(JSON.stringify(config, null, 2));
      retryMs = FILE_RETRY_MIN_MS;
      if (saveNote) {
        log('config.json is saving again');
        saveNote = '';
        pushStatus();
      }
    } catch (err) {
      saveDirty = true;
      if (retryMs >= FILE_RETRY_WARN_MS && !saveNote) {
        saveNote = `could not save config.json (${err.code ?? 'error'}), still trying: is another program holding it?`;
        try { log(`Could not persist config, still trying: ${err.message}`); } catch { /* the note is the record */ }
        try { pushStatus(); } catch { /* the log line is the record */ }
      }
      await sleep(retryMs);
      retryMs = Math.min(retryMs * 2, FILE_RETRY_MAX_MS);
    }
  }
  saveLoop = null;
}

// Write the next complete save to a sibling temp file before replacing the
// config. Node added flush in 20.10.0 and 21.0.0. Node 18 ignores it.
// A refused rename keeps the temp file for retry unless a newer save replaces it.
async function writeConfigFile(text) {
  if (text !== tempText) {
    tempText = null;
    try {
      await writeFile(TEMP_PATH, text, { encoding: 'utf-8', flush: true });
    } catch (err) {
      await rm(TEMP_PATH, { force: true }).catch(() => {});
      throw err;
    }
    tempText = text;
  }
  try {
    await rename(TEMP_PATH, CONFIG_PATH);
    tempText = null;
  } catch (err) {
    if (err.code === 'ENOENT') tempText = null; // the temp file went away, so the retry rewrites it
    throw err;
  }
}

// Chat options and operator requests can include JSON. String() and Number()
// throw on an object like {"toString":1} or an array holding one. So only a primitive
// converts, and anything else reads as absent.
function textOf(v) {
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : null;
}

function clampInt(v, min, max, fallback) {
  if (typeof v === 'object') return fallback; // Number() can throw (see textOf) and reads null as 0
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parseJson(v) {
  try { return JSON.parse(String(v ?? '')); } catch { return null; }
}

function newId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${randomInt(1679616).toString(36).padStart(4, '0')}`;
}

function sleep(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

// ── Payload / broadcast ───────────────────────────────────────────────────────

function buildPayload() {
  const em = config.entryMode;
  const closesAt = em.open && em.windowSec > 0 && em.openedAt
    ? new Date(Date.parse(em.openedAt) + em.windowSec * 1000).toISOString()
    : null;
  return {
    type: 'fortuna:update',
    revision: config.revision,
    generatedAt: generatedAt(),
    entries: config.entries,
    entryMode: {
      open: em.open, maxEntries: em.maxEntries, windowSec: em.windowSec, closesAt, closedReason,
      liveUntil: em.open && !em.windowSec ? new Date(Date.now() + 30000).toISOString() : null,
    },
    settings: { ...config.settings },
    spin: activeSpin || config.lastSpin,
  };
}

// A receipt confirms queueing. The broadcast confirms the current snapshot
// made it through Push. Its stamp also distinguishes same-revision settings.
let updateAt = null;
let replayError = '';
let replayTimer;
let retryAfter = Infinity;

function pushUpdate(keep = false) {
  const payload = buildPayload();
  const args = { fortunaPayload: JSON.stringify(payload) };
  clearTimeout(replayTimer);
  updateAt = payload.generatedAt;
  retryAfter = Infinity; // wait until this snapshot actually leaves the queue
  doAction('Fortuna Push', args, keep, updateAt);
}

function missedPush(stamp, message) {
  if (stopping || stamp !== updateAt) return;
  clearTimeout(replayTimer);
  const first = !replayError;
  replayError = message;
  // Retry a snapshot once, never a command. During a prolonged failure,
  // subsequent status probes can request a repair at most once per 3 s.
  if (first) replayTimer = setTimeout(() => pushUpdate(), 1000);
  pushStatus(true);
}

function published(payload) {
  // Streamer.bot can shorten fractional seconds on the wire (.590Z becomes .59Z).
  if (typeof payload.generatedAt !== 'string' || Date.parse(payload.generatedAt) !== Date.parse(updateAt)
    || payload.revision !== config.revision || !Array.isArray(payload.entries)) return;
  clearTimeout(replayTimer);
  if (!replayError) return;
  replayError = '';
  pushStatus(true);
}

// fortuna:status is ephemeral (never persisted) — it rides the "Fortuna Command"
// relay with the reserved command "__status"; the C# action broadcasts
// { type:'fortuna:command', command:'__status', value:'<status JSON>' } and the
// control page unwraps it. dispatch() below ignores it (echo guard).
function pushStatus(keep = false) {
  const em = config.entryMode;
  const status = {
    type: 'fortuna:status',
    connected: true,
    generatedAt: generatedAt(),
    revision: config.revision,
    updateAt,
    replayPending: !!replayError,
    result,
    entryCount: config.entries.length,
    chatEntryCount: config.entries.filter((e) => e.source === 'chat').length,
    entryMode: {
      open: em.open,
      closedReason,
      maxEntries: em.maxEntries,
      windowSec: em.windowSec,
      secondsLeft: em.open && em.windowSec > 0 && em.openedAt
        ? Math.max(0, Math.round((Date.parse(em.openedAt) + em.windowSec * 1000 - Date.now()) / 1000))
        : null,
    },
    ready: entriesReady && !activeSpin && !replayError, // a drawing closed mid-spin is ready once the spin is over
    spinning: !!activeSpin,
    lastSpin: config.lastSpin ? { label: config.lastSpin.selectedEntry.label, tag: config.lastSpin.selectedEntry.tag } : null,
    settings: { ...config.settings },
    // The standing notes first and the latest failure last, so a time printed after the text sits next
    // to that failure. A failed command or a spin changes lastError and ends neither standing note.
    lastError: [loadNote, saveNote, replayError, rewardNotice, lastError].filter(Boolean).join(' · '),
    lastErrorAt,
  };
  // The reserved pair wins in the C# action, so a Set Argument for `command` inside
  // it can't turn this into a spin. `command`/`value` keep older actions working, at
  // the cost of sending the JSON twice: drop them once those actions are unsupported.
  const json = JSON.stringify(status);
  doAction('Fortuna Command', { command: '__status', value: json, fortunaCommand: '__status', fortunaValue: json }, keep || !!result);
}

// What every new revision brings, for applyChange and for later()'s catch, which can't call it.
// keepReveal: a viewer joining or a drawing closing itself isn't anyone moving on from the
// result, so a reveal on show stays on show.
function raiseRevision(keepReveal = false) {
  if (!config.entries.length) entriesReady = false; // nothing left to spin, however it emptied
  if (keepReveal && config.lastSpin?.revealRevision === config.revision) config.lastSpin.revealRevision = config.revision + 1;
  config.revision++;
  // Only a reveal on show paints its frozen slices. After that they'd just ride along in every update.
  if (config.lastSpin?.segments && config.lastSpin.revealRevision !== config.revision) delete config.lastSpin.segments;
}

function applyChange(keepReveal = false, keep = false) {
  const full = config.entryMode.open && capacityReason();
  if (full) stopDrawing('full', full);
  raiseRevision(keepReveal);
  persist();
  pushUpdate(keep || !!full);
  pushStatus(keep || !!full);
}

function noteError(msg, threw = false) {
  if (result) result = { ...result, ok: false, message: msg };
  if (lastErrorThrew && !threw) return; // an operator command clears it first (dispatch)
  lastError = msg;
  lastErrorAt = new Date().toISOString();
  lastErrorThrew = threw;
}

function fail(msg) {
  noteError(msg);
  log(msg);
  pushStatus(true);
}

// The backstop: a throw is logged and dropped, though it may leave its work half applied.
// Make failures visible without having to find the sidecar's local log.
function noteThrow(what, err) {
  noteError(`${what} failed: ${err?.message ?? err}`, true);
  // Only the stack's frame lines: its first line repeats the message, which can quote a value.
  try {
    log(`${lastError}${err?.name ? ` (${err.name})` : ''}`, String(err?.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)));
  } catch { /* the note is the record */ }
  try { pushStatus(true); } catch { /* the log line is the record */ }
}

// setTimeout for the part of a command that runs later, where the try/catch around
// dispatch can't see it. A throw here got part way, so the surfaces still hear the state
// it reached, which the process-level backstop wouldn't tell them.
function later(what, ms, fn) {
  return setTimeout(() => {
    const revision = config.revision;
    try { fn(); } catch (err) {
      // fn may have raised the revision before it threw, and one change counts once. With no
      // keepReveal here, a throw in a timed close ends a reveal on show. No known input reaches that.
      try {
        if (config.revision === revision) raiseRevision();
        persist();
        pushUpdate(true);
      } catch { /* noteThrow still reports it */ }
      noteThrow(what, err);
    }
  }, ms);
}

// ── Entry management ──────────────────────────────────────────────────────────

function addEntry({ label, tag, source, user, userId }) {
  const entry = normalizeEntry({ label, tag, source, user, userId });
  if (!entry) { fail('addEntry: empty label'); return null; }
  if (config.entries.length >= MAX_ENTRIES) { fail(`addEntry: wheel is full (${MAX_ENTRIES})`); return null; }
  config.entries.push(entry);
  return entry;
}

function findEntry(idOrLabel) {
  const key = (textOf(idOrLabel) ?? '').trim();
  if (!key) return null;
  return config.entries.find((e) => e.id === key)
    || config.entries.find((e) => e.label.toLowerCase() === key.toLowerCase())
    || null;
}

// Viewer "!entry" — dedupe by userId (fallback: lowercase display name).
function chatEntry(user, userId) {
  if (!config.entryMode.open) return; // silently ignore when entries are closed
  const name = String(user ?? '').trim();
  if (!name) return;
  const dupe = config.entries.some((e) => e.source === 'chat' && (
    (userId && e.userId === userId) || (!userId && e.user && e.user.toLowerCase() === name.toLowerCase())
  ));
  if (dupe) return;
  const entry = addEntry({ label: name, tag: config.settings.defaultChatTag, source: 'chat', user: name, userId });
  if (!entry) return;
  log(`chat entry: ${entry.label} (${config.entries.filter((e) => e.source === 'chat').length}/${config.entryMode.maxEntries})`);
  applyChange(true);
}

function openEntryWindow(opts) {
  config.entryMode.open = true;
  config.entryMode.openedAt = new Date().toISOString();
  if (opts && typeof opts === 'object') {
    if (opts.maxEntries !== undefined) config.entryMode.maxEntries = clampInt(opts.maxEntries, 1, MAX_ENTRIES, config.entryMode.maxEntries);
    if (opts.windowSec !== undefined) config.entryMode.windowSec = clampInt(opts.windowSec, 0, 3600, config.entryMode.windowSec);
  }
  entriesReady = false;
  if (windowTimer) { clearTimeout(windowTimer); windowTimer = null; }
  clearInterval(leaseTimer);
  closedReason = capacityReason();
  if (closedReason) {
    noteError('openEntries: ' + closedReason);
    stopDrawing('full', closedReason);
    applyChange(true, true);
    return;
  }
  if (config.entryMode.windowSec > 0) {
    windowTimer = later("an entry window's close", config.entryMode.windowSec * 1000, () => { windowTimer = null; closeEntryWindow('time'); });
  } else {
    // An untimed window cannot stay open on a stale persisted replay forever.
    leaseTimer = setInterval(() => pushUpdate(), 10000);
  }
  log(`entries OPEN (max ${config.entryMode.maxEntries}${config.entryMode.windowSec ? `, ${config.entryMode.windowSec}s window` : ''})`);
  applyChange(false, true);
}

function capacityReason() {
  if (config.entries.length >= MAX_ENTRIES) return `wheel is full (${MAX_ENTRIES})`;
  const viewers = config.entries.filter((e) => e.source === 'chat').length;
  return viewers >= config.entryMode.maxEntries ? 'viewer limit reached' : null;
}

function stopDrawing(reason, detail = null) {
  if (windowTimer) { clearTimeout(windowTimer); windowTimer = null; }
  clearInterval(leaseTimer);
  const wasOpen = config.entryMode.open;
  config.entryMode.open = false;
  config.entryMode.openedAt = null;
  closedReason = detail;
  if (reason === 'spin' || reason === 'shutdown') entriesReady = false;
  else if (wasOpen && config.entries.length > 0) entriesReady = true;
  log(`entries CLOSED (${reason}) — ${config.entries.length} on the wheel${entriesReady ? ', READY' : ''}`);
}

function closeEntryWindow(reason) {
  stopDrawing(reason);
  applyChange(reason === 'time', true);
}

// ── Spin engine ───────────────────────────────────────────────────────────────

function spin(opts, redeemer) {
  if (activeSpin || !config.entries.length) {
    const reason = activeSpin ? 'already spinning' : 'the wheel is empty';
    const message = redeemer ? `redeem from ${redeemer} refused: ${reason}` : `spin: ${reason}`;
    if (redeemer && lastErrorThrew) rewardNotice = message;
    fail(message);
    return;
  }
  if (config.entryMode.open) stopDrawing('spin'); // this wheel is set; one opened mid-spin feeds the next

  const n = config.entries.length;
  const selectedIndex = randomInt(n);
  const seed = randomInt(2 ** 31);
  const removeAfter = !!(opts && opts.removeAfter) || config.settings.removeOnDraw;

  activeSpin = {
    spinId: newId('s'),
    entryCount: n, // segment count frozen at spin time — removeOnDraw mutates the list after
    // What the wheel shows until the reveal is over. Commands stay open during a spin, so
    // the live list can change under it, and removeOnDraw changes it at the reveal.
    segments: config.entries.map(({ label, tag }) => ({ label, tag })),
    selectedIndex,
    selectedEntry: { ...config.entries[selectedIndex] },
    seed,
    startedAt: new Date().toISOString(),
    // FORTUNA_SPIN_MS overrides the seed-derived duration — the verify suite
    // can't wait 5-8s per spin.
    durationMs: Number(process.env.FORTUNA_SPIN_MS) > 0
      ? Number(process.env.FORTUNA_SPIN_MS)
      : 5000 + ((seed >> 8) % 3000),
    extraSpins: 4 + (seed % 4),
    state: 'spinning',
  };
  // Armed before anything that can throw. Only reveal() clears activeSpin, and a spin
  // that never reveals would refuse every later spin.
  revealTimer = later("a spin's reveal", activeSpin.durationMs + REVEAL_GRACE_MS, () => {
    revealTimer = null;
    reveal(removeAfter);
  });
  entriesReady = false;
  log(`SPIN → [${selectedIndex}] "${activeSpin.selectedEntry.label}" (${activeSpin.selectedEntry.tag}), ${activeSpin.durationMs}ms, ${activeSpin.extraSpins} turns${removeAfter ? ', remove after' : ''}`);
  applyChange(false, true);
}

function reveal(removeAfter) {
  if (!activeSpin) return;
  // The revision applyChange() below gives this reveal. Once the wheel's revision passes it,
  // the wheel has moved on and the overlay stops showing it. If something below throws first,
  // later()'s catch raises the revision to the same number, so the reveal still stays on show.
  config.lastSpin = { ...activeSpin, state: 'revealed', revealRevision: config.revision + 1 };
  activeSpin = null; // before anything that can throw, so the next spin isn't refused
  if (removeAfter) removeEntryById(config.lastSpin.selectedEntry.id);
  log(`REVEALED "${config.lastSpin.selectedEntry.label}"${removeAfter ? ' (removed from wheel)' : ''}`);
  applyChange(false, true);
}

function removeEntryById(id) {
  const i = config.entries.findIndex((e) => e.id === id);
  if (i >= 0) config.entries.splice(i, 1);
  return i >= 0;
}

// ── Command dispatch (inbound half of the bus) ────────────────────────────────

// Use the sidecar spelling for both dispatch and dock results. A previous
// action paste may pass the moderator's original capitalization.
const CHAT_COMMANDS = new Set(['entry', 'openEntries', 'closeEntries', 'spin', 'addEntry', 'removeEntry', 'removeDrawn', 'status', 'clearEntries']);
const COMMANDS = new Map([...CHAT_COMMANDS, 'setEntries', 'setTag', 'setSettings', '__status']
  .map((name) => [name.toLowerCase(), name]));

// A token inside the existing value survives both current and older action
// pastes. The result is ephemeral. Neither Push replay nor a queue receipt
// can confirm that the dock's edit was applied.
const IDENTIFIED = new Set(['addEntry', 'setTag', 'openEntries', 'closeEntries', 'spin', 'removeDrawn', 'setSettings', 'status']);
function commandResult(command, value, origin) {
  if (origin !== 'operator' || !IDENTIFIED.has(command)) return null;
  const id = parseJson(value)?.requestId;
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(id)
    ? { requestId: id, command, ok: true } : null;
}

function dispatch(name, value, user, userId, origin) {
  const command = COMMANDS.get(name.trim().toLowerCase());
  if (command === '__status') return; // our own status relay echoing back
  if (!command) return fail(`unknown command "${name.slice(0, 120)}"`);
  if (command === 'status') log('command: status');
  else log(`command: ${command}${value ? ' ' + value.slice(0, 120) : ''}${user ? ` (from ${user.slice(0, 60)})` : ''}`.slice(0, 200));

  if (origin === 'chat') {
    if (!CHAT_COMMANDS.has(command)) return fail(`${command}: unavailable in chat`);
    if (command === 'clearEntries' && !value.trim()) return fail('clearEntries: specify all|chat|streamer in chat');
  } else if (origin === 'reward') {
    if (command !== 'spin') return fail('reward: expected spin');
  } else if (origin !== 'operator') {
    return fail('unknown command origin');
  }

  result = commandResult(command, value, origin);
  // Keep the last failure through viewer traffic, redeems and polling.
  if (origin === 'operator' && command !== 'entry' && command !== 'status') {
    lastError = ''; lastErrorAt = null; lastErrorThrew = false;
    rewardNotice = '';
  }
  switch (command) {
    case 'addEntry': {
      // JSON {label, tag} from the control page, or plain chat text
      // ("!wheel addEntry Run it back | bad" — an optional trailing "| tag").
      const o = parseJson(value);
      let label, tag;
      if (o && typeof o === 'object') { label = o.label; tag = o.tag; }
      else {
        const parts = String(value ?? '').split('|');
        if (parts.length > 1 && TAGS.includes(parts[parts.length - 1].trim().toLowerCase())) {
          tag = parts.pop().trim().toLowerCase();
        }
        label = parts.join('|');
      }
      if (addEntry({ label, tag, source: 'streamer' })) applyChange();
      return;
    }
    case 'removeEntry': {
      const entry = findEntry(value);
      if (!entry) { fail(`removeEntry: no entry "${String(value).slice(0, 40)}"`); return; }
      removeEntryById(entry.id);
      applyChange();
      return;
    }
    case 'setTag': {
      const o = parseJson(value);
      const entry = o && findEntry(o.id ?? o.label);
      if (!entry || !TAGS.includes(o.tag)) { fail('setTag: expected {id, tag} with tag good|bad|neutral'); return; }
      entry.tag = o.tag;
      applyChange();
      return;
    }
    case 'clearEntries': {
      const scope = String(value ?? 'all').trim().toLowerCase() || 'all';
      if (scope === 'all') config.entries = [];
      else if (scope === 'chat' || scope === 'streamer') config.entries = config.entries.filter((e) => e.source !== scope);
      else { fail('clearEntries: expected all|chat|streamer'); return; }
      entriesReady = false;
      applyChange();
      return;
    }
    // Replace the list as a single operation, including the capacity check.
    case 'setEntries': {
      const arr = parseJson(value);
      if (!Array.isArray(arr)) { fail('setEntries: expected a JSON array'); return; }
      const entries = uniqueIds(arr.map(normalizeEntry).filter(Boolean).slice(0, MAX_ENTRIES));
      // [] clears the wheel on purpose. A list with nothing usable in it must not.
      if (arr.length && !entries.length) { fail('setEntries: no usable entries'); return; }
      config.entries = entries;
      applyChange();
      return;
    }
    case 'openEntries': openEntryWindow(parseJson(value)); return;
    case 'closeEntries': closeEntryWindow('manual'); return;
    case 'entry': chatEntry(user, userId); return;
    case 'spin': {
      const redeemer = origin === 'reward' ? (user.trim() || userId.trim() || 'unknown viewer').slice(0, 60) : null;
      spin(parseJson(value), redeemer);
      return;
    }
    case 'removeDrawn': {
      if (!config.lastSpin) { fail('removeDrawn: nothing has been drawn'); return; }
      if (!removeEntryById(config.lastSpin.selectedEntry.id)) { fail('removeDrawn: drawn entry is already gone'); return; }
      applyChange();
      return;
    }
    case 'setSettings': {
      const o = parseJson(value);
      const before = JSON.stringify(config.settings);
      if (o && typeof o === 'object') {
        if (o.removeOnDraw !== undefined) config.settings.removeOnDraw = o.removeOnDraw === true || o.removeOnDraw === 'true';
        if (o.defaultChatTag !== undefined && TAGS.includes(o.defaultChatTag)) config.settings.defaultChatTag = o.defaultChatTag;
      }
      // Not applyChange: the wheel itself hasn't changed, so the revision stays and a reveal on
      // show stays with it. A new value still has to reach the replay.
      if (JSON.stringify(config.settings) !== before) {
        persist();
        pushUpdate();
      }
      pushStatus();
      return;
    }
    case 'status':
      if (replayError && Date.now() >= retryAfter) pushUpdate();
      pushStatus();
      return;
  }
}

// ── Streamer.bot WS client ────────────────────────────────────────────────────

// A saved wheel belongs to one installation even when several installations
// take turns on the same port. Copied profiles can have identical instance IDs.
async function readInstanceName() {
  let value;
  try {
    value = (await readFile(resolve(dirname(CONFIG_PATH), 'instance-name.txt'), 'utf8')).trim();
  } catch (err) {
    if (err.code === 'ENOENT') return null; // Single-installation default.
    throw err;
  }
  if (!value || /[\r\n\0]/.test(value)) throw new Error('Expected one non-empty Streamer.bot instance name.');
  return value;
}

function connectSb() {
  if (stopping || sbWs) return;
  try {
    const ws = new WebSocket(SB_WS_URL, { handshakeTimeout: 5000 });
    sbWs = ws;
    let ping, helloTimer;
    const subscribe = () => {
      clearTimeout(helloTimer);
      sbReady = true;
      // Subscribe uses a lowercase key even though delivered events say General.
      ws.send(JSON.stringify({ request: 'Subscribe', id: String(++sbMsgId), events: { general: ['Custom'] } }));
      log('Connected to Streamer.bot');
      pushUpdate(true);
      pushStatus(true);
    };
    let alive = true;
    ws.on('pong', () => { alive = true; });
    ws.on('open', () => {
      ping = setInterval(() => {
        if (!alive) { ws.terminate(); return; }
        if (ws.readyState !== WebSocket.OPEN) return;
        alive = false;
        ws.ping();
      }, 20000);
      if (!expectedInstance) { subscribe(); return; }
      helloTimer = setTimeout(() => {
        log('No Streamer.bot Hello received for the selected instance. Retrying.');
        ws.terminate();
      }, 5000);
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      clearInterval(ping);
      if (ws !== sbWs) return;
      sbReady = false;
      discardPending();
      sbWs = null;
      scheduleSbReconnect();
    });
    ws.on('error', (e) => log(`SB WS error: ${e.message}`));
    ws.on('message', (raw) => {
      if (ws !== sbWs) return;
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (!sbReady) {
        if (stopping || ws.readyState !== WebSocket.OPEN || m?.request !== 'Hello') return;
        if (m.info?.name !== expectedInstance) {
          log('Streamer.bot does not match instance-name.txt. Stopping without sending this wheel.');
          process.exitCode = 1;
          ws.terminate();
          void shutdown();
          return;
        }
        subscribe();
        return;
      }
      if (m?.id && !m.event) { finishAction(m); return; }
      if (stopping) return;
      if (!(m && m.event && m.event.source === 'General' && m.event.type === 'Custom')) return;
      let d = m.data;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
      // The only work triggered by our update echo is to finish publication.
      if (d?.type === 'fortuna:update') { published(d); return; }
      if (!d || typeof d !== 'object' || d.type !== 'fortuna:command') return;
      // The String() calls belong inside the try. The action only relays strings, so a field
      // that throws here marks a bad relay, and running it with that field blank could do
      // harm: clearEntries reads a blank value as "all". A field that doesn't throw, like {}
      // or [], still converts and runs, as it always has.
      try {
        const command = String(d.command ?? '');
        const value = String(d.value ?? '');
        const user = d.user == null ? '' : String(d.user);
        const userId = d.userId == null ? '' : String(d.userId);
        // Previous actions omit origin. Treat either viewer field as chat
        // so that older moderator calls cannot clear an unscoped list.
        const origin = d.origin ?? (user || userId ? 'chat' : 'operator');
        dispatch(command, value, user, userId, origin);
      } catch (err) {
        noteThrow('a command', err);
      } finally {
        result = null;
      }
    });
  } catch {
    scheduleSbReconnect();
  }
}

function scheduleSbReconnect() {
  if (stopping || sbReconnectTimer) return;
  sbReconnectTimer = setTimeout(() => { sbReconnectTimer = null; connectSb(); }, 3000);
}

// Streamer.bot replies when it queues a run. This orders this socket's sends
// only. A blocking queue is still required for runs from other clients or chat.
const pending = [];
let sending = null;

function discardPending() {
  clearTimeout(replayTimer);
  pending.length = 0;
  clearTimeout(sending?.timer);
  sending = null;
}

function nextAction() {
  if (!sbReady || sending || !pending.length || sbWs?.readyState !== WebSocket.OPEN) return;
  const item = pending.shift();
  const id = String(++sbMsgId);
  const timer = setTimeout(() => finishAction({ id, status: 'timeout' }), 800);
  sending = { id, timer, name: item.name, stamp: item.stamp };
  if (item.stamp && item.stamp === updateAt && !stopping) {
    retryAfter = Date.now() + 3000;
    replayTimer = setTimeout(() => missedPush(item.stamp, 'No broadcast from Fortuna Push. Check the action.'), 3000);
  }
  try {
    sbWs.send(JSON.stringify({ request: 'DoAction', id, action: { name: item.name }, args: item.args }));
  } catch (err) {
    clearTimeout(timer);
    log(`Streamer.bot send failed: ${err.message}`);
    discardPending();
    sbWs.terminate();
  }
}

function finishAction(reply) {
  if (!sending || reply.id !== sending.id) return;
  const { timer, name, stamp } = sending;
  clearTimeout(timer);
  sending = null;
  if (reply.status === 'timeout') {
    log(`No receipt for ${name} after 800 ms. Execution unknown.`);
  } else if (reply.status !== 'ok') {
    const message = `Streamer.bot could not run ${name}: ${String(reply.error ?? reply.status).slice(0, 200)}`;
    log(message);
    // A failed status must never recursively send another status.
    if (name === 'Fortuna Push') missedPush(stamp, message);
    else noteError(message);
  }
  nextAction();
}

function doAction(name, args, keep, stamp) {
  if (!sbReady || sbWs?.readyState !== WebSocket.OPEN) return;
  // Replace only pending snapshots of the same kind. Never move a later
  // snapshot across an outcome, spin start or reveal.
  if (!keep) {
    for (let i = pending.length - 1; i >= 0 && !pending[i].keep; i--) {
      if (pending[i].name === name) { pending.splice(i, 1); break; }
    }
  }
  pending.push({ name, args, keep, stamp });
  nextAction();
}

// ── Entry point ───────────────────────────────────────────────────────────────

// Keep a bounded tail next to the selected config even on hidden starts. A
// missing, read-only or locked log must never prevent the wheel from running.
const LOG_PATH = resolve(dirname(CONFIG_PATH), 'fortuna-sidecar.log');
const LOG_LIMIT = 1024 * 1024;
let logWarning = false;
function appendLog(line) {
  if (resolve(CONFIG_PATH).toLowerCase() === LOG_PATH.toLowerCase()) return;
  let fd;
  try {
    const bytes = Buffer.from(line + '\n');
    const stat = lstatSync(LOG_PATH, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink > 1)) throw new Error('expected a regular log file');
    if (bytes.length > LOG_LIMIT / 2) return;
    if (stat && stat.size + bytes.length > LOG_LIMIT) {
      fd = openSync(LOG_PATH, 'r+');
      const tail = Buffer.alloc(LOG_LIMIT / 2);
      const n = readSync(fd, tail, 0, tail.length, stat.size - tail.length);
      const start = tail.indexOf(10);
      ftruncateSync(fd, 0);
      if (start >= 0 && start + 1 < n) writeSync(fd, tail.subarray(start + 1, n), 0, n - start - 1, 0);
    }
    appendFileSync(LOG_PATH, bytes);
  } catch {
    if (!logWarning) console.warn('[fortuna] Could not write fortuna-sidecar.log');
    logWarning = true;
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch {} }
  }
}

// One call is one physical line, plus a stack's frame lines. Viewer text can hold newlines and
// terminal escapes (JSON "\n" and "\u001b" decode into a label), and a forged line would look
// genuine, so control characters print escaped everywhere, frame lines included. So do Unicode
// direction controls, which can reorder how a line displays.
function log(msg, frames = []) {
  const printable = (text) => String(text).replace(/[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const line = `[${new Date().toISOString()}] [fortuna] ${printable(msg)}${frames.map((frame) => `\n${printable(frame)}`).join('')}`;
  appendLog(line);
  console.log(line);
}

// A closed stdout or stderr (the reader of a "| tee" exited, or a launcher left node running)
// fails the write on a later tick, past any try/catch. Unhandled, the error loops through the
// backstop, whose own log line fails the same way, and floods statuses, thousands in 2 s. The
// wheel matters more than the log.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});

function acquireGuard() {
  return new Promise((res) => {
    // Nothing talks to this port, it only has to stay bound. So hang up on whatever connects
    // and ignore how that goes: a reset on the socket isn't a failure worth a note.
    const guard = createServer((socket) => socket.on('error', () => {}).destroy());
    guard.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        log(`Guard port :${GUARD_PORT} is in use. Check the listener before starting Fortuna.`);
      } else {
        log(`guard port error: ${err.message}`);
      }
      process.exit(1);
    });
    guard.listen(GUARD_PORT, '127.0.0.1', () => res());
  });
}

async function shutdown() {
  if (stopping) return;
  stopping = true;
  log('shutting down');
  clearTimeout(sbReconnectTimer);
  clearTimeout(replayTimer);
  clearTimeout(revealTimer);
  clearTimeout(windowTimer);
  clearInterval(leaseTimer);
  // Save and network cleanup share a deadline. A missing receipt or a stalled
  // write must never hold the process open indefinitely.
  setTimeout(() => { log('stopping with the last change unsaved'); process.exit(process.exitCode ?? 0); }, SHUTDOWN_SAVE_WAIT_MS);
  if (config.entryMode.open || activeSpin) {
    const interrupted = !!activeSpin;
    activeSpin = null;
    stopDrawing('shutdown');
    raiseRevision(!interrupted);
    persist();
    pushUpdate(true);
    pushStatus(true);
  }
  const started = Date.now();
  while ((sending || pending.length) && Date.now() - started < 1700) await sleep(20);
  try { sbWs?.close(); } catch {}
  await saveLoop;
  process.exit(process.exitCode ?? 0);
}

async function main() {
  log(`Fortuna sidecar starting (config: ${CONFIG_PATH})`);
  try {
    expectedInstance = await readInstanceName();
  } catch (err) {
    log('Cannot use instance-name.txt: ' + err.message);
    process.exit(1);
  }
  await acquireGuard();
  await loadConfig();
  // The last stop for whatever nothing above catches, now that there's a wheel to keep up. A
  // throw before this point still ends the process: it can't do its job anyway.
  const backstop = (err) => {
    try { noteThrow('a background task', err); } catch { /* a throw from here would end the process */ }
  };
  process.on('uncaughtException', backstop);
  process.on('unhandledRejection', backstop);
  connectSb();
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', shutdown); // closing the console window, which Windows allows about 10 seconds
}

main();

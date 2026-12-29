// End-to-end checks of sidecar output. The mock records actual DoAction calls,
// including ones that never execute. Input events here represent completed
// Command runs. verify.mjs tests the action mapping and the normal wire path.
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { assertRunning, mockMessage, spawnTracked, stopChild } from './test-processes.mjs';

const command = (name, value = '', extra = {}) => ({
  type: 'fortuna:command', command: name, value: typeof value === 'string' ? value : JSON.stringify(value), ...extra,
});
const manual = (count) => Array.from({ length: count }, (_, i) => ({ label: 'Row ' + i }));
const viewer = command('entry', '', { user: 'Test entry', userId: 'viewer' });
const statuses = (calls) => calls.filter((c) => c.name === 'Fortuna Command').map((c) => JSON.parse(c.args.value));
const updates = (calls) => calls.filter((c) => c.name === 'Fortuna Push').map((c) => JSON.parse(c.args.fortunaPayload));

export async function testDelivery(mock, url, guard, check) {
  const folder = await mkdtemp(resolve(tmpdir(), 'fortuna-delivery-'));
  const config = resolve(folder, 'config.json');
  const log = resolve(folder, 'fortuna-sidecar.log');
  const script = fileURLToPath(new URL('../fortuna-sidecar.mjs', import.meta.url));
  let output = '';
  let child;
  const start = (target = url) => {
    const proc = spawnTracked([script], {
      env: { ...process.env, SB_WS_URL: target, FORTUNA_CONFIG: config, FORTUNA_GUARD_PORT: String(guard), FORTUNA_SPIN_MS: '400' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    proc.stdout.on('data', (d) => { output += d; });
    return proc;
  };
  const reset = (options = {}) => mockMessage(mock, 'conditions', { options: { trace: true, ...options } });
  const send = (...events) => mockMessage(mock, 'events', { events });
  const calls = async () => (await mockMessage(mock, 'traffic')).calls;
  async function observe(test, timeout = 2500) {
    const end = Date.now() + timeout;
    do {
      const list = await calls();
      if (test(list)) return list;
      await wait(20);
    } while (Date.now() < end);
    return calls();
  }
  const firstStatus = (list) => statuses(list).length > 0;
  async function step(...events) {
    await reset();
    await send(...events);
    const list = await observe(firstStatus);
    return [updates(list).at(-1), statuses(list).at(-1)];
  }
  const closed = (u, s, count) => u?.entryMode.open === false && u.entryMode.closesAt === null
    && s?.entryMode.open === false && s.entryMode.secondsLeft === null && s.ready && u.entries.length === count && s.entryCount === count;
  try {
    await writeFile(config, JSON.stringify({ entries: manual(2) }));
    await writeFile(log, 'old log line\n'.repeat(85000) + 'last old line\n');
    await reset();
    child = start();
    await observe(firstStatus);
    assertRunning(child, 'Sidecar');

    await step(command('openEntries', { maxEntries: 12, windowSec: 10 }));
    await reset({ overlap: true, receiptMs: 90, stray: true });
    await send(command('spin', { requestId: 'spin-A' }));
    const spin = await observe((list) => list.length >= 4 && updates(list).some((u) => u.spin?.state === 'revealed'));
    const [startSpin, reveal] = updates(spin);
    const [busy, finished] = statuses(spin);
    check('delivery: one start pair closes the drawing, then a separate matching reveal',
      spin.length === 4 && startSpin?.spin?.state === 'spinning' && !startSpin.entryMode.open && busy?.spinning && !busy.ready
      && reveal?.spin?.state === 'revealed' && reveal.spin.spinId === startSpin.spin.spinId && finished?.spinning === false);
    check('delivery: unrelated receipts cannot advance the active send',
      spin.length === 4 && spin[1].at - spin[0].at >= 75 && spin[3].at - spin[2].at >= 75);
    check('delivery: matched spin result is sent once with legacy and reserved args',
      busy?.result?.requestId === 'spin-A' && busy.result.ok && busy.result.command === 'spin' && !finished?.result
      && spin[1].args.fortunaValue === spin[1].args.value && spin[1].args.command === '__status');
    await wait(120);

    const chat = { origin: 'chat' };
    const legacy = { user: 'viewer' };
    const original = [{ label: 'One' }, { label: 'Viewer', source: 'chat', user: 'Viewer' }];
    for (const [name, value, source] of [
      ['clearEntries', '', chat], ['CLEARENTRIES', ' ', legacy], ['clearEntries', '', { userId: '123' }],
      ['setEntries', [], legacy], ['setSettings', { removeOnDraw: true }, chat], ['setTag', { label: 'One', tag: 'bad' }, chat],
    ]) {
      await step(command('setEntries', original));
      const [changed, info] = await step(command(name, value, source));
      check('policy: refuse ' + name + ' from ' + JSON.stringify(source),
        !changed && info?.entryCount === 2 && !!info.lastError && !info.settings.removeOnDraw);
    }
    const [scoped] = await step(command('cLeArEnTrIeS', ' cHaT ', chat));
    check('policy: explicit chat scope leaves manual entries', scoped?.entries.length === 1 && scoped.entries[0].label === 'One');
    const [cleared] = await step(command('clearEntries', '', { origin: 'operator', user: 'host' }));
    check('policy: operator clear with viewer context retains the blank default', cleared?.entries.length === 0);
    const [extra, empty] = await step(command('spin', '', { origin: 'reward', user: 'viewer' }));
    check('policy: empty reward names the viewer without starting a spin',
      !extra && !empty?.spinning && empty?.lastError === 'redeem from viewer refused: the wheel is empty');
    const [, problem] = await step({ ...command('removeEntry'), value: { toString: 1 } });
    const [, rewardRefusal] = await step(command('spin', '', { origin: 'reward', userId: 'u2' }));
    const [, polled] = await step(command('status'));
    check('policy: keep the failed command and a refused reward visible together',
      /a command failed/.test(problem?.lastError) && rewardRefusal?.lastError.includes(problem.lastError)
      && rewardRefusal.lastError.includes('redeem from u2 refused: the wheel is empty') && polled?.lastError === rewardRefusal.lastError);
    const [add, result] = await step(command('ADDENTRY', { label: 'Mixed Case', requestId: 'mixed' }));
    check('policy: normalize operator commands before matching request IDs',
      !result?.lastError && add?.entries[0]?.label === 'Mixed Case' && result?.result?.command === 'addEntry' && result.result.requestId === 'mixed');
    const [, chatResult] = await step(command('STATUS', { requestId: 'do-not-confirm' }, chat));
    check('policy: chat without a user cannot confirm an operator request', !!chatResult && !chatResult.result);
    const [, unknown] = await step(command('noSuchCommand'));
    check('policy: an unknown command reports a status', /unknown command.*noSuchCommand/i.test(unknown?.lastError));
    const [, poll] = await step(command('status', 'status-payload-must-stay-private'));
    check('policy: status logs omit the argument', !!poll && !output.includes('status-payload-must-stay-private'));

    await step(command('setEntries', [{ label: 'Kept', source: 'chat', user: 'Kept', userId: 'v1' }]));
    const [retained, cap] = await step(command('openEntries', { maxEntries: 1, windowSec: 10, requestId: 'cap-A' }));
    check('capacity: retained viewer at the cap refuses the opening and preserves the list',
      closed(retained, cap, 1) && retained.entries[0].label === 'Kept' && cap.chatEntryCount === 1
      && /viewer/i.test(cap.lastError) && cap.result?.requestId === 'cap-A' && cap.result.ok === false);
    await step(command('setEntries', manual(200)));
    const [full, refusal] = await step(command('openEntries', { maxEntries: 25, windowSec: 12 }));
    check('capacity: 200 manual entries leave no open drawing or active deadline',
      closed(full, refusal, 200) && refusal.chatEntryCount === 0 && /wheel is full/i.test(refusal.lastError));
    await step(command('setEntries', manual(199)));
    await step(command('openEntries', { maxEntries: 25, windowSec: 10 }));
    const [last, filled] = await step(viewer);
    check('capacity: the last slot closes a mixed wheel before the viewer cap',
      closed(last, filled, 200) && filled.chatEntryCount === 1 && last.entries.at(-1).label === 'Test entry');
    await step(command('setEntries', manual(199)));
    await step(command('openEntries', { maxEntries: 15, windowSec: 10 }));
    const [edit, edited] = await step(command('addEntry', { label: 'Last manual', requestId: 'add-A' }));
    check('capacity: a manual add closes the drawing and reports a successful add',
      closed(edit, edited, 200) && edited.result?.ok && edited.result.requestId === 'add-A');
    const [, refusedAdd] = await step(command('addEntry', { label: 'Extra', requestId: 'add-B' }));
    check('capacity: rejected add returns the matching failure without losing another row',
      refusedAdd?.entryCount === 200 && refusedAdd.result?.requestId === 'add-B' && refusedAdd.result.ok === false && /full/i.test(refusedAdd.result.message));
    await step(command('setEntries', manual(1)));
    await step(command('openEntries', { maxEntries: 1, windowSec: 10 }));
    const [bulk, replaced] = await step(command('setEntries', [{ label: 'Viewer', source: 'chat', user: 'Viewer' }]));
    check('capacity: full-list replacement enforces the chat cap', closed(bulk, replaced, 1) && replaced.chatEntryCount === 1);
    await step(command('setEntries', manual(3)));
    await reset({ receiptMs: 90 });
    await send(command('setSettings', { requestId: 'one', defaultChatTag: 'neutral' }),
      command('setSettings', { requestId: 'two', removeOnDraw: true }),
      command('setSettings', { requestId: 'three', removeOnDraw: true }));
    const edits = statuses(await observe((list) => statuses(list).length >= 3));
    check('delivery: edits from two docks and a no-op keep ordered, distinct results',
      edits.map((s) => s.result?.requestId).join(',') === 'one,two,three' && edits.every((s) => s.result.ok)
      && !edits[0].settings.removeOnDraw && edits[1].settings.removeOnDraw && edits[1].settings.defaultChatTag === 'neutral');
    await wait(120);
    await reset({ withhold: 'Fortuna Push', stray: true });
    await send(command('addEntry', { label: 'No reply', requestId: 'lost' }));
    const fallback = await observe(firstStatus);
    check('delivery: a missing receipt releases the next action after the 800 ms fail-safe',
      fallback.length === 2 && fallback[1].at - fallback[0].at >= 750 && fallback[1].at - fallback[0].at < 1600);
    // Hold the sender long enough for a reveal and a subsequent list change
    // to queue behind its spin. None of those boundaries can be coalesced.
    await reset({ receiptMs: 300 });
    await send(command('status'), command('spin', { requestId: 'held-spin' }));
    await wait(850);
    await send(command('setEntries', manual(7)));
    const backlog = await observe((list) => statuses(list).some((item) => item.entryCount === 7), 4000);
    const [first, second, third] = updates(backlog);
    check('delivery: queued reveal survives a later list change while sends are backlogged',
      first?.spin?.state === 'spinning' && second?.spin?.state === 'revealed'
      && second.spin.spinId === first.spin.spinId && second.spin.revealRevision === second.revision
      && third?.entries.length === 7 && third.revision > second.revision);
    await wait(350);
    await reset({ receiptMs: 110 });
    await send(...Array.from({ length: 10 }, (_, i) => command('setEntries', manual(i + 1))));
    const burst = await observe((list) => statuses(list).some((s) => s.entryCount === 10));
    check('delivery: replace unsent snapshots and publish the final list',
      burst.length < 20 && updates(burst).at(-1)?.entries.length === 10 && statuses(burst).at(-1)?.entryCount === 10);
    await wait(130);
    await reset({ reject: 'Fortuna Push' });
    await send(command('addEntry', { label: 'After rejection', requestId: 'push-error' }));
    const rejected = await observe((list) => statuses(list).some((s) => /could not run Fortuna Push/.test(s.lastError)));
    check('delivery: a rejected Push is visible on the status channel',
      statuses(rejected).some((s) => /could not run Fortuna Push.*not found/.test(s.lastError)));
    const failed = updates(rejected).at(-1);
    await send(command('setSettings', { requestId: 'noop', removeOnDraw: true }));
    const noChange = statuses(await observe((list) => statuses(list).some((s) => s.result?.requestId === 'noop'))).at(-1);
    check('delivery: a successful no-op cannot erase the missing Push or enable a draw',
      noChange?.result?.ok && noChange.replayPending && !noChange.ready && /Fortuna Push/.test(noChange.lastError));
    // Restore Push without another edit. Only the snapshot may be repeated.
    await reset();
    const synced = await observe((list) => statuses(list).some((s) => s.replayPending === false), 3000);
    const retry = updates(synced)[0];
    const restored = statuses(synced).at(-1);
    check('delivery: one fresh Push repairs a closed wheel without repeating the Add',
      updates(synced).length === 1 && !retry?.entryMode.open && retry?.revision === failed?.revision
      && retry.generatedAt > failed.generatedAt && retry.entries.filter((e) => e.label === 'After rejection').length === 1
      && !restored?.lastError && restored?.updateAt === retry.generatedAt && !restored.result);

    await reset({ reject: 'Fortuna Push' });
    await send(command('setEntries', manual(11)));
    const again = await observe((list) => updates(list).length === 2, 2200);
    await send(command('status'), command('status'));
    await wait(200);
    check('delivery: repeated rejection and polling do not create a retry loop',
      updates(again).length === 2 && updates(await calls()).length === 2 && statuses(await calls()).at(-1)?.replayPending);
    // A stale broadcast must not clear the fault. A queue receipt for a new
    // Push also says nothing about whether that action executed.
    await reset({ fail: 'Fortuna Push' });
    await send(failed, command('setEntries', manual(10)));
    const queued = await observe(firstStatus);
    check('delivery: an older echo and an accepted but failed Push keep replay pending',
      statuses(queued).at(-1)?.replayPending && updates(queued)[0]?.entries.length === 10);
    await reset();
    await wait(3300);
    await send(command('status'));
    const fresh = await observe((list) => statuses(list).some((s) => s.replayPending === false));
    check('delivery: a later status repairs only the latest list after repeated failures',
      updates(fresh).length === 1 && updates(fresh)[0]?.entries.length === 10
      && statuses(fresh).at(-1)?.updateAt === updates(fresh)[0]?.generatedAt && !statuses(fresh).at(-1)?.replayPending);

    await reset({ reject: 'Fortuna Push' });
    await send(command('setEntries', manual(9)));
    const denied = await observe((list) => updates(list).length === 2 && statuses(list).filter((s) => s.replayPending).length >= 2);
    const latest = updates(denied).at(-1);
    // A fresh receipt is not proof that the latest snapshot was broadcast.
    const [wrong, pending] = await step(
      { ...latest, generatedAt: new Date(Date.parse(latest.generatedAt) - 1).toISOString() },
      { ...latest, generatedAt: 'invalid' }, { ...latest, revision: latest.revision - 1 },
      { ...latest, entries: null }, command('status'));
    check('delivery: stale, invalid, wrong-revision and incomplete echoes cannot acknowledge the snapshot',
      !wrong && pending?.replayPending && pending.updateAt === latest.generatedAt);
    // Streamer.bot trims fractional zeros. Add one if none can be trimmed
    // so the wire representation is always different, even on a fast run.
    const stamp = latest.generatedAt.replace(/\.?0+Z$/, 'Z');
    const wire = stamp === latest.generatedAt ? stamp.replace('Z', '0Z') : stamp;
    const [duplicate, confirmed] = await step({ ...latest, generatedAt: wire });
    check('delivery: equivalent fractional seconds acknowledge the latest snapshot without a resend',
      !duplicate && confirmed?.replayPending === false && confirmed.updateAt === latest.generatedAt && !confirmed.lastError);

    await reset({ reject: 'Fortuna Command' });
    await send(command('status'));
    await wait(250);
    const errors = await calls();
    const [, recovered] = await step(command('status'));
    check('delivery: a rejected status is reported on recovery without recursive sends',
      errors.length === 1 && /could not run Fortuna Command/.test(recovered?.lastError));

    await reset({ withhold: 'Fortuna Push' });
    await send(command('addEntry', { label: 'Before reconnect', requestId: 'abandoned' }));
    await observe((list) => list.length > 0);
    await mockMessage(mock, 'disconnect');
    await reset();
    const reconnected = await observe(firstStatus, 6000);
    check('delivery: reconnect seeds current state and abandons queued results',
      updates(reconnected).length === 1 && updates(reconnected)[0].entries.at(-1)?.label === 'Before reconnect'
      && statuses(reconnected).length === 1 && !statuses(reconnected)[0].result);
    await step(command('addEntry', 'Quiet\n\u001b\u202eend'));
    const written = await readFile(log, 'utf8').catch(() => '');
    check('operations: local log is bounded, retains the recent tail and escapes hostile text',
      Buffer.byteLength(written) <= 1024 * 1024 && written.includes('last old line')
      && written.includes('Quiet\\u000a\\u001b\\u202eend') && !/[\u001b\u202e]/.test(written));

    await reset();
    await send(command('openEntries', { windowSec: 0, maxEntries: 12, requestId: 'open-A' }));
    const opened = await observe(firstStatus);
    const renewable = updates(opened)[0];
    const deadline = Date.parse(renewable?.entryMode.liveUntil);
    check('drawing: open returns an outcome and a bounded lease for a quiet untimed drawing',
      renewable?.entryMode.open && renewable.entryMode.closesAt === null && deadline > Date.now()
      && deadline < Date.now() + 45000 && statuses(opened)[0]?.result?.requestId === 'open-A');
    if (Number.isFinite(deadline)) {
      const renewed = updates(await observe((list) => updates(list).length > 1, 13000)).at(-1);
      check('drawing: a quiet open window renews without a revision change',
        renewed?.revision === renewable.revision && Date.parse(renewed.entryMode.liveUntil) > deadline);
    }
    await reset();
    const exit = once(child, 'exit');
    child.send({ type: 'interrupt' });
    const [code] = await exit;
    const stopped = updates(await calls()).at(-1);
    check('drawing: orderly stop publishes a final closed replay',
      code === 0 && stopped?.entryMode.open === false && !stopped.entryMode.liveUntil && !stopped.entryMode.closesAt);

    await writeFile(config, '{incomplete');
    for (let i = 0; i < 3; i++) {
      await reset();
      child = start();
      const seeded = await observe(firstStatus);
      check('recovery: damaged config starts closed on run ' + (i + 1),
        updates(seeded)[0]?.entryMode.open === false && statuses(seeded)[0]?.lastError.includes('damaged'));
      await stopChild(child);
    }
    const copies = (await readdir(folder)).filter((name) => name.includes('.bad'));
    check('recovery: three starts preserve exactly one identical backup',
      copies.length === 1 && await readFile(resolve(folder, copies[0]), 'utf8') === '{incomplete');
    await writeFile(config, JSON.stringify({ entries: [] }));
    const guardServer = createServer((peer) => peer.destroy());
    guardServer.listen(guard, '127.0.0.1');
    await once(guardServer, 'listening');
    try {
      output = '';
      child = start();
      const [guardExit] = await once(child, 'close');
      check('operations: an occupied guard port does not identify an unrelated listener as Fortuna',
        guardExit !== 0 && output.includes(String(guard)) && /in use/.test(output) && !/already running/.test(output));
    } finally {
      guardServer.close();
    }
    await testSocketRecovery(start, check);
    await testInstance(folder, start, check);
  } finally {
    await stopChild(child);
    await reset({ trace: false });
    await rm(folder, { recursive: true, force: true });
  }
}

// These loopback sockets deliberately reuse an instance ID. Two Streamer.bot
// profiles copied from one folder can share that ID but have different names.
export async function testInstance(folder, start, check) {
  const name = 'Wheel A';
  const marker = resolve(folder, 'instance-name.txt');
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const url = 'ws://127.0.0.1:' + server.address().port + '/';
  const connections = [];
  server.on('connection', (ws) => {
    const messages = [];
    connections.push({ ws, messages });
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      messages.push({ ...m, name: m.action?.name });
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ id: m.id, status: 'ok' }));
    });
    ws.on('error', () => {});
  });
  const hello = (conn, name) => conn.ws.send(JSON.stringify({ request: 'Hello', info: { instanceId: 'same', name } }));
  const until = async (predicate, timeout = 2000) => {
    const end = Date.now() + timeout;
    while (!predicate() && Date.now() < end) await wait(20);
    return predicate();
  };
  let child;
  try {
    await writeFile(marker, '\uFEFF' + name + '\r\n');
    const text = JSON.stringify({ entries: manual(2) });
    await writeFile(resolve(folder, 'config.json'), text);
    child = start(url);
    if (!await until(() => connections[0])) throw new Error('Missing first profile connection');
    const first = connections[0];
    first.ws.send(JSON.stringify({ event: { source: 'General', type: 'Custom' }, data: command('clearEntries', 'all') }));
    await wait(160);
    check('profiles: no subscription, push or command before Hello',
      first.messages.length === 0 && await readFile(resolve(folder, 'config.json'), 'utf8') === text);
    hello(first, name);
    const seeded = await until(() => first.messages.length >= 3);
    check('profiles: matching Hello subscribes and replays the right wheel once',
      seeded && first.messages[0].request === 'Subscribe'
      && updates(first.messages.slice(1)).length === 1 && updates(first.messages.slice(1))[0].entries.length === 2
      && statuses(first.messages.slice(1)).length === 1);
    first.ws.terminate();
    if (!await until(() => connections[1], 5500)) throw new Error('Missing second profile connection');
    const second = connections[1];
    hello(second, name + ' other');
    check('profiles: a different name on reconnect receives nothing and releases the guard',
      await until(() => child.exitCode !== null) && child.exitCode !== 0 && second.messages.length === 0);
    await stopChild(child);

    child = start(url);
    if (!await until(() => connections[2])) throw new Error('Missing fresh connection');
    const silent = connections[2];
    check('profiles: a silent peer receives nothing and is retried',
      !!await until(() => connections[3], 10500) && silent.messages.length === 0 && silent.ws.readyState === silent.ws.CLOSED);
    if (connections[3]) hello(connections[3], undefined);
    check('profiles: missing name cannot receive the saved draw',
      await until(() => child.exitCode !== null) && child.exitCode !== 0 && connections[3]?.messages.length === 0);
    await stopChild(child);

    await writeFile(marker, '  \n');
    child = start(url);
    check('profiles: a blank instance file fails before connecting',
      await until(() => child.exitCode !== null) && child.exitCode !== 0 && connections.length === 4);
  } finally {
    await stopChild(child);
    for (const ws of server.clients) ws.terminate();
    server.close();
  }
}

async function testSocketRecovery(start, check) {
  const peers = new Set();
  let attempts = 0;
  const listener = createServer((socket) => {
    attempts++;
    peers.add(socket);
    socket.resume();
    socket.on('error', () => {});
    socket.on('close', () => peers.delete(socket));
  });
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const stalled = start('ws://127.0.0.1:' + listener.address().port + '/');
  try {
    for (let i = 0; i < 120 && attempts < 2; i++) await wait(100);
    check('operations: a stalled handshake is dropped and retried', attempts >= 2 && peers.size <= 1);
  } finally {
    await stopChild(stalled);
    for (const peer of peers) peer.destroy();
    listener.close();
  }

  const silent = new WebSocketServer({ host: '127.0.0.1', port: 0, autoPong: false });
  let connections = 0;
  let firstPing = 0;
  let connected = 0;
  silent.on('connection', (ws) => {
    if (++connections === 1) connected = Date.now();
    ws.on('ping', () => { firstPing ||= Date.now(); });
  });
  await once(silent, 'listening');
  const missingPong = start('ws://127.0.0.1:' + silent.address().port + '/');
  try {
    for (let i = 0; i < 480 && connections < 2; i++) await wait(100);
    check('operations: a 20-second ping detects a missing pong and reconnects',
      connections >= 2 && firstPing - connected >= 19000 && firstPing - connected < 24000);
  } finally {
    await stopChild(missingPong);
    for (const ws of silent.clients) ws.terminate();
    silent.close();
  }
}

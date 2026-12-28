// Exercise the wire contract used by the panel and sidecar. Use two independent
// subscribers so a requester-only replay cannot satisfy the connect check.
import { once } from 'node:events';
import WebSocket from 'ws';
import { mockMessage } from './test-processes.mjs';

export async function checkWire(url, check, mock) {
  const sockets = [];
  const inbox = [];
  const replies = new Map();
  let id = 0;
  function request(ws, data) {
    return new Promise((resolve, reject) => {
      const key = 'wire-' + ++id;
      const timeout = setTimeout(() => {
        replies.delete(key);
        reject(new Error('No reply to ' + data.request));
      }, 3000);
      replies.set(key, (reply) => { clearTimeout(timeout); resolve(reply); });
      ws.send(JSON.stringify({ ...data, id: key }));
    });
  }
  async function subscriber() {
    const ws = new WebSocket(url);
    const messages = [];
    sockets.push(ws);
    inbox.push(messages);
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.id) {
        replies.get(m.id)?.(m);
        replies.delete(m.id);
      }
      if (m.event?.type === 'Custom') messages.push(m.data);
    });
    await once(ws, 'open');
    await request(ws, { request: 'Subscribe', events: { general: ['Custom'] } });
    return ws;
  }
  const payload = '{"type":"fortuna:update","entries":[],"revision":42}';
  const call = (name, args) => request(sockets[0], { request: 'DoAction', action: { name }, args });
  const push = (args) => call('Fortuna Push', args);
  const unpack = (data) => typeof data === 'string' ? JSON.parse(data) : data;
  try {
    await subscriber();
    await subscriber();
    const ack = await push({ fortunaPayload: '  ' + payload + '  ' });
    check('wire: queue receipt includes action, arguments and queue',
      ack.status === 'ok' && ack.args?.actionName === 'Fortuna Push' && ack.args.queueName === 'Fortuna'
      && ack.args.fortunaPayload.trim() === payload && !!ack.args.runningActionId && !!ack.args.actionId && !!Date.parse(ack.args.actionQueuedAt));
    const unknown = await call('Absent Action', {});
    check('wire: unknown action returns an error', unknown.status === 'error' && /Absent Action/.test(unknown.error));
    await push({ fortunaPayload: '{incomplete' });
    await push({ reason: 'overlay-connect' });
    // A command broadcast after both Push runs is a barrier on each connection.
    await call('Fortuna Command', { command: 'status', value: 'barrier' });
    for (let i = 0; i < 100 && !inbox.every((list) => list.some((d) => {
      try { return unpack(d).value === 'barrier'; } catch { return false; }
    })); i++) await new Promise((r) => setTimeout(r, 10));
    check('wire: both subscribers receive a parsed update', inbox.every((list) => JSON.stringify(list[0]) === payload));
    check('wire: malformed Push sends an action error without replacing the last good state', inbox.every((list) => {
      try { return unpack(list[1])?.type === 'fortuna:error' && JSON.stringify(list[2]) === payload; } catch { return false; }
    }));
    check('wire: sync broadcasts the stored update to both clients', inbox.every((list) =>
      list.length === 4 && JSON.stringify(list[2]) === payload && unpack(list[3])?.value === 'barrier'));
    const conditions = (options) => mockMessage(mock, 'conditions', { options });
    await conditions({ delayMs: 100, overlap: true });
    const relay = (value) => call('Fortuna Command', { command: 'status', value });
    await Promise.all([relay('first'), relay('second')]);
    check('wire: queued receipt can precede execution', inbox[0].length === 4);
    for (let i = 0; i < 100 && inbox[0].length < 6; i++) await new Promise((r) => setTimeout(r, 10));
    check('wire: overlap mode can repeat the later arguments',
      inbox[0].slice(4).map((d) => d.value).join(',') === 'second,second');
    await conditions({ fail: 'Fortuna Command' });
    const failed = await relay('will fail');
    await conditions({});
    await relay('end');
    for (let i = 0; i < 100 && inbox[0].length < 8; i++) await new Promise((r) => setTimeout(r, 10));
    check('wire: execution failure is separate from a successful receipt',
      failed.status === 'ok' && inbox[0][6]?.type === 'fortuna:error' && inbox[0][7]?.value === 'end');
  } finally {
    for (const ws of sockets) ws.close();
  }
}

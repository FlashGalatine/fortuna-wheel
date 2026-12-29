// panel-core — the Streamer.bot transport the Fortuna overlay + control page load.
//
// Serve this file at /fortuna-shared/panel-core.js. It speaks Streamer.bot's
// WebSocket protocol with a raw browser WebSocket (no @streamerbot/client / CDN,
// so it works offline in the OBS CEF browser source). It subscribes to
// General.Custom and unwraps every broadcast into window CustomEvents keyed by
// the payload's `type`:
//
//   fortuna:update  — full wheel payload (detail = the payload object)
//   fortuna:command — control relay       (detail = the payload object). The sidecar acts
//                     on commands; the control page reads command "__status", whose value
//                     is the status JSON (docs/PROTOCOL.md). No top-level fortuna:status is sent.
//   fortuna:error   — action-side failure (detail = { message })
//   fortuna:connection — local connection state and discarded request tokens
//   fortuna:receipt — acceptance, timeout or failure for the local request
//
// Streamer.bot has no state-on-connect replay. We recreate it: after the
// Subscribe is acknowledged we fire a DoAction naming the push action, which
// re-broadcasts the persisted payload — so a source added mid-drawing paints
// immediately instead of staying blank.
//
// Config (set a window global before this loads, or — only when served over
// http:// — pass a URL query; file:// OBS sources cannot take query params):
//   window.__SB_WS_URL      — SB WebSocket Server URL (default ws://127.0.0.1:8080/)
//   ?sbport=<n>             — shorthand for ws://127.0.0.1:<n>/  (http:// sources only)
//   window.__SB_SYNC_ACTION — action to DoAction on connect (default 'Fortuna Push'; '' to skip)
//   window.__SB_DEBUG / ?sbdebug=1 — log the connection + message flow

(() => {
  'use strict';

  // A dated reset can have a lower revision than an undated legacy replay.
  // Use revisions only at equal times or when neither snapshot has a date.
  window.__FORTUNA_IS_OLDER = (previous, next) => {
    if (!previous) return false;
    const before = Date.parse(previous.generatedAt);
    const after = Date.parse(next.generatedAt);
    if (Number.isFinite(before) !== Number.isFinite(after)) return Number.isFinite(before);
    if (Number.isFinite(before) && before !== after) return after < before;
    return (next.revision ?? 0) < (previous.revision ?? 0);
  };

  const q = (() => { try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(''); } })();
  const shortcut = q.get('sbport') || '';
  const port = /^\d{1,5}$/.test(shortcut) && Number(shortcut) >= 1 && Number(shortcut) <= 65535
    ? Number(shortcut) : 8080;
  const WS_URL = window.__SB_WS_URL || `ws://127.0.0.1:${port}/`;
  const SYNC_ACTION = (typeof window.__SB_SYNC_ACTION === 'string')
    ? window.__SB_SYNC_ACTION
    : 'Fortuna Push';
  const DEBUG = /[?&]sbdebug=1/.test(location.search) || !!window.__SB_DEBUG;
  const RECONNECT_BASE_MS = 2000;
  const RECONNECT_MAX_MS = 15000;
  const SYNC_FALLBACK_MS = 400; // fire the sync DoAction even if the ack shape isn't recognized

  let ws = null;
  let reconnectDelay = RECONNECT_BASE_MS;
  let msgId = 0;

  const log = (...a) => { if (DEBUG) console.log('[panel-core-sb]', ...a); };

  // Offline indicator — the overlay styles body.offline.
  const setOffline = (off) => { if (document.body) document.body.classList.toggle('offline', off); };

  // Every fortuna:* payload becomes a same-named window CustomEvent with the
  // payload as detail — the overlay and control page pick what they need.
  function dispatch(d) {
    if (!d || typeof d.type !== 'string' || !d.type.startsWith('fortuna:')) return;
    window.dispatchEvent(new CustomEvent(d.type, { detail: d }));
  }

  const signal = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail }));

  function connect() {
    log('connecting to', WS_URL);
    let socket;
    try {
      socket = new WebSocket(WS_URL);
    } catch {
      setOffline(true);
      signal('fortuna:connection', { online: false, reason: 'Could not open the WebSocket.' });
      scheduleReconnect();
      return;
    }
    ws = socket;
    let subId;
    let synced = false;
    let syncTimer;
    function fireSync() {
      if (synced || ws !== socket || socket.readyState !== WebSocket.OPEN) return;
      synced = true;
      clearTimeout(syncTimer);
      setOffline(false);
      if (SYNC_ACTION) window.__FORTUNA_DO_ACTION(SYNC_ACTION, { reason: 'overlay-connect' });
      signal('fortuna:connection', { online: true });
    }

    socket.onopen = () => {
      reconnectDelay = RECONNECT_BASE_MS;
      // Subscribe requires lowercase general. Delivery uses General.
      subId = String(++msgId);
      try {
        socket.send(JSON.stringify({ request: 'Subscribe', id: subId, events: { general: ['Custom'] } }));
        syncTimer = setTimeout(fireSync, SYNC_FALLBACK_MS);
      } catch { socket.close(); }
    };

    socket.onmessage = (evt) => {
      if (ws !== socket) return;
      let m;
      try { m = JSON.parse(evt.data); } catch { return; }
      if (m?.id && !m.event) {
        if (m.id === subId) {
          if (m.status === 'error') {
            signal('fortuna:receipt', { name: 'Subscribe', status: 'error', error: m.error });
            clearTimeout(syncTimer);
            socket.close();
          } else fireSync();
        } else if (m.id === inFlight?.packet.id) {
          finish(m);
        }
        return;
      }
      if (m?.event?.source === 'General' && m.event.type === 'Custom') {
        let d = m.data;
        if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
        dispatch(d);
      }
    };

    socket.onclose = () => {
      if (ws !== socket) return;
      ws = null;
      clearTimeout(syncTimer);
      clearTimeout(inFlightTimer);
      // A spin or add might already have run. Never resend after reconnect.
      const dropped = [inFlight, ...sendQueue].filter(Boolean).map((item) => item.token);
      inFlight = null;
      sendQueue.length = 0;
      setOffline(true);
      signal('fortuna:connection', { online: false, dropped });
      scheduleReconnect();
    };
    socket.onerror = () => log('WebSocket error');
  }

  function scheduleReconnect() {
    setTimeout(() => {
      reconnectDelay = Math.min(reconnectDelay * 1.5, RECONNECT_MAX_MS);
      connect();
    }, reconnectDelay);
  }

  // This page waits for the previous DoAction receipt or a short timeout.
  // Streamer.bot replies when it queues the action. Other pages, sync requests,
  // chat and the sidecar can overlap it. Put Fortuna Command and Fortuna Push
  // together on one blocking queue in Streamer.bot (see README).
  const sendQueue = [];
  let inFlight = null;
  let inFlightTimer = null;
  const ACK_TIMEOUT_MS = 800;

  function receipt(item, reply) {
    signal('fortuna:receipt', {
      token: item.token, name: item.packet.action.name, command: item.packet.args.command,
      status: reply.status, error: reply.error, queueName: reply.args?.queueName,
    });
  }

  function pumpQueue() {
    if (inFlight || !sendQueue.length || ws?.readyState !== WebSocket.OPEN) return;
    const item = sendQueue.shift();
    // Do not dispatch an edit after the dock has already timed it out.
    if (Date.now() - item.queuedAt >= 3000) {
      receipt(item, { status: 'error', error: 'Request expired before it was sent.' });
      pumpQueue();
      return;
    }
    inFlight = item;
    item.packet.id = String(++msgId);
    inFlightTimer = setTimeout(() => finish({ status: 'timeout' }), ACK_TIMEOUT_MS);
    try { ws.send(JSON.stringify(item.packet)); }
    catch { finish({ status: 'error', error: 'Could not send the request.' }); }
  }

  function finish(reply) {
    clearTimeout(inFlightTimer);
    const item = inFlight;
    inFlight = null;
    receipt(item, reply);
    pumpQueue();
  }

  // The optional token stays in this page. A receipt confirms queueing only.
  window.__FORTUNA_DO_ACTION = (name, args, token) => {
    if (ws?.readyState !== WebSocket.OPEN) return false;
    const packet = { request: 'DoAction', action: { name: String(name) }, args: args || {} };
    sendQueue.push({ packet, token, queuedAt: Date.now() });
    pumpQueue();
    return true;
  };
  // Shorthand for the common case: a Fortuna Command. The reserved pair wins in the
  // C# action, so a Set Argument for `command` inside it can't turn this into a spin;
  // `command`/`value` keep older actions working, at the cost of sending the value
  // twice: drop them once those actions are unsupported.
  window.__FORTUNA_SEND_COMMAND = (command, value, token) => {
    const c = String(command);
    const v = value == null ? '' : String(value);
    return window.__FORTUNA_DO_ACTION('Fortuna Command', { command: c, value: v, fortunaCommand: c, fortunaValue: v }, token);
  };

  function init() { setOffline(true); connect(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();

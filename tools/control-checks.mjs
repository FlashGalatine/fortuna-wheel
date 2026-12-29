// Chromium runs the real dock and transport. The in-page socket controls
// receipt and status timing independently, without touching an installed bot.
export async function testControls(browser, http, check) {
  const context = await browser.newContext({ viewport: { width: 550, height: 940 } });
  const failures = [];
  await context.addInitScript(() => {
    window.attempts = [];
    window.sent = [];
    window.WebSocket = class {
      static OPEN = 1;
      constructor(url) {
        attempts.push(url);
        if (location.search.includes('throw=1') && attempts.length === 1) throw new Error('test socket refused');
        this.readyState = 0;
        window.wire = this;
        setTimeout(() => { this.readyState = 1; this.onopen(); }, 0);
      }
      send(text) {
        const m = JSON.parse(text);
        sent.push(m);
        const isEdit = m.args?.command && m.args.command !== 'status';
        const mode = isEdit ? window.response : null;
        if (mode === 'silent') return;
        const answer = mode === 'reject' ? { status: 'error', error: 'The action was not found' }
          : { status: 'ok', args: { queueName: mode === 'default' ? 'Default' : 'Fortuna' } };
        setTimeout(() => this.reply({ id: m.id, ...answer }), 0);
      }
      reply(obj) { this.onmessage({ data: JSON.stringify(obj) }); }
      event(data) { this.reply({ event: { source: 'General', type: 'Custom' }, data }); }
      close() { this.readyState = 3; this.onclose?.(); }
    };
  });
  async function open(path = 'fortuna-shared/control.html?sbport=8084') {
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    page.on('pageerror', (err) => failures.push(err.message));
    page.on('websocket', () => failures.push('unexpected real connection'));
    await page.goto(http + '/' + path);
    await page.waitForFunction(() => window.attempts?.length);
    return page;
  }
  const ready = (p) => p.waitForFunction(() => window.sent.some((m) => m.action?.name === 'Fortuna Push'));
  const commands = (p, name) => p.evaluate((n) => sent.filter((m) => m.args?.command === n).map((m) => m.args), name);
  const status = (p, overrides = {}) => p.evaluate((fields) => {
    wire.event({ type: 'fortuna:command', command: '__status', value: JSON.stringify({
      type: 'fortuna:status', connected: true, entryCount: 2, chatEntryCount: 0, spinning: false, ready: false,
      entryMode: { open: false, maxEntries: 25, windowSec: 0 },
      settings: { removeOnDraw: false, defaultChatTag: 'neutral' }, ...fields,
    }) });
  }, overrides);
  const dock = async (seed = true) => {
    const p = await open();
    await ready(p);
    if (seed) await status(p);
    return p;
  };
  const type = async (p, id, text) => { await p.fill('#' + id, text); await p.press('#' + id, 'Tab'); };
  const draft = (p, id) => p.locator('#' + id).evaluate((el) => el.classList.contains('dirty'));
  const result = (command, requestId, ok = true) => ({ command, requestId, ok, message: ok ? undefined : 'wheel is full' });
  const form = async (p, cap, seconds) => {
    await type(p, 'max-entries', String(cap));
    await type(p, 'window-sec', String(seconds));
    await p.click('#btn-open');
    return JSON.parse((await commands(p, 'openEntries')).at(-1).value);
  };
  try {
    for (const timing of ['none', 'between fields', 'both blurred', 'regular poll', 'after send']) {
      const p = await dock();
      if (timing === 'regular poll') await p.waitForFunction(() => sent.some((m) => m.args?.command === 'status'));
      await type(p, 'max-entries', '50');
      if (timing === 'between fields') await status(p);
      await type(p, 'window-sec', '60');
      if (timing === 'regular poll') {
        await p.waitForFunction(() => sent.filter((m) => m.args?.command === 'status').length >= 2, null, { timeout: 13000 });
      }
      if (timing === 'both blurred' || timing === 'regular poll') await status(p);
      await p.click('#btn-open');
      if (timing === 'after send') await status(p);
      const calls = await commands(p, 'openEntries');
      const data = JSON.parse(calls[0].value);
      check('dock: 50 places and 60 seconds survive ' + timing, calls.length === 1
        && calls[0].value === calls[0].fortunaValue && calls[0].fortunaCommand === 'openEntries'
        && data.maxEntries === 50 && data.windowSec === 60);
      await p.close();
    }
    const p = await dock();
    const other = await dock();
    const a = await form(p, 50, 60);
    const b = await form(other, 50, 60);
    const match = { open: true, maxEntries: 50, windowSec: 60 };
    await status(p, { entryMode: match, result: result('openEntries', b.requestId) });
    check('dock: a receipt and another dock’s identical edit cannot clear a draft',
      !!a.requestId && !!b.requestId && a.requestId !== b.requestId && await draft(p, 'max-entries') && await draft(p, 'window-sec'));
    await type(p, 'max-entries', '64');
    await status(p, { entryMode: match, result: result('openEntries', a.requestId) });
    check('dock: a late result clears only fields still on their submitted edit',
      await draft(p, 'max-entries') && await p.inputValue('#max-entries') === '64' && !await draft(p, 'window-sec'));
    await p.press('#max-entries', 'Escape');
    check('dock: Escape returns to the last confirmed value', !await draft(p, 'max-entries') && await p.inputValue('#max-entries') === '50');
    const zero = await form(p, 50, 0);
    await status(p, { entryMode: match, result: result('openEntries', zero.requestId, false) });
    check('dock: a rejected intentional zero stays editable', zero.windowSec === 0 && await draft(p, 'window-sec')
      && await p.inputValue('#window-sec') === '0' && /wheel is full/i.test(await p.innerText('body')));
    await p.close();
    await other.close();
    const invalid = await dock();
    await type(invalid, 'max-entries', '201');
    await type(invalid, 'window-sec', '');
    await invalid.click('#btn-open');
    check('dock: invalid limits cannot silently become defaults', !(await commands(invalid, 'openEntries')).length);
    await invalid.close();
    for (const order of [['removeOnDraw', 'defaultChatTag'], ['defaultChatTag', 'removeOnDraw']]) {
      const p = await dock(false);
      await p.evaluate(() => wire.event({ type: 'fortuna:command', command: '__status', value: '{}' }));
      check('dock: settings wait for a valid status before ' + order[0],
        await p.isDisabled('#remove-on-draw') && await p.isDisabled('#chat-tag') && !(await commands(p, 'setSettings')).length);
      await status(p);
      for (const key of order) {
        if (key === 'removeOnDraw') await p.check('#remove-on-draw');
        else await p.selectOption('#chat-tag', 'bad');
        const change = JSON.parse((await commands(p, 'setSettings')).at(-1).value);
        check('dock: only ' + key + ' is sent in ' + order.join(' then '),
          change[key] === (key === 'removeOnDraw' ? true : 'bad') && !!change.requestId && !(order.find((x) => x !== key) in change));
        await status(p);
      }
      check('dock: unrelated snapshots preserve both pending settings',
        await p.isChecked('#remove-on-draw') && await p.inputValue('#chat-tag') === 'bad');
      await p.close();
    }
    const unicode = await dock();
    const boundary = 'A'.repeat(79) + '👩‍🚀';
    await unicode.fill('#new-label', boundary + 'x');
    const typed = await unicode.inputValue('#new-label');
    await unicode.click('#btn-add');
    const added = (await commands(unicode, 'addEntry')).at(-1);
    check('dock: Add accepts 80 whole characters including a joined emoji',
      typed === boundary && added && JSON.parse(added.value).label === boundary);
    await unicode.close();
    for (const mode of ['offline', 'reject', 'action', 'silent', 'default']) {
      const p = await dock();
      await p.fill('#new-label', 'Keep me');
      await p.evaluate((mode) => {
        window.response = mode;
        if (mode === 'offline') wire.close();
      }, mode);
      await p.click('#btn-add');
      if (mode === 'action') await p.evaluate(() => wire.event({ type: 'fortuna:error', message: 'Compile failed' }));
      if (mode === 'silent') await p.waitForTimeout(3400);
      else await p.waitForTimeout(60);
      const body = await p.innerText('body');
      const patterns = { offline: /Streamer.bot (?:is )?offline/i, reject: /not found/i,
        action: /Compile failed/i, silent: /unconfirmed|no receipt|unknown/i, default: /blocking queue/i };
      check('dock: Add draft and diagnostic for ' + mode,
        await p.inputValue('#new-label') === 'Keep me' && patterns[mode].test(body));
      if (mode === 'default') {
        const add = JSON.parse((await commands(p, 'addEntry'))[0].value);
        await status(p, { result: result('addEntry', add.requestId) });
        check('dock: matching result clears the original Add', await p.inputValue('#new-label') === '');
      }
      await p.close();
    }

    const disconnected = await dock();
    await disconnected.fill('#new-label', 'My draft');
    await disconnected.evaluate(() => {
      window.response = 'silent';
      document.getElementById('btn-spin').click();
      document.getElementById('btn-add').click();
      wire.close();
    });
    await disconnected.waitForFunction(() => window.attempts.length > 1, null, { timeout: 5000 });
    await disconnected.waitForTimeout(200);
    check('dock: reconnect never replays a spin or a queued Add and requires fresh settings',
      (await commands(disconnected, 'spin')).length === 1 && !(await commands(disconnected, 'addEntry')).length
      && await disconnected.inputValue('#new-label') === 'My draft' && await disconnected.isDisabled('#remove-on-draw'));
    await status(disconnected);
    check('dock: a new status enables settings after reconnect', !await disconnected.isDisabled('#remove-on-draw'));
    await disconnected.close();

    const refused = await dock();
    await refused.fill('#new-label', 'No room');
    await refused.click('#btn-add');
    const add = JSON.parse((await commands(refused, 'addEntry'))[0].value);
    await status(refused, { result: result('addEntry', add.requestId, false) });
    check('dock: sidecar refusal preserves Add and offers a manual retry',
      await refused.inputValue('#new-label') === 'No room' && await refused.isEnabled('#btn-add')
      && /wheel is full/i.test(await refused.innerText('body')));
    await refused.close();

    const changed = await dock();
    await changed.check('#remove-on-draw');
    const first = JSON.parse((await commands(changed, 'setSettings'))[0].value);
    await changed.uncheck('#remove-on-draw');
    const second = JSON.parse((await commands(changed, 'setSettings'))[1].value);
    await status(changed, { settings: { removeOnDraw: true, defaultChatTag: 'bad' }, result: result('setSettings', first.requestId) });
    check('dock: first setting result cannot overwrite a second change',
      !(await changed.isChecked('#remove-on-draw')) && await draft(changed, 'remove-on-draw'));
    await status(changed, { result: result('setSettings', second.requestId) });
    check('dock: latest matching setting result clears its draft', !(await draft(changed, 'remove-on-draw')));
    await changed.close();

    const delayed = await dock();
    await delayed.fill('#new-label', 'First');
    await delayed.click('#btn-add');
    const old = JSON.parse((await commands(delayed, 'addEntry'))[0].value);
    await delayed.fill('#new-label', 'Next');
    await status(delayed, { result: result('addEntry', old.requestId) });
    check('dock: an acknowledged Add cannot erase a newer draft', await delayed.inputValue('#new-label') === 'Next');
    await delayed.evaluate(() => {
      for (const [label, revision, time] of [['Newest', 3, 3], ['Earlier', 2, 1], ['Same time', 1, 3]]) {
        wire.event({ type: 'fortuna:update', generatedAt: new Date(time * 1000).toISOString(), revision, entries: [{ label, id: 'e_a', tag: 'bad' }] });
      }
    });
    check('dock: ignore older lists and lower revisions at the same instant', (await delayed.innerText('#entries')).includes('Newest'));
    await delayed.evaluate(() => wire.event({
      type: 'fortuna:update', revision: 4, generatedAt: new Date(5000).toISOString(),
      entries: [{ id: 'e_a', label: 'W'.repeat(80), tag: 'neutral', source: 'chat' }],
    }));
    for (const width of [320, 530]) {
      await delayed.setViewportSize({ width, height: 990 });
      check('dock: a long label fits and the drawing buttons stay together at ' + width,
        await delayed.evaluate(() => document.documentElement.scrollWidth <= innerWidth
          && document.querySelector('#btn-open').offsetTop === document.querySelector('#btn-close').offsetTop
          && document.querySelector('.entry .rm').getBoundingClientRect().right <= innerWidth));
    }
    await delayed.close();

    const quiet = await dock(false);
    await quiet.waitForTimeout(4100);
    check('dock: receipts without sidecar activity show a silent sidecar', await quiet.isVisible('#sidecar-note'));
    await quiet.close();

    for (const path of ['fortuna-shared/control.html', 'fortuna-overlay/wheel.html']) {
      for (const port of ['1', '65535', '08084', '0', '65536', '123456', '1@invalid.example', '1.5', '-1']) {
        const p = await open(path + '?sbport=' + encodeURIComponent(port));
        const expected = { '1': 1, '65535': 65535, '08084': 8084 }[port] || 8080;
        check(path + ': local port ' + port, await p.evaluate((n) => attempts[0] === 'ws://127.0.0.1:' + n + '/', expected));
        await p.close();
      }
    }
    const retry = await open('fortuna-shared/control.html?sbport=8084&throw=1');
    await retry.waitForTimeout(2500);
    check('transport: retry after a WebSocket constructor failure',
      await retry.evaluate(() => attempts.length === 2 && sent.some((m) => m.request === 'Subscribe')));
    await retry.close();
    const override = await context.newPage();
    await override.addInitScript(() => { window.__SB_WS_URL = 'ws://127.0.0.1:18084/custom'; });
    await override.goto(http + '/fortuna-overlay/wheel.html?sbport=8084');
    await ready(override);
    check('transport: explicit override keeps its endpoint and path',
      await override.evaluate(() => attempts[0] === 'ws://127.0.0.1:18084/custom'));
    await override.close();
    check('dock: no page errors or real sockets during simulated trials', !failures.length, failures.join(', '));
  } finally {
    await context.close();
  }
}

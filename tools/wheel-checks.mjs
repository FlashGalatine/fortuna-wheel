import { readFile } from 'node:fs/promises';

// Step the Chromium clock through the actual renderer. Observe canvas
// calls and the actual card instead of reconstructing the renderer in tests.
export async function testWheel(browser, http, check) {
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => {
    window.__SB_SYNC_ACTION = '';
    const proto = CanvasRenderingContext2D.prototype;
    const methods = {
      clearRect() { window.frame = { angle: null, labels: [], widths: [], stripes: [] }; },
      rotate(r) { if (frame.angle === null) frame.angle = r + Math.PI / 2; },
      fillText(label, x, y, width) { frame.labels.push(label); frame.widths.push([x, width]); },
      arc(x, y, r, a, b) { if (r === 300) frame.stripes.push(b - a); },
    };
    for (const [key, record] of Object.entries(methods)) {
      const original = proto[key];
      proto[key] = function (...args) {
        if (this.canvas.id === 'wheel') record(...args);
        return original.apply(this, args);
      };
    }
    const original = window.getComputedStyle;
    window.styleReads = 0;
    window.getComputedStyle = (...args) => {
      if (args[0] === document.documentElement) window.styleReads++;
      return original(...args);
    };
  });
  try {
    await p.goto(http + '/fortuna-overlay/wheel.html?sbport=8084');
    await p.waitForFunction(() => !document.body.classList.contains('offline'));
    const initial = new Date();
    await p.clock.install({ time: initial });
    await p.clock.pauseAt(new Date(+initial + 1000));
    await p.evaluate(() => {
      const entries = (letters) => Array.from(letters, (label) => ({ label, tag: 'good' }));
      const at = (offset) => new Date(Date.now() + offset).toISOString();
      const spin = (id, changes = {}) => ({
        spinId: id, entryCount: 5, selectedIndex: 3, selectedEntry: entries('D')[0],
        seed: 500, extraSpins: 5, durationMs: 6000, startedAt: at(-6500), state: 'revealed',
        segments: entries('ABCDE'), revealRevision: 5, ...changes,
      });
      const show = (labels, changes = {}) => window.dispatchEvent(new CustomEvent('fortuna:update', { detail: {
        type: 'fortuna:update', revision: 5, entries: entries(labels), spin: null, entryMode: { open: false },
        generatedAt: at(0), ...changes,
      } }));
      const read = () => ({
        ...window.frame,
        card: document.querySelector('#reveal').hidden ? null : document.querySelector('#reveal-label').textContent,
        banner: !document.querySelector('#entries-banner').hidden,
      });
      window.fixture = { entries, at, spin, show, read };
      window.fxRuns = 0;
      const confetti = window.FORTUNA_EFFECTS.good;
      window.FORTUNA_EFFECTS.good = (options) => { window.fxRuns++; return confetti(options); };
    });
    const read = () => p.evaluate(() => fixture.read());
    const atRest = (frame) => Math.abs(frame.angle) < 0.0001 && !frame.card;
    const winner = await p.evaluate(() => {
      const { show, spin, read } = fixture;
      const reveal = spin('winner');
      show('ABCE', { spin: reveal });
      show('ABCE', { spin: reveal });
      window.dispatchEvent(new Event('resize'));
      const f = read();
      return { ...f, under: f.labels[FortunaSpinMath.segmentAt(f.angle, f.labels.length)], effects: fxRuns };
    });
    check('wheel: D wins on frozen ABCDE after removal, resize and duplicate replay',
      winner.card === 'D' && winner.under === 'D' && winner.effects === 1 && winner.labels.join('') === 'ABCDE');
    await p.evaluate(() => {
      const { show, spin } = fixture;
      window.afterDraw = spin('winner', { segments: undefined });
      show('ABCEF', { revision: 6, spin: afterDraw });
    });
    await p.clock.runFor(400);
    const moving = await read();
    const distance = (r) => Math.abs(Math.atan2(Math.sin(r), Math.cos(r)));
    check('wheel: returning to rest is gradual and clears the result card',
      !moving.card && distance(moving.angle) > 0.001 && distance(moving.angle) < distance(winner.angle));
    await p.evaluate(() => {
      window.dispatchEvent(new Event('resize'));
      fixture.show('ABCEF', { revision: 6, spin: afterDraw });
    });
    await p.clock.runFor(720);
    const resting = await read();
    check('wheel: resize and replay do not restart the return or point at E',
      atRest(resting) && resting.labels.join('') === 'ABCEF');
    await p.evaluate(() => fixture.show('OLD', { generatedAt: fixture.at(-10000), revision: 32 }));
    await p.evaluate(() => fixture.show('UNDATED', { generatedAt: undefined, revision: 99 }));
    check('wheel: stale replay cannot replace the resting list', (await read()).labels.join('') === 'ABCEF');

    await p.evaluate(() => {
      const { show, spin, at } = fixture;
      show('ABCE', { spin: spin('expired', { state: 'spinning', startedAt: at(-96000) }) });
    });
    const stale = await read();
    check('wheel: an expired unrevealed replay is already at rest', atRest(stale) && stale.labels.join('') === 'ABCE');
    await p.evaluate(() => {
      const { show, spin, at } = fixture;
      show('ABCE', { spin: spin('abandoned', { state: 'spinning', startedAt: at(-65800) }) });
    });
    await p.clock.runFor(100);
    const before = await read();
    await p.clock.runFor(1800);
    const after = await read();
    check('wheel: a silent spin expires one minute after its end, without inventing a winner',
      !before.card && before.labels.join('') === 'ABCDE' && atRest(after) && after.labels.join('') === 'ABCE'
      && await p.evaluate(() => fxRuns === 1));
    await p.evaluate(() => {
      const { show, at } = fixture;
      show('ABCD', { entryMode: { open: true, maxEntries: 7, windowSec: 10, closesAt: at(-5) } });
    });
    check('wheel: expired timed replay stays hidden', !(await read()).banner);
    for (const mode of ['timed', 'untimed']) {
      const arm = () => p.evaluate((timed) => {
        const { show, at } = fixture;
        show('ABCD', { entryMode: { open: true, maxEntries: 7, windowSec: timed ? 1 : 0,
          closesAt: timed ? at(1000) : null, liveUntil: timed ? null : at(1000) } });
      }, mode === 'timed');
      await arm();
      await p.clock.runFor(600);
      if (mode === 'untimed') { await arm(); await p.clock.runFor(600); }
      const open = await read();
      await p.clock.runFor(500);
      check('wheel: ' + mode + ' banner respects its latest deadline without another event',
        open.banner && !(await read()).banner);
    }
    await p.evaluate(() => {
      const { show, at } = fixture;
      show('ABCD', { revision: 40, generatedAt: at(0), entryMode: { open: true, windowSec: 0, closesAt: null } });
    });
    check('wheel: legacy untimed state without liveness does not invite entries', !(await read()).banner);
    // The earlier of two deadlines must not cancel the later one.
    await p.clock.runFor(10);
    await p.evaluate(() => {
      const { show, at, spin } = fixture;
      show('ABCE', {
        spin: spin('aging', { startedAt: at(-305700) }),
        entryMode: { open: true, maxEntries: 7, windowSec: 1, closesAt: at(100) },
      });
    });
    await p.clock.runFor(150);
    const lastChance = await read();
    await p.clock.runFor(1400);
    check('wheel: local banner expiry leaves the card until its separate five-minute limit',
      !lastChance.banner && lastChance.card === 'D' && atRest(await read()) && await p.evaluate(() => fxRuns === 1));

    await p.evaluate(() => {
      const { show, spin } = fixture;
      show('ABCE', { spin: spin('first') });
      show('ABCEF', { revision: 6 });
    });
    await p.clock.runFor(250);
    await p.evaluate(() => {
      const { show, spin, at, entries } = fixture;
      show('ABCEF', { revision: 7, spin: spin('second', {
        state: 'spinning', startedAt: at(-5200), selectedIndex: 0,
        selectedEntry: entries('A')[0], segments: entries('ABCEF'),
      }) });
    });
    await p.clock.runFor(1300);
    check('wheel: a fresh spin interrupts the return and waits on the correct slice for confirmation',
      await p.evaluate(() => !fixture.read().card && frame.labels[FortunaSpinMath.segmentAt(frame.angle, 5)] === 'A'
        && frame.angle > FortunaSpinMath.TAU && fxRuns === 2));

    for (const count of [6, 18, 200]) {
      const cap = count > 16 ? 14 : 22;
      const sample = await p.evaluate(({ count, cap }) => {
        const { show } = fixture;
        const first = 'A'.repeat(cap - 2) + '🌙' + 'more';
        const joined = 'A'.repeat(cap - 2) + '👩‍🚀' + 'more';
        window.styleReads = 0;
        show(Array.from({ length: count }, (_, i) => [first, joined, 'Ｗ'.repeat(30)][i % 3]), { revision: 50 + count });
        return { angle: frame.angle, labels: frame.labels.slice(0, 3), reads: styleReads,
          within: frame.widths.length === count && frame.widths.every(([x, w]) => w > 0 && x - w >= 42 && x < 304),
          arcs: frame.stripes.length === count && frame.stripes.every((a) => a > 0 && a < 2 * Math.PI / count) };
      }, { count, cap });
      check('wheel: ' + count + ' slices retain whole emoji and joined characters',
        sample.labels[0].endsWith('🌙…') && sample.labels[1].endsWith('👩‍🚀…')
        && sample.labels.every((label) => !/[\uD800-\uDFFF]/u.test(label)));
      check('wheel: ' + count + ' labels stay between hub and rim with one style lookup', sample.within && sample.reads === 1);
      check('wheel: ' + count + ' tag stripes stay inside their slices', sample.arcs);
    }
    check('wheel: no browser errors during replay and expiry', errors.length === 0, errors.join(', '));
  } finally {
    await p.close();
  }
}

// Execute the tutorial itself. Stale updates must leave both the answer
// and the current timer untouched.
export async function testTheme(browser, http, check) {
  const guide = await readFile(new URL('../docs/THEMING.md', import.meta.url), 'utf8');
  const html = guide.match(/```html\r?\n(<!doctype html>[\s\S]*?)\r?\n```/i)?.[1];
  if (!html) throw new Error('Missing eight-ball tutorial');
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    const url = http + '/fortuna-overlay/eightball.html';
    await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body: html }));
    await page.addInitScript(() => { window.WebSocket = class {}; });
    await page.goto(url);
    const now = Date.now();
    await page.clock.install({ time: now });
    await page.clock.pauseAt(now + 1000);
    const result = await page.evaluate(() => {
      const fire = (detail) => window.dispatchEvent(new CustomEvent('fortuna:update', { detail }));
      const shown = () => document.getElementById('ball').classList.contains('revealed');
      const time = (ms) => new Date(Date.now() + ms).toISOString();
      const draw = { type: 'fortuna:update', revision: 1, generatedAt: time(-2000),
        spin: { state: 'revealed', revealRevision: 1, startedAt: time(-7000),
          durationMs: 6000, selectedEntry: { label: 'First' } } };
      const cleared = { ...draw, revision: 2, generatedAt: time(-1000) };
      fire(draw);
      const first = shown();
      fire(cleared);
      const dismissed = !shown();
      fire(draw);
      const stayedHidden = !shown();
      fire({ ...draw, revision: 3, generatedAt: time(0), spin: { ...draw.spin, revealRevision: 3,
        startedAt: time(-305500), selectedEntry: { label: 'Next' } } });
      fire(cleared);
      return { first, dismissed, stayedHidden, latest: shown() && document.getElementById('answer').textContent === 'Next' };
    });
    check('theme: an old replay cannot restore a dismissed answer', result.first && result.dismissed && result.stayedHidden);
    check('theme: an old dismissal cannot hide the next winner', result.latest);
    await page.clock.runFor(600);
    check('theme: the latest winner still expires on time without browser errors',
      !errors.length && !await page.locator('#ball').evaluate((el) => el.classList.contains('revealed')), errors.join(', '));
  } finally {
    await page.close();
  }
}

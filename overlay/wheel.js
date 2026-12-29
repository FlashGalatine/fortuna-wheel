// wheel — the Fortuna overlay renderer. Consumes fortuna:update CustomEvents
// (dispatched by panel-core.js), paints the wheel on a canvas, and derives the
// spin animation from the sidecar's spin block. Every source lands on the
// selected slice. Each uses its own clock to decide when it gets there.
//
// The canvas reads its palette from the CSS custom properties in wheel.css, so
// themes recolor it without touching JS (docs/THEMING.md). Reveal effects are
// dispatched through the window.FORTUNA_EFFECTS registry (effects.js).

(() => {
  'use strict';

  const M = window.FortunaSpinMath;
  const canvas = document.getElementById('wheel');
  const fxCanvas = document.getElementById('fx');
  const revealEl = document.getElementById('reveal');
  const revealLabel = document.getElementById('reveal-label');
  const bannerEl = document.getElementById('entries-banner');
  const bannerCount = document.getElementById('entries-count');
  const ctx = canvas.getContext('2d');

  // Reveal replays: a reconnect re-delivers the persisted payload, which still
  // carries the last revealed spin. The card re-shows while the reveal is on show
  // (spin-math.js); the effect only fires close to the actual moment (and once per spin).
  const EFFECT_MAX_AGE_MS = 10 * 1000;
  const REST_MS = 1000;
  const characters = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const hub = document.querySelector('.hub');

  let state = null; // latest fortuna:update payload
  let painted = []; // the slices on the wheel, frozen during a spin (spin-math.js)
  let labels = [];
  let visibleSpin = null;
  let returning = null;
  let expiry = null;
  let raf = null;
  let effectCancel = null;
  let effectSpinId = null;

  function theme() {
    const style = getComputedStyle(document.documentElement);
    return (name) => style.getPropertyValue(name);
  }

  function segColors(cssVar) {
    const list = cssVar('--fortuna-seg-colors').split(',').map((s) => s.trim()).filter(Boolean);
    return list.length ? list : ['#3d348b', '#7678ed', '#f7b801', '#f18701', '#f35b04'];
  }

  function shortLabel(text, limit) {
    const clean = text.replace(/[\uD800-\uDFFF]/gu, '\uFFFD');
    if (clean.length <= limit) return clean;
    const parts = characters ? characters.segment(clean) : clean;
    const units = [];
    for (const part of parts) {
      if (units.length === limit) return units.slice(0, -1).join('') + '…';
      units.push(part.segment ?? part);
    }
    return clean;
  }

  // ── Wheel painting ──────────────────────────────────────────────────────────

  function draw(rotation, cssVar = theme()) {
    const dpr = window.devicePixelRatio || 1;
    const size = canvas.clientWidth;
    if (canvas.width !== Math.round(size * dpr)) {
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    const entries = painted;
    const n = entries.length;
    const cx = size / 2;
    const cy = size / 2;
    const rimW = parseFloat(cssVar('--fortuna-rim-width')) || 14;
    const R = size / 2 - 2;
    const r = R - rimW;

    // Rim.
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, M.TAU);
    ctx.fillStyle = cssVar('--fortuna-rim-color').trim() || '#1b1b2f';
    ctx.fill();

    if (!n) {
      // Empty wheel: a dim disc with a hint.
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, M.TAU);
      ctx.fillStyle = 'rgba(255,255,255,.08)';
      ctx.fill();
      ctx.fillStyle = cssVar('--fortuna-label-color').trim() || '#fff';
      ctx.globalAlpha = 0.6;
      ctx.font = cssVar('--fortuna-label-font').trim() || '600 22px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Add entries to the wheel', cx, cy);
      ctx.globalAlpha = 1;
      return;
    }

    const colors = segColors(cssVar);
    const seg = M.TAU / n;
    const pad = Math.min(0.02, seg * 0.15);
    const line = cssVar('--fortuna-seg-line').trim() || 'rgba(0,0,0,.35)';
    const ink = cssVar('--fortuna-label-color').trim() || '#fff';
    const tags = new Map(['good', 'bad', 'neutral'].map((tag) =>
      [tag, cssVar(`--fortuna-tag-${tag}`).trim() || '#8d8d99']));
    const font = cssVar('--fortuna-label-font').trim() || '600 22px sans-serif';
    const outer = r - 18;
    // Dense wheels have less height near the hub. Start labels farther
    // out and reduce their height before they spill into the next slice.
    const px = Number(font.match(/([\d.]+)px/)?.[1]) || 22;
    const height = Math.min(px, seg * r * 0.5);
    const inner = Math.max((hub?.offsetWidth ?? 84) / 2 + 8, height * 1.2 / seg);
    const labelFont = height < px ? font.replace(/[\d.]+px/, height + 'px') : font;

    ctx.save();
    ctx.translate(cx, cy);
    // Canvas 0 rad is 3 o'clock; the pointer sits at 12 o'clock. Segment 0
    // starts AT the pointer when rotation is 0.
    ctx.rotate(rotation - Math.PI / 2);

    for (let i = 0; i < n; i++) {
      const a0 = i * seg;
      const a1 = a0 + seg;

      // Slice.
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r, a0, a1);
      ctx.closePath();
      ctx.fillStyle = colors[i % colors.length];
      ctx.fill();
      ctx.strokeStyle = line;
      ctx.lineWidth = 2;
      ctx.stroke();

      // Tag stripe just inside the rim.
      ctx.beginPath();
      ctx.arc(0, 0, r - 4, a0 + pad, a1 - pad);
      ctx.strokeStyle = tags.get(entries[i].tag) || '#8d8d99';
      ctx.lineWidth = 7;
      ctx.stroke();

      // Label along the slice's bisector, reading outward.
      ctx.save();
      ctx.rotate(a0 + seg / 2);
      ctx.fillStyle = ink;
      ctx.font = labelFont;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      if (outer > inner) ctx.fillText(labels[i], outer, 0, outer - inner);
      ctx.restore();
    }
    ctx.restore();
  }

  // ── Spin animation ──────────────────────────────────────────────────────────

  function stopAnim() {
    if (raf) { cancelAnimationFrame(raf); raf = null; }
  }

  function spinN(spin) {
    return Math.max(spin.entryCount || state.entries.length, 1);
  }

  function currentRotation(now) {
    if (visibleSpin) {
      return M.rotationAt(now - Date.parse(visibleSpin.startedAt), visibleSpin, spinN(visibleSpin));
    }
    if (!returning) return 0;
    const t = M.progress(now - returning.start, REST_MS);
    if (t === 1) { returning = null; return 0; }
    return returning.from * (1 - t * t * (3 - 2 * t));
  }

  function animate(cssVar) {
    stopAnim();
    const tick = (vars) => {
      const now = Date.now();
      draw(currentRotation(now), vars);
      // At the landing we wait for the sidecar to announce the result.
      const moving = visibleSpin && now < Date.parse(visibleSpin.startedAt) + visibleSpin.durationMs;
      raf = moving || returning ? requestAnimationFrame(() => tick()) : null;
    };
    tick(cssVar);
  }

  // ── Reveal card + effects ───────────────────────────────────────────────────

  function showReveal(spin, cssVar) {
    const entry = spin.selectedEntry;
    revealLabel.textContent = entry.label;
    revealEl.classList.remove('tag-good', 'tag-bad', 'tag-neutral');
    revealEl.classList.add(`tag-${entry.tag}`);
    revealEl.hidden = false;

    const age = Date.now() - (Date.parse(spin.startedAt) + spin.durationMs);
    if (age <= EFFECT_MAX_AGE_MS && effectSpinId !== spin.spinId) {
      effectSpinId = spin.spinId;
      if (effectCancel) { try { effectCancel(); } catch {} }
      const fx = window.FORTUNA_EFFECTS && window.FORTUNA_EFFECTS[entry.tag];
      const durationMs = parseInt(cssVar('--fortuna-fx-duration'), 10) || 4000;
      effectCancel = fx ? fx({ canvas: fxCanvas, entry, durationMs, vars: cssVar }) : null;
    }
  }

  function hideReveal() {
    revealEl.hidden = true;
    if (effectCancel) { try { effectCancel(); } catch {} effectCancel = null; }
  }

  // ── State intake ────────────────────────────────────────────────────────────

  function render() {
    clearTimeout(expiry);
    const now = Date.now();
    const { spin, entryMode, entries } = state;
    // Older cached copies of spin-math.js do not know the expiry rules.
    const until = spin && (M.expiresAt ? M.expiresAt(spin) :
      Date.parse(spin.startedAt) + spin.durationMs + (spin.state === 'spinning' ? 60000 : 300001));
    const reveal = spin?.state === 'revealed' && now < until &&
      (M.revealOnShow ? M.revealOnShow(state, now) : spin.revealRevision == null || spin.revealRevision === state.revision);
    const active = reveal || (spin?.state === 'spinning' && now < until);
    if (active) {
      returning = null;
    } else if (visibleSpin?.state === 'revealed') {
      // Return by the shorter arc. A replay or resize must not restart it.
      const angle = currentRotation(now);
      returning = { start: now, from: Math.atan2(Math.sin(angle), Math.cos(angle)) };
    }
    visibleSpin = active ? spin : null;
    const next = active && M.paintedEntries ? M.paintedEntries(state, now) : entries;
    if (painted !== next) {
      painted = next;
      labels = next.map((e) => shortLabel(e.label, next.length > 16 ? 14 : 22));
    }

    // Timed drawings use their deadline. Untimed ones require a renewed
    // lease, so even a disconnected overlay retires a stale invitation.
    const deadline = entryMode?.open ? Date.parse(entryMode.closesAt || (entryMode.windowSec ? null : entryMode.liveUntil)) : NaN;
    bannerEl.hidden = !(now < deadline);
    if (!bannerEl.hidden) {
      const chatCount = entries.filter((e) => e.source === 'chat').length;
      bannerCount.textContent = `${chatCount} / ${entryMode.maxEntries} entered`;
    }
    const wake = Math.min(active ? until : Infinity, bannerEl.hidden ? Infinity : deadline);
    if (Number.isFinite(wake)) expiry = setTimeout(render, Math.min(wake - now, 2147483647));

    const cssVar = theme();
    if (reveal) showReveal(spin, cssVar);
    else hideReveal();
    animate(cssVar);
  }

  function apply(payload) {
    // A reset can restart the revision counter. Prefer the newer timestamp,
    // falling back to revisions for equal times or two legacy snapshots.
    if (state) {
      const last = Date.parse(state.generatedAt);
      const next = Date.parse(payload.generatedAt);
      if (Number.isFinite(last) && (!Number.isFinite(next) || next < last)) return;
      if (Object.is(next, last) && payload.revision < state.revision) return;
    }
    state = payload;
    render();
  }

  window.addEventListener('fortuna:update', (e) => apply(e.detail));
  window.addEventListener('resize', () => { if (state) draw(currentRotation(Date.now())); });

  draw(0);
})();

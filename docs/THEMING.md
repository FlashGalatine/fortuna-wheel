# Theming Fortuna

The wheel is painted on a `<canvas>`, but the canvas **reads its entire palette
from CSS custom properties** via `getComputedStyle` — so a pure-CSS re-skin
recolors segments, rim, labels, pointer, and hub without touching JavaScript.
The reveal effects (confetti / rain / glow) are a swappable JS registry.
And because the wire protocol carries no wheel-specific data at all, an
advanced theme can replace the whole presentation with something else entirely —
a Magic 8-ball, a crystal ball, a gacha capsule (see the tutorial at the end).

## The CSS variables

All defined in a `:root` block at the top of [overlay/wheel.css](../overlay/wheel.css):

| Variable | What it controls |
|---|---|
| `--fortuna-wheel-size` | Wheel diameter (default `640px`) |
| `--fortuna-rim-width` | Outer ring thickness |
| `--fortuna-seg-colors` | Comma-separated fills, cycled around the wheel |
| `--fortuna-tag-good` / `-bad` / `-neutral` | Per-tag rim stripe + reveal-card tint |
| `--fortuna-rim-color`, `--fortuna-seg-line` | Rim fill, segment divider stroke |
| `--fortuna-label-color`, `--fortuna-label-font` | Segment label text (full CSS `font` shorthand) |
| `--fortuna-pointer-color`, `--fortuna-pointer-size` | The 12-o'clock pointer triangle |
| `--fortuna-hub-color`, `--fortuna-hub-size` | Center hub disc |
| `--fortuna-reveal-*` | Result card: `bg`, `ink`, `accent`, `font`, `kicker-font` |
| `--fortuna-banner-*` | `!entry` banner: `bg`, `ink`, `accent` |
| `--fortuna-fx-good-colors` | Confetti palette (comma-separated) |
| `--fortuna-fx-bad-color` | Rain streak color |
| `--fortuna-fx-neutral-glow` | Neutral reveal glow color |
| `--fortuna-fx-duration` | Effect run time in ms (unitless number) |

## Three ways to re-skin

1. **OBS per-source Custom CSS** — paste overrides into the browser source's
   Custom CSS box:
   ```css
   :root {
     --fortuna-seg-colors: #2b2d42, #8d99ae, #edf2f4, #ef233c, #d90429;
     --fortuna-pointer-color: #ef233c;
     --fortuna-label-font: 700 24px "Bahnschrift", sans-serif;
   }
   ```
2. **Edit `overlay/wheel.css`** — change the `:root` block once for every source.
3. **A theme script** — load an extra `<script>`/`<link>` after the stock files
   to override CSS *and* effects (below).

`body.offline` is toggled by panel-core whenever Streamer.bot is unreachable —
the stock sheet dims and desaturates the stage; style it however you like.

## Swapping the reveal effects

[overlay/effects.js](../overlay/effects.js) publishes a registry:

```js
window.FORTUNA_EFFECTS = { good: confettiBurst, bad: rainFall, neutral: softGlow };
```

At reveal, wheel.js calls `FORTUNA_EFFECTS[tag]({ canvas, entry, durationMs, vars })`:

- `canvas` — the full-viewport `#fx` layer, yours to paint
- `entry` — the drawn entry (`label`, `tag`, `source`)
- `durationMs` — from `--fortuna-fx-duration`
- `vars(name)` — live CSS variable lookup

Return a cleanup function that stops the animation and clears its canvas.
The wheel calls it when the reveal is dismissed or a new effect replaces
the old one. A replay, settings change or viewer entry that keeps the
same reveal visible leaves the effect running. Make cleanup safe to call
even after the animation has finished.

The built-in wheel starts an effect once per spin per loaded page, within
ten seconds of the expected landing. An older result can still show its
card without the animation. To replace an effect, add a script after
`effects.js` in `wheel.html` or your theme copy.

```html
<script src="effects.js"></script>
<script>
  // Fireworks instead of confetti — palette still comes from the CSS var.
  window.FORTUNA_EFFECTS.good = ({ canvas, durationMs, vars }) => {
    const colors = vars('--fortuna-fx-good-colors').split(',').map(s => s.trim());
    const ctx = canvas.getContext('2d');
    canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight;
    let raf, t0 = performance.now();
    (function frame(now) {
      const t = (now - t0) / 1000;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (now - t0 > durationMs) return;
      for (let i = 0; i < 60; i++) {
        const a = i / 60 * Math.PI * 2;
        ctx.fillStyle = colors[i % colors.length];
        ctx.beginPath();
        ctx.arc(canvas.width / 2 + Math.cos(a) * 300 * t,
                canvas.height / 3 + Math.sin(a) * 300 * t + 150 * t * t, 4, 0, 7);
        ctx.fill();
      }
      raf = requestAnimationFrame(frame);
    })(t0);
    return () => { cancelAnimationFrame(raf); ctx.clearRect(0, 0, canvas.width, canvas.height); };
  };
</script>
```

## Anatomy of the overlay DOM

```
body
├── canvas#fx.fx                 full-viewport effect layer
└── main.stage
    ├── .wheel-wrap
    │   ├── canvas#wheel.wheel   the painted wheel
    │   ├── .pointer             CSS triangle at 12 o'clock
    │   └── .hub                 center disc
    ├── #reveal.reveal           result card (.tag-good/.tag-bad/.tag-neutral)
    │   ├── .reveal-kicker
    │   └── #reveal-label.reveal-label
    └── #entries-banner.entries-banner   "!entry · N / max entered"
```

## A theme that draws its own slices

Use `spin.segments` through the reveal so the pointer stays on the winner
even when `removeOnDraw` changes the list. Load `spin-math.js` and use
`FortunaSpinMath.paintedEntries(payload, Date.now())` to choose the list.
Clear the card when `FortunaSpinMath.revealOnShow(payload, Date.now())`
becomes false and return the current wheel to zero rotation. Schedule a
refresh at `FortunaSpinMath.expiresAt(spin)` even when updates stop.
[Protocol details](PROTOCOL.md#fortunaupdate--the-persisted-wheel-state) cover expiry and older payloads.

## Tutorial: a Magic 8-ball theme from scratch

The payload is presentation-agnostic (docs/PROTOCOL.md): **any HTML page that
loads `/fortuna-shared/panel-core.js` and listens for `fortuna:update` is a
valid Fortuna surface.** The sidecar decides the winner and the timing; your
page decides everything visual. A complete, working 8-ball:

```html
<!doctype html><meta charset="utf-8">
<style>
  body { background: transparent; display: grid; place-items: center; height: 100vh; margin: 0; }
  .ball { width: 420px; height: 420px; border-radius: 50%;
          background: radial-gradient(circle at 35% 30%, #444, #000);
          display: grid; place-items: center; transition: transform .1s; }
  .ball.shaking { animation: shake .3s infinite; }
  @keyframes shake { 25% { transform: translate(-12px, 6px) rotate(-3deg); }
                     75% { transform: translate(12px, -6px) rotate(3deg); } }
  .window { width: 150px; height: 150px; border-radius: 50%; background: #06062a;
            color: #cfd6ff; display: grid; place-items: center; text-align: center;
            font: 700 18px/1.3 system-ui; padding: 18px; opacity: 0; transition: opacity .6s; }
  .ball.revealed .window { opacity: 1; }
</style>
<div class="ball" id="ball"><div class="window" id="answer"></div></div>
<script src="spin-math.js"></script>
<script src="/fortuna-shared/panel-core.js"></script>
<script>
  const ball = document.getElementById('ball');
  const answer = document.getElementById('answer');
  let timer = null;
  let latest = null;
  window.addEventListener('fortuna:update', (e) => {
    // Ignore an old replay before it can reset the current answer or timer.
    if (window.__FORTUNA_IS_OLDER(latest, e.detail)) return;
    latest = e.detail;
    const spin = latest.spin;
    clearTimeout(timer);
    ball.classList.remove('shaking', 'revealed');
    if (!spin) return;                               // only before the first draw
    const msLeft = Date.parse(spin.startedAt) + spin.durationMs - Date.now();
    if (spin.state === 'spinning' && msLeft > 0) {
      ball.classList.add('shaking');                 // shake for the spin duration
      timer = setTimeout(() => ball.classList.remove('shaking'), msLeft);
    } else if (FortunaSpinMath.revealOnShow(e.detail, Date.now())) {
      answer.textContent = spin.selectedEntry.label;
      ball.classList.add('revealed');
      const until = FortunaSpinMath.expiresAt(spin);
      timer = setTimeout(() => ball.classList.remove('revealed'), until - Date.now());
    }
  });
</script>
```

Save the page as `overlay/eightball.html` and use
`http://127.0.0.1:7474/fortuna-overlay/eightball.html` in OBS.
The animation uses the shared `spin` block and the browser clock.
[Keep clocks synchronized](OPERATIONS.md#clocks-and-replay) and wait for
a confirmed reveal before showing the answer. The selected entry's
`tag` can choose a custom effect.

## Dev loop without Streamer.bot

Use the [isolated practice setup](OPERATIONS.md#practice-without-a-live-bot)
when a real bot is running. The mock landing page links to the control
page, wheel and sample payload. A POST to `/mock/push` on the **mock**
HTTP port accepts a custom `fortuna:update`. To test expiry, use a fresh
`generatedAt` and a `startedAt` relative to the current time. For custom
themes use the same `?sbport=` as the mock wheel.

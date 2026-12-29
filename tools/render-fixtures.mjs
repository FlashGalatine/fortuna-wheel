// Both the renderer checks and the README screenshots need an active
// untimed drawing. A fixed timestamp would eventually become a stale replay.
export function openDrawing(sample) {
  const liveUntil = new Date(Date.now() + 30000).toISOString();
  return { ...sample, entryMode: { ...sample.entryMode, open: true, windowSec: 0, closesAt: null, liveUntil } };
}

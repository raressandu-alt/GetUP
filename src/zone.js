// Zone enter/exit tracking with hysteresis + cooldown, so a GPS fix wobbling on the
// edge of a circle doesn't fire enter/exit/enter/exit. Pure logic: no React, no sensors.
import { dist } from './core';

export const EXIT_MARGIN_M = 10;   // enter at radius R, leave only beyond R + 10 m
export const COOLDOWN_MS = 8000;   // min time between two events of the same zone

export function createZoneTracker({ exitMargin = EXIT_MARGIN_M, cooldownMs = COOLDOWN_MS, now = () => Date.now() } = {}) {
  let current = null;              // id of the zone we're inside
  const lastEvent = new Map();     // zoneId -> timestamp of last enter/exit event

  /**
   * Feed a new position. Returns { inside: zone|null, events: [{type:'enter'|'exit', zone}] }.
   * zones: [{ id, center:{latitude,longitude}, radius }], already filtered to active ones.
   */
  function update(pos, zones) {
    const events = [];
    if (!pos) return { inside: zones.find(z => z.id === current) || null, events };
    const t = now();
    const cur = zones.find(z => z.id === current) || null;

    if (cur) {
      // still inside unless we're clearly past the outer (hysteresis) ring
      if (dist(pos, cur.center) > cur.radius + exitMargin) {
        current = null;
        if (t - (lastEvent.get(cur.id) ?? -Infinity) >= cooldownMs) { events.push({ type: 'exit', zone: cur }); lastEvent.set(cur.id, t); }
      }
    } else if (current) {
      current = null; // zone disappeared (collected / regenerated): leave silently
    }
    if (!current) {
      const enter = zones
        .map(z => ({ z, d: dist(pos, z.center) }))
        .filter(({ z, d }) => d <= z.radius)
        .sort((a, b) => a.d - b.d)[0]?.z;
      if (enter) {
        current = enter.id;
        if (t - (lastEvent.get(enter.id) ?? -Infinity) >= cooldownMs) { events.push({ type: 'enter', zone: enter }); lastEvent.set(enter.id, t); }
      }
    }
    return { inside: zones.find(z => z.id === current) || null, events };
  }
  return { update, get currentId() { return current; }, reset() { current = null; lastEvent.clear(); } };
}

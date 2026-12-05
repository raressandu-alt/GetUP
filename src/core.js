// Shared logic: geo math, reward economy, zone generation, persistence.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
const EARTH = 6371000;
export const toRad = d => (d * Math.PI) / 180;
export const toDeg = r => (r * 180) / Math.PI;
export const angDiff = (a, b) => ((a - b + 540) % 360) - 180;

export function dist(a, b) {
  const dLat = toRad(b.latitude - a.latitude), dLng = toRad(b.longitude - a.longitude);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.sqrt(s));
}
export function bearing(a, b) {
  const p1 = toRad(a.latitude), p2 = toRad(b.latitude), dl = toRad(b.longitude - a.longitude);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}
export function offset(p, m, brg) {
  const d = m / EARTH, t = toRad(brg), p1 = toRad(p.latitude), l1 = toRad(p.longitude);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
  const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { latitude: toDeg(p2), longitude: toDeg(l2) };
}
export function rng(seed) { // deterministic PRNG
  let h = 2166136261;
  for (const c of String(seed)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => {
    h += 0x6d2b79f5; let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const fmtDist = m => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);
export const cardinal = b => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(b / 45) % 8];

// ---------- economy (demo values — real amounts depend on provider deals) ----------
export const PROVIDERS = {
  claude: { name: 'Claude', org: 'Anthropic', color: '#E8875B', kind: 'usage credits', fmt: n => `${Math.round(n).toLocaleString()} credits` },
  openai: { name: 'OpenAI', org: 'OpenAI', color: '#EDEDED', kind: 'API credit', fmt: n => `$${n.toFixed(2)}` },
  gemini: { name: 'Gemini', org: 'Google', color: '#7AA7FF', kind: 'API credit', fmt: n => `$${n.toFixed(2)}` },
};
const BASE = { claude: 100, openai: 0.5, gemini: 0.5 };
export const RARITY = [
  { id: 'common', label: 'Common', w: 52, color: '#A3ACB9', mult: 1, radius: 70, xp: 10 },
  { id: 'uncommon', label: 'Uncommon', w: 26, color: '#5EE38B', mult: 2, radius: 60, xp: 20 },
  { id: 'rare', label: 'Rare', w: 13, color: '#4CC3FF', mult: 5, radius: 50, xp: 50 },
  { id: 'epic', label: 'Epic', w: 7, color: '#C38BFF', mult: 10, radius: 45, xp: 100 },
  { id: 'legendary', label: 'Legendary', w: 2, color: '#FFC53D', mult: 40, radius: 40, xp: 400 },
];
export const RAR = Object.fromEntries(RARITY.map(r => [r.id, r]));
const SPOTS = [
  { text: 'on the side of a building', elev: [6, 18] },
  { text: 'near a street corner, around eye level', elev: [-3, 4] },
  { text: 'low, close to the sidewalk', elev: [-16, -7] },
  { text: 'above a doorway or a sign', elev: [12, 22] },
  { text: 'by a lamp post or a tree', elev: [0, 10] },
];
export const CATS = [
  { id: 'pothole', label: 'Pothole' },
  { id: 'road_damage', label: 'Road damage' },
  { id: 'construction', label: 'Construction' },
  { id: 'closure', label: 'Closure' },
  { id: 'sidewalk_obstacle', label: 'Sidewalk block' },
  { id: 'debris', label: 'Debris' },
  { id: 'flooding', label: 'Flooding' },
  { id: 'snow_ice', label: 'Snow / ice' },
  { id: 'event', label: 'Event / crowd' },
];
export const CAT = Object.fromEntries(CATS.map(c => [c.id, c]));
export const DEMO_START = { latitude: 37.7596, longitude: -122.4269 }; // Dolores Park, SF
export const level = xp => Math.floor(Math.sqrt(xp / 40)) + 1;
export const levelXp = l => 40 * (l - 1) ** 2;

function pickRarity(r) {
  let x = r() * RARITY.reduce((s, q) => s + q.w, 0);
  for (const q of RARITY) { if ((x -= q.w) < 0) return q; }
  return RARITY[0];
}
const CELL = 0.005; // ~550 m grid; rewards rotate daily
export function makeZones(center, pois = []) {
  const day = Math.floor(Date.now() / 864e5);
  const ci = Math.floor(center.latitude / CELL), cj = Math.floor(center.longitude / CELL);
  const zones = [], used = new Set();
  for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) {
    const i = ci + di, j = cj + dj, r = rng(`${day}:${i}:${j}`);
    const n = 1 + Math.floor(r() * 2.4);
    for (let k = 0; k < n; k++) {
      const rar = pickRarity(r);
      const provider = ['claude', 'claude', 'openai', 'gemini'][Math.floor(r() * 4)];
      let exact = { latitude: (i + 0.1 + r() * 0.8) * CELL, longitude: (j + 0.1 + r() * 0.8) * CELL };
      let poi = null, best = null, bd = 160;
      for (const p of pois) { if (used.has(p.id)) continue; const d = dist(exact, p); if (d < bd) { bd = d; best = p; } }
      if (best) { used.add(best.id); exact = { latitude: best.latitude, longitude: best.longitude }; poi = best.name; }
      const spot = SPOTS[Math.floor(r() * SPOTS.length)];
      zones.push({
        id: `${day}-${i}-${j}-${k}`, provider, rarity: rar.id, amount: BASE[provider] * rar.mult, poi,
        exact, center: offset(exact, r() * rar.radius * 0.55, r() * 360), radius: rar.radius,
        spot, elev: lerp(spot.elev[0], spot.elev[1], r()), fallbackBearing: r() * 360,
      });
    }
  }
  return zones;
}
export async function fetchPOIs(c) {
  const d = 0.014;
  const bbox = [c.latitude - d, c.longitude - d * 1.3, c.latitude + d, c.longitude + d * 1.3].map(v => v.toFixed(3)).join(',');
  const q = `[out:json][timeout:8];(node["tourism"~"artwork|viewpoint"](${bbox});node["amenity"="fountain"](${bbox});node["historic"~"memorial|monument"](${bbox});way["leisure"="park"](${bbox});way["leisure"="playground"](${bbox}););out center 250;`;
  const ctl = new AbortController(); setTimeout(() => ctl.abort(), 9000);
  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'data=' + encodeURIComponent(q), signal: ctl.signal,
  });
  const js = await res.json();
  const label = { artwork: 'a public artwork', viewpoint: 'a viewpoint', fountain: 'a fountain', memorial: 'a memorial', monument: 'a monument', park: 'a park', playground: 'a playground' };
  return js.elements.map(e => ({
    id: e.type + e.id,
    latitude: e.lat ?? e.center?.lat, longitude: e.lon ?? e.center?.lon,
    name: e.tags?.name || label[e.tags?.tourism || e.tags?.amenity || e.tags?.historic || e.tags?.leisure] || 'a landmark',
  })).filter(p => p.latitude && p.longitude);
}

// ---------- persistence ----------
export const DEFAULTS = {
  onboarded: false,
  wallet: { claude: 0, openai: 0, gemini: 0 },
  history: [], collected: [], obs: [], xp: 0, explored: 0,
  consent: { observe: false, commercial: false, decided: false },
  vibrations: true,
  footage: false,                      // send street frames to the laptop server
  serverUrl: 'http://10.0.0.70:8787',
  deviceId: null,
};
export async function loadAll() {
  const out = { ...DEFAULTS };
  const pairs = await AsyncStorage.multiGet(Object.keys(DEFAULTS).map(k => 'getup:' + k));
  for (const [k, v] of pairs) if (v != null) { try { out[k.slice(6)] = JSON.parse(v); } catch {} }
  if (!out.deviceId) { out.deviceId = 'dev-' + Math.random().toString(36).slice(2, 12); save('deviceId', out.deviceId); }
  return out;
}
export const save = (k, v) => AsyncStorage.setItem('getup:' + k, JSON.stringify(v)).catch(() => {});

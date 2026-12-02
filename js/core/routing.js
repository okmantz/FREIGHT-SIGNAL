// Road routing for the lane map (v24). Asks a public routing server for the real road route between the pickup and the drop and falls back,
// in order, to a second server and then to an honest estimate (straight line x a road factor, clearly labelled).
//
//   1. Valhalla "truck" costing (FOSSGIS public server): honours truck size, weight and hazmat, avoids roads a 53' trailer cannot use.
//   2. OSRM "driving" (public demo server): the car route; a little shorter and faster than a truck, but a real road route.
//   3. Estimate: great-circle line, miles = straight line x the road factor in lanes.js. Never presented as a road route.
//
// Only the two coordinates (the ZIP-code centres of the pickup and drop) are sent. No load, customer, carrier or rate data.
// Both servers are free community services with fair-use limits, so results are cached for the session and requests are never repeated needlessly.
// Pure with an injectable fetch, so it is fully unit-testable without a network.

import { decodePolyline, fromLngLat, greatCirclePath, haversineMiles } from './geo.js';
import { roadMilesFromStraight } from './lanes.js';
import { equipInfo } from './equipment.js';

export const ROUTERS = [
  { id: 'valhalla', label: 'Truck route (OpenStreetMap Valhalla)', url: 'https://valhalla1.openstreetmap.de/route', truck: true },
  { id: 'osrm', label: 'Driving route (OSRM)', url: 'https://router.project-osrm.org/route/v1/driving', truck: false },
];

/** Truck dimensions sent to Valhalla (metric, as it wants them): a standard 53' van at 80,000 lb gross. */
export function truckProfile(equip) {
  const info = equipInfo(equip); const label = info ? info.label : '';
  const haz = /haz/i.test(label);
  const flat = /flat|step|lowboy|landoll|gooseneck|conestoga/i.test(label);
  return { height: flat ? 4.4 : 4.11, width: 2.6, length: /sprinter|cargo/i.test(label) ? 7 : /straight|box/i.test(label) ? 9.5 : 16.15, weight: 36.29, axle_load: 9.07, hazmat: haz };
}

export const roundCoord = (n) => Math.round(Number(n) * 1e4) / 1e4;
export const routeCacheKey = (from, to, equip = '') => [from[0], from[1], to[0], to[1]].map(roundCoord).join(',') + '|' + (equipInfo(equip) ? String(equip).toUpperCase() : 'V');

export function valhallaUrl(base, from, to, equip = 'V') {
  const body = { locations: [{ lat: roundCoord(from[0]), lon: roundCoord(from[1]) }, { lat: roundCoord(to[0]), lon: roundCoord(to[1]) }], costing: 'truck', costing_options: { truck: truckProfile(equip) }, directions_options: { units: 'miles' }, id: 'fs-lane' };
  return base + '?json=' + encodeURIComponent(JSON.stringify(body));         // GET with ?json= keeps it a "simple" cross-origin request (no pre-flight)
}
export function osrmUrl(base, from, to) {
  return `${base}/${roundCoord(from[1])},${roundCoord(from[0])};${roundCoord(to[1])},${roundCoord(to[0])}?overview=full&geometries=geojson&steps=false&alternatives=false`;
}

/** Valhalla JSON -> { miles, minutes, coords } (throws a readable Error when the server said no). */
export function parseValhalla(json) {
  if (!json || typeof json !== 'object') throw new Error('empty answer');
  if (json.error || json.error_code) throw new Error(String(json.error || 'routing failed') + (json.error_code ? ' (' + json.error_code + ')' : ''));
  const trip = json.trip; if (!trip || !Array.isArray(trip.legs) || !trip.legs.length) throw new Error('no route in the answer');
  const coords = [];
  for (const leg of trip.legs) { const pts = decodePolyline(leg.shape, 6); for (let i = coords.length && pts.length ? 1 : 0; i < pts.length; i++) coords.push(pts[i]); }
  const s = trip.summary || {}; const miles = Number(s.length), secs = Number(s.time);
  if (!(miles > 0) || coords.length < 2) throw new Error('route had no length');
  return { miles, minutes: secs > 0 ? secs / 60 : 0, coords };
}
/** OSRM JSON (geojson geometry, metres and seconds) -> { miles, minutes, coords } */
export function parseOsrm(json) {
  if (!json || typeof json !== 'object') throw new Error('empty answer');
  if (json.code && json.code !== 'Ok') throw new Error(String(json.message || json.code));
  const r = json.routes && json.routes[0]; if (!r || !r.geometry || !Array.isArray(r.geometry.coordinates)) throw new Error('no route in the answer');
  const miles = Number(r.distance) / 1609.344; if (!(miles > 0)) throw new Error('route had no length');
  return { miles, minutes: Number(r.duration) > 0 ? Number(r.duration) / 60 : 0, coords: fromLngLat(r.geometry.coordinates) };
}

/** The honest fallback: a curved straight line and miles = straight line x road factor. `estimated: true` is shown to the user. */
export function estimateRoute(from, to) {
  const straight = haversineMiles(from, to); const miles = roadMilesFromStraight(straight);
  return { ok: true, provider: 'estimate', providerLabel: 'Estimate (no road route available)', truck: false, estimated: true, miles, minutes: miles / 52 * 60, coords: greatCirclePath(from, to), tried: [] };
}

const cache = new Map();
export const clearRouteCache = () => cache.clear();

/**
 * fetchRoute(from, to, opts) -> { ok, provider, providerLabel, truck, estimated, miles, minutes, coords:[[lat,lng]], tried:[{id, error}] }
 * opts: { equip, fetchImpl, timeoutMs, routers, signal, useCache, allowNetwork }.  With allowNetwork false (the user switched routing off) it returns the estimate.
 */
export async function fetchRoute(from, to, opts = {}) {
  const { equip = 'V', fetchImpl = (typeof fetch === 'function' ? fetch.bind(globalThis) : null), timeoutMs = 14000, routers = ROUTERS, signal = null, useCache = true, allowNetwork = true } = opts;
  if (!from || !to || !Number.isFinite(from[0]) || !Number.isFinite(to[0])) return { ok: false, error: 'The pickup or the drop has no map position yet.', tried: [] };
  const key = routeCacheKey(from, to, equip);
  if (useCache && cache.has(key)) return cache.get(key);
  if (!allowNetwork || !fetchImpl) return estimateRoute(from, to);
  const tried = [];
  for (const r of routers) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null; let timer = null;
    const onAbort = () => ctl && ctl.abort(); if (signal) { if (signal.aborted) return { ok: false, error: 'cancelled', cancelled: true, tried }; signal.addEventListener('abort', onAbort, { once: true }); }
    try {
      if (ctl) timer = setTimeout(() => ctl.abort(), timeoutMs);
      const url = r.id === 'valhalla' ? valhallaUrl(r.url, from, to, equip) : osrmUrl(r.url, from, to);
      const res = await fetchImpl(url, { method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined, headers: { Accept: 'application/json' } });
      let json = null; try { json = await res.json(); } catch { json = null; }
      if (!res.ok && !(json && (json.error || json.message))) throw new Error('HTTP ' + res.status);
      const out = r.id === 'valhalla' ? parseValhalla(json) : parseOsrm(json);
      const straight = haversineMiles(from, to);
      if (out.miles < straight * 0.97 || out.miles > straight * 3.2 + 40) throw new Error('route length (' + Math.round(out.miles) + ' mi) does not fit the distance between the points');
      const done = { ok: true, provider: r.id, providerLabel: r.label, truck: !!r.truck, estimated: false, miles: out.miles, minutes: out.minutes, coords: out.coords, tried };
      if (useCache) cache.set(key, done);
      return done;
    } catch (e) {
      if (signal && signal.aborted) return { ok: false, error: 'cancelled', cancelled: true, tried };
      tried.push({ id: r.id, error: e && e.name === 'AbortError' ? 'timed out' : String((e && e.message) || e) });
    } finally { if (timer) clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); }
  }
  const est = estimateRoute(from, to); est.tried = tried;
  return est;                                                  // not cached: a later open tries the servers again
}

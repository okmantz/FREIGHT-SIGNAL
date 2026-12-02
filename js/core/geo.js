// Geometry for the lane map (v24): distances along a route, encoded-route decoding, and state-by-state miles from real state borders.
// Pure: no DOM, no network, no storage. Everything here takes plain [lat, lng] pairs.

export const EARTH_MI = 3958.7613;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

/** Great-circle miles between two [lat, lng] points. */
export function haversineMiles(a, b) {
  const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_MI * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Compass bearing in degrees (0 = north, 90 = east) from a to b. */
export function bearingDeg(a, b) {
  const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}
/** Smallest angle between two bearings, 0..180. */
export const bearingGap = (x, y) => { const d = Math.abs(x - y) % 360; return d > 180 ? 360 - d : d; };

/** The point `miles` away from `a` along `bearing` degrees. */
export function destinationPoint(a, bearing, miles) {
  const d = miles / EARTH_MI, br = rad(bearing), lat1 = rad(a[0]), lng1 = rad(a[1]);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
  const lng2 = lng1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return [deg(lat2), ((deg(lng2) + 540) % 360) - 180];
}

/** Cumulative miles at every vertex of a path, and the total. */
export function pathLengths(coords) {
  const cum = new Float64Array(coords.length);
  for (let i = 1; i < coords.length; i++) cum[i] = cum[i - 1] + haversineMiles(coords[i - 1], coords[i]);
  return { cum, total: coords.length ? cum[coords.length - 1] : 0 };
}

/** The [lat, lng] that lies `mile` miles along a path (clamped to its ends). `cum` comes from pathLengths. */
export function pointAtMile(coords, cum, mile) {
  if (!coords.length) return null;
  if (mile <= 0) return coords[0];
  const total = cum[coords.length - 1]; if (mile >= total) return coords[coords.length - 1];
  let lo = 0, hi = coords.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= mile) lo = mid; else hi = mid; }
  const span = cum[hi] - cum[lo] || 1, f = (mile - cum[lo]) / span;
  return [coords[lo][0] + (coords[hi][0] - coords[lo][0]) * f, coords[lo][1] + (coords[hi][1] - coords[lo][1]) * f];
}

/** Leaflet-style bounds [[south, west], [north, east]] around a list of points (null when empty). */
export function boundsOf(points) {
  let s = 90, w = 180, n = -90, e = -180, any = false;
  for (const p of points || []) { if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue; any = true; if (p[0] < s) s = p[0]; if (p[0] > n) n = p[0]; if (p[1] < w) w = p[1]; if (p[1] > e) e = p[1]; }
  return any ? [[s, w], [n, e]] : null;
}

/** A smooth curve between two points (spherical interpolation): the "as the crow flies" line shown when no road route is available. */
export function greatCirclePath(a, b, steps = 48) {
  const lat1 = rad(a[0]), lng1 = rad(a[1]), lat2 = rad(b[0]), lng2 = rad(b[1]);
  const d = 2 * Math.asin(Math.sqrt(Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lng2 - lng1) / 2) ** 2));
  if (!(d > 1e-9)) return [a, b];
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps, A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lng1) + B * Math.cos(lat2) * Math.cos(lng2), y = A * Math.cos(lat1) * Math.sin(lng1) + B * Math.cos(lat2) * Math.sin(lng2), z = A * Math.sin(lat1) + B * Math.sin(lat2);
    out.push([deg(Math.atan2(z, Math.sqrt(x * x + y * y))), deg(Math.atan2(y, x))]);
  }
  return out;
}

/** Decode a Google-style encoded polyline (Valhalla uses precision 6, OSRM and Google use 5) into [[lat, lng], ...]. */
export function decodePolyline(str, precision = 6) {
  const f = 10 ** precision, out = []; let i = 0, lat = 0, lng = 0; const s = String(str || '');
  while (i < s.length) {
    let b, shift = 0, result = 0;
    do { b = s.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i < s.length);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    shift = 0; result = 0;
    do { b = s.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i < s.length);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    out.push([lat / f, lng / f]);
  }
  return out;
}
/** The inverse of decodePolyline (used by tests and to keep a route compact). */
export function encodePolyline(points, precision = 6) {
  const f = 10 ** precision; let pl = 0, pn = 0, out = '';
  const enc = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const p of points) { const la = Math.round(p[0] * f), ln = Math.round(p[1] * f); out += enc(la - pl) + enc(ln - pn); pl = la; pn = ln; }
  return out;
}
/** GeoJSON [[lng, lat], ...] -> [[lat, lng], ...] */
export const fromLngLat = (c) => (c || []).map(p => [p[1], p[0]]);

// ------------------------------------------------------------------------------------------------ state borders
/**
 * State shapes from data/us-states.json (US Census cartographic boundaries, quantised TopoJSON-style arcs).
 * stateAt(lat, lng) -> 'PA' | '' (outside every state, e.g. a bridge over water).
 */
export class StateShapes {
  constructor(data) {
    const [sx, sy] = data.transform.scale, [tx, ty] = data.transform.translate;
    const arcs = data.arcs.map((a) => { let x = 0, y = 0; return a.map(([dx, dy]) => { x += dx; y += dy; return [x * sx + tx, y * sy + ty]; }); });
    const ring = (ids) => {
      const pts = [];
      ids.forEach((id, k) => { const a = id < 0 ? arcs[~id].slice().reverse() : arcs[id]; for (let i = k ? 1 : 0; i < a.length; i++) pts.push(a[i]); });
      return pts;
    };
    this.states = data.states.map((s) => {
      const polys = s.g.map((p) => { const rings = p.map(ring); return { rings, bbox: bboxOf(rings[0]) }; });
      return { code: s.c, polys, bbox: polys.reduce((b, p) => (b ? [Math.min(b[0], p.bbox[0]), Math.min(b[1], p.bbox[1]), Math.max(b[2], p.bbox[2]), Math.max(b[3], p.bbox[3])] : p.bbox), null) };
    });
    this._last = null;
  }
  _in(state, lng, lat) {
    if (lng < state.bbox[0] || lng > state.bbox[2] || lat < state.bbox[1] || lat > state.bbox[3]) return false;
    for (const p of state.polys) {
      if (lng < p.bbox[0] || lng > p.bbox[2] || lat < p.bbox[1] || lat > p.bbox[3]) continue;
      if (!inRing(p.rings[0], lng, lat)) continue;
      let hole = false; for (let i = 1; i < p.rings.length; i++) if (inRing(p.rings[i], lng, lat)) { hole = true; break; }
      if (!hole) return true;
    }
    return false;
  }
  stateAt(lat, lng) {
    if (this._last && this._in(this._last, lng, lat)) return this._last.code;
    for (const s of this.states) if (s !== this._last && this._in(s, lng, lat)) { this._last = s; return s.code; }
    return '';
  }
}
const bboxOf = (ring) => { let a = 180, b = 90, c = -180, d = -90; for (const [x, y] of ring) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; } return [a, b, c, d]; };
function inRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Miles driven in each state along a route. Samples the path every `stepMiles` and credits each step to the state it is in
 * (a step over water or a border-line gap goes to the state just before it). The shares are scaled so they add up to `totalMiles`
 * (pass the route's own mileage; the sampled path length is used when omitted).
 * -> { legs:[{state, miles}] in travel order (consecutive same-state steps merged), totals:[{state, miles}] largest first, total }
 */
export function stateMiles(coords, shapes, { stepMiles = 0.5, totalMiles = 0 } = {}) {
  if (!shapes || !coords || coords.length < 2) return { legs: [], totals: [], total: 0 };
  const { cum, total: path } = pathLengths(coords);
  if (!(path > 0)) return { legs: [], totals: [], total: 0 };
  const n = Math.max(1, Math.ceil(path / stepMiles)), step = path / n;
  let prev = '';
  const legs = [];
  for (let k = 0; k < n; k++) {
    const mid = pointAtMile(coords, cum, (k + 0.5) * step);
    let st = shapes.stateAt(mid[0], mid[1]) || prev;
    if (!st) { let j = k; while (!st && j < n) { const q = pointAtMile(coords, cum, (j + 0.5) * step); st = shapes.stateAt(q[0], q[1]); j++; } }   // the very first steps start in the water: use the first state found
    prev = st || prev;
    const last = legs[legs.length - 1];
    if (last && last.state === st) last.miles += step; else legs.push({ state: st || '?', miles: step });
  }
  const scale = totalMiles > 0 ? totalMiles / path : 1;
  for (const l of legs) l.miles = Math.round(l.miles * scale * 10) / 10;
  const byState = new Map(); for (const l of legs) byState.set(l.state, (byState.get(l.state) || 0) + l.miles);
  const totals = [...byState.entries()].map(([state, miles]) => ({ state, miles: Math.round(miles * 10) / 10 })).sort((a, b) => b.miles - a.miles);
  return { legs, totals, total: Math.round((totalMiles > 0 ? totalMiles : path) * 10) / 10 };
}

/**
 * Hours-of-service style transit estimate for ONE driver: 11 hours of driving per day, then a 10 hour reset (a team doubles the driving per day).
 * driveHours = time on the road (from the route, or miles / 55 mph).  -> { driveHours, days, restStops, elapsedHours, mph }
 */
export function transitEstimate({ miles = 0, driveMinutes = 0, team = false } = {}) {
  const driveHours = driveMinutes > 0 ? driveMinutes / 60 : miles > 0 ? miles / 55 : 0;
  if (!(driveHours > 0)) return { driveHours: 0, days: 0, restStops: 0, elapsedHours: 0, mph: 0 };
  const perDay = team ? 20 : 11;
  const restStops = Math.max(0, Math.ceil(driveHours / perDay) - 1);
  const elapsedHours = driveHours + restStops * (team ? 4 : 10) + driveHours * 0.04;   // plus a little for fuel and traffic
  return { driveHours: Math.round(driveHours * 10) / 10, days: Math.max(restStops + 1, Math.ceil(elapsedHours / 24 - 0.15)), restStops, elapsedHours: Math.round(elapsedHours * 10) / 10, mph: miles > 0 ? Math.round(miles / driveHours) : 0 };
}

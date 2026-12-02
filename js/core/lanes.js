// Lane classes (local / regional / long) and the posting strategy that goes with each.
// The class is decided from the straight-line distance between the origin and destination ZIP centres (x a road factor
// to approximate road miles). Everything a strategy controls is editable in System -> Posting strategy by lane length.

import { normalizeZip } from './util.js';

export const ROAD_FACTOR = 1.15;
/**
 * v24: how much longer the road is than the straight line. A long haul rides the interstate and runs close to the straight line (about 1.15 x);
 * a short one winds through town (a 30 mile hop is nearer 1.3 x), which the flat 1.15 under-counted. Smooth between the two, never below 1.15.
 */
export const roadFactorFor = (straightMiles) => (Number(straightMiles) > 0 ? ROAD_FACTOR + 0.18 * Math.exp(-Number(straightMiles) / 150) : ROAD_FACTOR);
/** Road miles estimated from a straight-line distance (see roadFactorFor). */
export const roadMilesFromStraight = (straightMiles) => (Number(straightMiles) > 0 ? Number(straightMiles) * roadFactorFor(straightMiles) : 0);
export const LANE_CLASSES = ['local', 'regional', 'long'];
export const LANE_LABEL = { local: 'Local', regional: 'Regional', long: 'Long-distance' };

/**
 * What each class does differently.
 *  altMin / altIdeal / altMax  - how far (miles) alternate pickup / delivery cities may be; altIdeal is the sweet spot the matrix prefers.
 *  minPop                      - smallest city (population) the matrix will use for an alternate in the first rings.
 *  outreachMultiplier          - x the load's outreach target (Low 5 / Medium 10 / High 15): local freight needs a wide net of nearby trucks,
 *                                long-haul needs fewer, better-matched carriers.
 *  staleHours                  - hours live with zero inquiries before a load counts as "aging" (something is not working: fix the post, second wave, reprice).
 *                                Loads on DAT normally draw a first inquiry within minutes, so this is 1 hour for every lane class.
 *  repricePct / repriceMin / repriceMax - the one-click reprice step: % of the target rate, clamped to [min, max] dollars, rounded to $25.
 *  closingHours                - how close to pickup (hours) counts as "closing".
 */
export const DEFAULT_STRATEGIES = {
  local:    { altMin: 3,  altIdeal: 8,  altMax: 30, minPop: 20000, outreachMultiplier: 1.5,  staleHours: 1,   repricePct: 6, repriceMin: 50,  repriceMax: 150, closingHours: 12 },
  regional: { altMin: 4,  altIdeal: 14, altMax: 55, minPop: 25000, outreachMultiplier: 1,    staleHours: 1,   repricePct: 4, repriceMin: 75,  repriceMax: 200, closingHours: 24 },
  long:     { altMin: 5,  altIdeal: 20, altMax: 80, minPop: 30000, outreachMultiplier: 0.75, staleHours: 1,   repricePct: 3, repriceMin: 100, repriceMax: 300, closingHours: 36 },
};

export function strategyFor(settings, cls) {
  const base = DEFAULT_STRATEGIES[cls] || DEFAULT_STRATEGIES.regional;
  const over = (settings && settings.strategies && settings.strategies[cls]) || {};
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) { const n = Number(v); if (Number.isFinite(n) && n >= 0) out[k] = n; }
  return out;
}

export function classForMiles(miles, settings = {}) {
  const local = Number(settings.laneLocalMax) > 0 ? Number(settings.laneLocalMax) : 150;
  const regional = Number(settings.laneRegionalMax) > local ? Number(settings.laneRegionalMax) : Math.max(600, local + 1);
  if (!Number.isFinite(miles)) return 'regional';
  return miles < local ? 'local' : miles <= regional ? 'regional' : 'long';
}

/** Road-mile estimate for a posting's lane using the ZIP Map. null when either end cannot be located. */
export function laneMiles(p, zipMap) {
  if (!zipMap || !zipMap.size) return null;
  const oz = normalizeZip(p.originZip) || zipMap.bestZipForCityState(p.originCity, p.originState);
  const dz = normalizeZip(p.destZip) || zipMap.bestZipForCityState(p.destCity, p.destState);
  if (!oz || !dz) return null;
  const d = zipMap.distanceBetweenZips(oz, dz);
  return d === null ? null : roadMilesFromStraight(d);
}

/** The lane as one comparable text, used to tell whether a saved route still belongs to this lane. */
export const laneTextKey = (p) => ['originCity', 'originState', 'destCity', 'destState'].map(k => String((p && p[k]) ?? '').trim().toLowerCase()).join('|');

/** The "Miles:" figure printed in TQL load details (the real road miles), or 0 when there is none. */
export function statedMiles(details) {
  const m = /^[ \t]*Miles[ \t]*:[ \t]*(\d[\d,]*(?:\.\d+)?)/im.exec(String(details ?? ''));
  const n = m ? Number(m[1].replace(/,/g, '')) : 0;
  return n > 0 && n < 6000 ? Math.round(n) : 0;
}

/**
 * Trip miles for display and for pricing, best source first:
 *   1. the real road miles from the lane map (saved on the load when a road route was found, and only while the lane is unchanged),
 *   2. the "Miles:" figure in the pasted load details,
 *   3. the ZIP Map estimate.
 * A stated figure that is far off the ZIP Map estimate (the cities were edited after pasting) is ignored. null when none is available.
 */
export function tripMiles(load, zipMap) {
  const saved = Number(load && load.routeMiles);
  if (saved > 0 && saved < 6000 && load.routeKey && load.routeKey === laneTextKey(load)) return Math.round(saved);
  const est = laneMiles(load || {}, zipMap);
  const said = statedMiles(load && load.details);
  if (said && !(est > 0 && (said / est > 1.8 || said / est < 0.55))) return said;
  return est > 0 ? Math.round(est) : (said || null);
}

/** { cls, miles, label, strategy } for a posting (class 'regional' when the lane cannot be measured). */
export function classifyLane(p, zipMap, settings = {}) {
  const miles = laneMiles(p, zipMap);
  const cls = classForMiles(miles, settings);
  return { cls, miles, label: LANE_LABEL[cls], strategy: strategyFor(settings, cls) };
}

/** Matrix search rings for a strategy: tight first, widening only when too few markets are found. */
export function ringsFor(strategy) {
  const { altMin: lo, altMax: hi } = strategy;
  return [
    { min: lo, max: hi, minPop: strategy.minPop },
    { min: lo, max: Math.round(hi * 1.75), minPop: strategy.minPop },
    { min: lo, max: Math.round(hi * 3), minPop: Math.round(strategy.minPop / 2) },
    { min: 0, max: Math.round(hi * 6), minPop: 5000 },
    { min: 0, max: 99999, minPop: 0 },
  ];
}

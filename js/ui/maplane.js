// LANE MAP (v24): the pop-up under Find trucks > Plan the move > "Open map". A real, zoomable map of this load's lane: the pickup and the drop,
// the road route between them (truck routing when the server answers), road miles, drive time, miles in each state, the nine DAT posting markets,
// open trucks around the pickup, mileage rings and mile markers. Pan, zoom with the wheel, the +/- buttons, a double click, a pinch or the keyboard.
//
// Network: the map tiles and the route come from public servers (see core/maplayers.js and core/routing.js). Only the two ZIP-centre coordinates
// of the lane are sent, never load, customer, carrier or rate data, and nothing is requested until this window is opened.
import { h, modal, toast, copyText, openExternal } from './dom.js';
import { icon } from './icons.js';
import { state, actions, planContext } from '../store/state.js';
import { TILE_LAYERS, layerById, defaultLayerFor, nextLayer } from '../core/maplayers.js';
import { fetchRoute, estimateRoute } from '../core/routing.js';
import { boundsOf, pathLengths, pointAtMile, StateShapes, stateMiles, transitEstimate, haversineMiles } from '../core/geo.js';
import { laneMiles, statedMiles, laneTextKey } from '../core/lanes.js';
import { suggestRate } from '../core/raterec.js';
import { activeTrucks, matchTrucksToLoad, carrierHistoryFromLog } from '../core/truckbook.js';
import { equipLabel } from '../core/equipment.js';
import { mapsRouteUrl } from '../core/resources.js';
import { money, placeText } from '../core/netcommon.js';
import { pickupAt } from '../core/difficulty.js';
import { normalizeZip, normalizeText, safeNumeric } from '../core/util.js';

const ui = () => state.settings.ui || {};
const fmtMi = (n) => Math.round(n).toLocaleString('en-US');
const fmtHrs = (h) => { const m = Math.round(h * 60); return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min'; };
const dayText = (t) => new Date(t).toLocaleString([], { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Where a place is on the map: the exact ZIP centre when we have the ZIP, else the city's market centre. null when the ZIP Map does not know it. */
export function spotOf(city, st, zip, zipMap = state.zip) {
  if (!zipMap || !zipMap.size) return null;
  const z = normalizeZip(zip) || (city && st ? zipMap.bestZipForCityState(city, st) : '');
  const r = z ? zipMap.byZipGeo.get(z) : null;
  if (r && Number.isFinite(r.lat) && Number.isFinite(r.lng)) return { lat: r.lat, lng: r.lng, zip: r.zip, city: city || r.city, state: String(st || r.state || '').toUpperCase() };
  const m = city && st ? zipMap.market(city, st) : null;
  return m ? { lat: m.lat, lng: m.lng, zip: m.zip, city: m.city, state: m.state } : null;
}

let shapesP = null;
/** The state borders (data/us-states.json, or the copy embedded in the single-file build), loaded once. */
function stateShapes() {
  if (shapesP) return shapesP;
  shapesP = (async () => {
    try {
      let data;
      if (typeof globalThis.__FS_STATES === 'string') data = JSON.parse(globalThis.__FS_STATES);
      else { const r = await fetch('data/us-states.json'); if (!r.ok) throw new Error('HTTP ' + r.status); data = await r.json(); }
      return new StateShapes(data);
    } catch (e) { console.warn('State borders unavailable:', e); shapesP = null; return null; }
  })();
  return shapesP;
}

/** The letters of the nine posting markets: origin A/B/C and destination A/B/C, from the matrix grid (Nearby n = origin floor(n/3), destination n mod 3). */
export function postingMarkets(members) {
  const o = [], d = [];
  for (const m of members || []) {
    let i = 0, j = 0;
    if (m.variant !== 'Original') { const k = /^nearby (\d+)$/i.exec(String(m.variant || '')); if (!k) continue; const n = Number(k[1]); i = Math.floor(n / 3); j = n % 3; }
    if (!o[i]) o[i] = { city: m.originCity, state: m.originState, zip: m.originZip };
    if (!d[j]) d[j] = { city: m.destCity, state: m.destState, zip: m.destZip };
  }
  const L = 'ABC';
  return { origins: o.map((x, i) => x && { ...x, letter: L[i] }).filter(Boolean), dests: d.map((x, i) => x && { ...x, letter: L[i] }).filter(Boolean) };
}

const mileStep = (total) => (total <= 150 ? 25 : total <= 450 ? 50 : total <= 1000 ? 100 : 200);

export async function openLaneMap(head, members = [head]) {
  if (!state.zip || !state.zip.size) return toast('The ZIP Map is not loaded, so the map cannot place this lane. Open System and import uszips.csv.', 'warn', 7000);
  const from = spotOf(head.originCity, head.originState, head.originZip), to = spotOf(head.destCity, head.destState, head.destZip);
  if (!from || !to) return toast('The map could not find the ' + (!from ? 'pickup' : 'delivery') + ' (' + placeText(!from ? head.originCity : head.destCity, !from ? head.originState : head.destState) + ') in the ZIP Map. Check the city, state and ZIP on the load.', 'warn', 8000);
  const L = await import('../vendor/leaflet/leaflet.esm.min.js');
  const A = [from.lat, from.lng], B = [to.lat, to.lng];
  const theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  let layerId = defaultLayerFor(theme, ui().mapLayer);
  const tried = new Set();
  const flags = { postings: ui().mapPostings !== false, trucks: ui().mapTrucks !== false, rings: !!ui().mapRings, miles: ui().mapMiles !== false };
  const saveUi = (patch) => { try { actions.savePrefs({ ui: { ...ui(), ...patch } }); } catch { /* the preference is a convenience */ } };
  let route = null, shapes = null, loading = true, destroyed = false;
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;

  // ---- layout
  const mapEl = h('div', { class: 'fm-map', tabindex: '0', role: 'application', 'aria-label': 'Map of the lane from ' + placeText(head.originCity, head.originState) + ' to ' + placeText(head.destCity, head.destState) + '. Drag to move, scroll or use plus and minus to zoom.' });
  const badge = h('div', { class: 'fm-badge', role: 'status', hidden: true });
  mapEl.appendChild(badge);
  const side = h('aside', { class: 'fm-side', 'aria-label': 'Lane details' });
  const layerBtns = TILE_LAYERS.map(l => { const b = h('button', { type: 'button', 'data-layer': l.id, 'aria-pressed': String(l.id === layerId) }, l.label); b.addEventListener('click', () => { setBase(l.id); saveUi({ mapLayer: l.id }); }); return b; });
  const toggle = (key, label, title) => {
    const cb = h('input', { type: 'checkbox', checked: !!flags[key], 'data-toggle': key });
    const wrap = h('label', { class: 'fm-tog' + (flags[key] ? ' on' : ''), title }, cb, label);
    cb.addEventListener('change', () => { flags[key] = cb.checked; wrap.classList.toggle('on', cb.checked); applyOverlays(); saveUi({ ['map' + key[0].toUpperCase() + key.slice(1)]: cb.checked }); });
    return wrap;
  };
  const goIn = h('input', { type: 'search', placeholder: 'Go to city or ZIP', 'aria-label': 'Go to a city or ZIP code', list: 'fm-places', autocomplete: 'off', 'data-test': 'map-goto' });
  const dl = h('datalist', { id: 'fm-places' });
  const fitBtn = h('button', { class: 'btn small', type: 'button', 'data-act': 'map-fit', title: 'Zoom to show the whole route' }, icon('target', 14), 'Fit route');
  const fullBtn = h('button', { class: 'btn small', type: 'button', 'data-act': 'map-full', title: 'Fill the whole screen' }, icon('expand', 14), 'Full screen');
  const bar = h('div', { class: 'fm-bar' },
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Map style' }, layerBtns),
    toggle('postings', 'Posting markets', 'The nearby pickup and delivery cities of the nine DAT postings (A, B, C)'),
    toggle('trucks', 'Open trucks', 'Trucks in your Truck Book and your team’s that could take this load'),
    toggle('rings', 'Mileage rings', 'Circles 25, 50, 100 and 150 miles around the pickup'),
    toggle('miles', 'Mile markers', 'Distance along the route'),
    fitBtn, fullBtn,
    h('div', { class: 'fm-go' }, goIn, dl));
  const wrap = h('div', { class: 'fm-wrap', 'data-test': 'lane-map' }, bar, h('div', { class: 'fm-main' }, mapEl, side));
  const m = modal({ title: 'Lane map: ' + placeText(head.originCity, head.originState) + ' → ' + placeText(head.destCity, head.destState), body: wrap, wide: true, actions: [{ label: 'Close' }], onClose: () => { destroyed = true; if (ctl) ctl.abort(); try { ro.disconnect(); } catch { /* none */ } try { map.remove(); } catch { /* already gone */ } } });
  const box = m.body.parentElement; box.classList.add('mapwin');
  const overlay = box.parentElement;

  // ---- the map
  const map = L.map(mapEl, { zoomControl: true, attributionControl: true, preferCanvas: true, zoomSnap: 0.5, zoomDelta: 1, wheelPxPerZoomLevel: 90, wheelDebounceTime: 40, minZoom: 3, maxZoom: 19, inertia: true, worldCopyJump: false });
  L.control.scale({ imperial: true, metric: false, position: 'bottomleft' }).addTo(map);
  const ro = new ResizeObserver(() => { if (!destroyed) map.invalidateSize({ animate: false }); }); ro.observe(mapEl);
  map.fitBounds(boundsOf([A, B]), { padding: [60, 60], animate: false });
  setTimeout(() => { if (!destroyed) { map.invalidateSize({ animate: false }); map.fitBounds(boundsOf([A, B]), { padding: [60, 60], animate: false }); mapEl.focus({ preventScroll: true }); } }, 60);

  let base = null, labels = null, ok = 0, bad = 0;
  function setBase(id) {
    const def = layerById(id); if (!def) return;
    layerId = id; tried.add(id); ok = 0; bad = 0;
    if (base) map.removeLayer(base); if (labels) { map.removeLayer(labels); labels = null; }
    const opts = (d) => ({ attribution: d.attribution, maxZoom: d.maxZoom, maxNativeZoom: d.maxNativeZoom || d.maxZoom, subdomains: d.subdomains || 'abc', detectRetina: !!d.retina, referrerPolicy: d.referrerPolicy || false, keepBuffer: 4, updateWhenIdle: false });
    const mine = L.tileLayer(def.url, opts(def)); base = mine;
    mine.on('tileload', () => { if (base === mine) { ok++; badge.hidden = true; } });
    mine.on('tileerror', () => { if (base !== mine) return; bad++; if (!ok && bad === 4) fallback(def); });
    mine.addTo(map); mine.bringToBack();
    if (def.labels) { labels = L.tileLayer(def.labels, { maxZoom: def.maxZoom, referrerPolicy: false, pane: 'overlayPane', opacity: 0.95 }); labels.addTo(map); }
    layerBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.layer === id)));
  }
  function fallback(def) {
    const nx = nextLayer([...tried]);
    if (!nx) { badge.textContent = 'Map tiles could not be loaded (offline or blocked). The route and the markers are still shown.'; badge.hidden = false; return; }
    toast(def.label + ' tiles did not load (the server refused, or you are offline). Trying ' + layerById(nx).label + '.', 'warn', 6000);
    setBase(nx);
  }
  setBase(layerId);

  // ---- layers: route, pins, postings, trucks, rings, mile markers
  const pin = (cls, letter) => L.divIcon({ className: 'fm-pin ' + cls, html: h('i', null, h('span', null, letter)), iconSize: [30, 30], iconAnchor: [4, 30], popupAnchor: [10, -26], tooltipAnchor: [14, -14] });
  const chip = (cls, letter) => L.divIcon({ className: 'fm-chipwrap', html: h('div', { class: 'fm-chip ' + cls }, letter), iconSize: [22, 22], iconAnchor: [11, 11], tooltipAnchor: [12, 0] });
  const tip = (dir = 'top') => ({ permanent: false, direction: dir, className: 'fm-tip', offset: [0, dir === 'top' ? -4 : 0] });
  const popup = (...kids) => h('div', null, ...kids);
  const pickupPin = L.marker(A, { icon: pin('p', 'P'), title: 'Pickup', keyboard: true, zIndexOffset: 900 }).addTo(map);
  const dropPin = L.marker(B, { icon: pin('d', 'D'), title: 'Drop', keyboard: true, zIndexOffset: 900 }).addTo(map);
  const stopPopup = (kind, c, extra) => popup(h('b', null, kind + ': ' + placeText(c.city, c.state)), h('br'), h('small', null, 'ZIP ' + (c.zip || '') + (extra ? ' · ' + extra : '')));
  pickupPin.bindTooltip('Pickup: ' + placeText(from.city, from.state), { ...tip(), permanent: true, direction: 'right', offset: [10, -16] });
  dropPin.bindTooltip('Drop: ' + placeText(to.city, to.state), { ...tip(), permanent: true, direction: 'right', offset: [10, -16] });
  pickupPin.bindPopup(stopPopup('Pickup', from, head.pickupEarliest ? 'ready ' + head.pickupEarliest : ''), { className: 'fm-pop' });
  dropPin.bindPopup(stopPopup('Drop', to), { className: 'fm-pop' });

  const gRoute = L.layerGroup().addTo(map), gPost = L.layerGroup(), gTrucks = L.layerGroup(), gRings = L.layerGroup(), gMiles = L.layerGroup();
  function drawRoute() {
    gRoute.clearLayers(); gMiles.clearLayers();
    if (!route) return;
    const dashed = !!route.estimated;
    L.polyline(route.coords, { color: '#0b1b2e', weight: dashed ? 0 : 9, opacity: dashed ? 0 : 0.55, lineJoin: 'round', lineCap: 'round', smoothFactor: 1.2, interactive: false }).addTo(gRoute);
    L.polyline(route.coords, { color: dashed ? '#e0a526' : '#2f9bff', weight: dashed ? 4 : 5.5, opacity: 0.96, dashArray: dashed ? '9 9' : null, lineJoin: 'round', lineCap: 'round', smoothFactor: 1.2, interactive: false }).addTo(gRoute);
    const { cum, total } = pathLengths(route.coords); const step = mileStep(total);
    for (let mi = step; mi < total - step / 3; mi += step) {
      const p = pointAtMile(route.coords, cum, mi);
      L.marker(p, { icon: L.divIcon({ className: 'fm-milewrap', html: h('div', { class: 'fm-mile' }, fmtMi(mi * (route.miles / total)) + ' mi'), iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(gMiles);
    }
  }
  function drawPostings() {
    gPost.clearLayers();
    const pm = postingMarkets(members);
    const put = (list, center, side) => list.forEach((c, idx) => {
      if (idx === 0) return;                                                    // A is the original: it already has the P / D pin
      const s = spotOf(c.city, c.state, c.zip); if (!s) return;
      const mi = haversineMiles([center.lat, center.lng], [s.lat, s.lng]);
      const mk = L.marker([s.lat, s.lng], { icon: chip(side === 'o' ? 'o' : 'x', c.letter), keyboard: true, title: (side === 'o' ? 'Pickup ' : 'Drop ') + c.letter + ': ' + placeText(c.city, c.state) });
      mk.bindTooltip((side === 'o' ? 'Pickup ' : 'Drop ') + c.letter + ': ' + placeText(c.city, c.state), tip('top'));
      mk.bindPopup(popup(h('b', null, (side === 'o' ? 'Pickup market ' : 'Drop market ') + c.letter + ': ' + placeText(c.city, c.state)), h('br'), h('small', null, Math.round(mi) + ' mi from the original ' + (side === 'o' ? 'pickup' : 'drop') + '. Used on the DAT postings with ' + (side === 'o' ? 'pickup ' : 'drop ') + c.letter + '.')), { className: 'fm-pop' });
      mk.addTo(gPost);
      L.polyline([[center.lat, center.lng], [s.lat, s.lng]], { color: side === 'o' ? '#2f7de1' : '#8a57d6', weight: 1.5, opacity: 0.7, dashArray: '3 5', interactive: false }).addTo(gPost);
    });
    put(pm.origins, from, 'o'); put(pm.dests, to, 'd');
  }
  function drawTrucks() {
    gTrucks.clearLayers();
    let team = []; try { team = state.hooks.teamTrucks ? state.hooks.teamTrucks() : []; } catch { team = []; }
    const now = Date.now(); const mine = activeTrucks(state.trucks, now);
    const all = [...mine, ...activeTrucks(team, now).filter(t => !mine.some(x => x.key && x.key === t.key))];
    const found = matchTrucksToLoad(head, all, { zipMap: state.zip, now, radius: 250, carrierHistory: carrierHistoryFromLog(state.coverLog) }).slice(0, 60);
    found.forEach((r, idx) => {
      const t = r.truck; const s = spotOf(t.oCity, t.oState, t.oZip); if (!s) return;
      const mk = L.marker([s.lat + ((idx % 5) - 2) * 0.0014, s.lng + (Math.floor(idx / 5) % 5 - 2) * 0.0014], { icon: chip('sq t-' + r.tier, 'T'), keyboard: true, title: (t.carrierName || 'Truck') + ' in ' + placeText(t.oCity, t.oState) });
      mk.bindTooltip((t.carrierName || 'Truck') + ' · ' + (r.deadhead === null ? placeText(t.oCity, t.oState) : r.deadhead + ' mi'), tip('top'));
      mk.bindPopup(popup(h('b', null, t.carrierName || 'Truck'), h('br'), h('small', null, [equipLabel(t.equip), placeText(t.oCity, t.oState) + (t.destOpen ? ' → anywhere' : ' → ' + placeText(t.dCity, t.dState)), r.deadhead === null ? '' : r.deadhead + ' mi to the pickup', r.tier.toUpperCase() + ' match'].filter(Boolean).join(' · ')), h('br'), h('small', null, [t.phone, t.email].filter(Boolean).join(' · '))), { className: 'fm-pop' });
      mk.addTo(gTrucks);
    });
    gTrucks._count = found.length;
  }
  function drawRings() {
    gRings.clearLayers();
    for (const r of [25, 50, 100, 150]) {
      L.circle(A, { radius: r * 1609.344, color: '#e0a526', weight: 1.3, opacity: 0.8, fill: false, dashArray: '6 6', interactive: false }).addTo(gRings);
      const p = [A[0] + (r / 69.05), A[1]]; L.marker(p, { icon: L.divIcon({ className: 'fm-milewrap', html: h('div', { class: 'fm-mile' }, r + ' mi'), iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(gRings);
    }
  }
  function applyOverlays() {
    const set = (layer, on) => { if (on && !map.hasLayer(layer)) layer.addTo(map); if (!on && map.hasLayer(layer)) map.removeLayer(layer); };
    set(gPost, flags.postings); set(gTrucks, flags.trucks); set(gRings, flags.rings); set(gMiles, flags.miles);
  }
  drawPostings(); drawTrucks(); drawRings(); applyOverlays();

  // ---- go to a city or ZIP (offline: the ZIP Map)
  let goMarker = null;
  const places = (q) => {
    const zm = state.zip, t = normalizeText(q).replace(/\s+/g, ' '); const out = [];
    if (!zm || t.length < 2) return out;
    if (/^\d{5}$/.test(t)) { const r = zm.byZipGeo.get(t); if (r) out.push({ label: r.city + ', ' + r.state + ' ' + r.zip, lat: r.lat, lng: r.lng }); return out; }
    const m = /^(.*?)[,\s]+([a-z]{2})$/.exec(t); const cityPart = m ? m[1].trim() : t, stPart = m ? m[2].toUpperCase() : '';
    for (const c of zm.markets().values()) {
      if (!normalizeText(c.city).startsWith(cityPart)) continue; if (stPart && c.state !== stPart) continue;
      out.push({ label: c.city + ', ' + c.state, lat: c.lat, lng: c.lng, pop: c.pop }); if (out.length > 200) break;
    }
    return out.sort((a, b) => (b.pop || 0) - (a.pop || 0)).slice(0, 8);
  };
  goIn.addEventListener('input', () => { dl.replaceChildren(...places(goIn.value).map(p => h('option', { value: p.label }))); });
  const go = () => {
    const q = goIn.value.trim(); if (!q) return;
    const hit = places(q).find(p => p.label.toLowerCase() === q.toLowerCase()) || places(q)[0];
    if (!hit) return toast('No city or ZIP matching "' + q + '" in the ZIP Map.', 'warn');
    if (goMarker) map.removeLayer(goMarker);
    goMarker = L.marker([hit.lat, hit.lng], { icon: chip('x', '•'), title: hit.label }).addTo(map).bindTooltip(hit.label, { ...tip('top'), permanent: true });
    map.flyTo([hit.lat, hit.lng], Math.max(map.getZoom(), 9), { duration: 0.8 });
  };
  goIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go(); } });
  goIn.addEventListener('change', go);

  fitBtn.addEventListener('click', () => map.fitBounds(boundsOf(route ? route.coords : [A, B]), { padding: [60, 60], animate: true }));
  fullBtn.addEventListener('click', () => { const on = overlay.classList.toggle('mapfull'); fullBtn.replaceChildren(icon(on ? 'collapse' : 'expand', 14), on ? 'Exit full screen' : 'Full screen'); setTimeout(() => { map.invalidateSize({ animate: false }); }, 60); });

  // ---- the side panel
  const stopRow = (cls, letter, label, c, extra, at) => h('div', { class: 'fm-stop' }, h('span', { class: 'fm-dot ' + cls }, letter),
    h('div', null, h('b', null, label + ': ' + placeText(c.city, c.state)), h('small', null, 'ZIP ' + (c.zip || '–') + (extra ? ' · ' + extra : ''))));
  const flyTo = (el, p) => { el.style.cursor = 'pointer'; el.addEventListener('click', () => map.flyTo(p, 11, { duration: 0.7 })); el.title = 'Zoom to this stop'; return el; };
  function renderSide() {
    const target = safeNumeric(String(head.targetRate || '').replace(/[^0-9.]/g, ''));
    const road = route && !route.estimated;
    const miles = route ? route.miles : laneMiles(head, state.zip) || 0;
    const straight = haversineMiles(A, B), stated = statedMiles(head.details);
    const tt = route ? transitEstimate({ miles: route.miles, driveMinutes: route.minutes }) : transitEstimate({ miles });
    const pu = pickupAt(head);
    let sg = null; try { sg = suggestRate(head, planContext(head)); } catch { sg = null; }
    const kids = [];
    kids.push(h('h4', null, 'Lane'));
    kids.push(flyTo(stopRow('p', 'P', 'Pickup', from, head.pickupEarliest ? 'ready ' + head.pickupEarliest + (head.pickupLatest && head.pickupLatest !== head.pickupEarliest ? ' to ' + head.pickupLatest : '') : ''), A));
    kids.push(flyTo(stopRow('d', 'D', 'Drop', to, equipLabel(head.equip) + (head.weight ? ' · ' + Number(String(head.weight).replace(/\D/g, '') || 0).toLocaleString('en-US') + ' lb' : '')), B));
    kids.push(h('h4', null, 'Distance'));
    kids.push(h('div', { class: 'fm-big', 'data-test': 'map-miles' }, loading ? h('span', null, h('i', { class: 'fm-spin' }), 'Finding the road route…') : [h('strong', null, fmtMi(miles) + ' mi'), h('span', { class: 'fm-src ' + (road ? 'road' : 'est') }, road ? (route.truck ? 'Truck road route' : 'Road route') : 'Estimate')]));
    if (!loading && route) {
      const rows = [['Straight line', fmtMi(straight) + ' mi']];
      if (stated) rows.push(['Miles in the load text', fmtMi(stated) + ' mi' + (road && Math.abs(stated - miles) / miles > 0.08 ? ' (' + (stated > miles ? '+' : '') + Math.round((stated - miles) / miles * 100) + '%)' : '')]);
      if (road) rows.push(['Drive time', fmtHrs(tt.driveHours) + (route.truck ? '' : ' (car speeds)')]);
      else rows.push(['Drive time (about)', fmtHrs(tt.driveHours)]);
      rows.push(['One driver', tt.days + (tt.days === 1 ? ' day' : ' days') + (tt.restStops ? ', ' + tt.restStops + ' rest stop' + (tt.restStops === 1 ? '' : 's') : '')]);
      if (Number.isFinite(pu)) rows.push(['Earliest delivery', dayText(pu + tt.elapsedHours * 3600000)]);
      kids.push(h('dl', { class: 'fm-kv' }, rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])));
      if (road && stated && Math.abs(stated - miles) / miles > 0.08) kids.push(h('p', { class: 'fm-note warn' }, 'The miles in the load text differ from the road route by ' + Math.abs(Math.round((stated - miles) / miles * 100)) + '%. Rates are priced on the road route.'));
      if (!road) kids.push(h('div', { class: 'fm-note warn', 'data-test': 'map-estimate' }, 'Showing an estimate: ' + (route.tried && route.tried.length ? 'the routing servers did not answer (' + route.tried.map(t => t.error).join('; ') + ').' : 'online routing is switched off.'), h('br'), h('button', { class: 'btn small', type: 'button', 'data-act': 'map-retry', onclick: () => loadRoute(true) }, 'Try the road route again')));
    }
    if (target > 0 && miles > 0) {
      kids.push(h('h4', null, 'Rate per mile'));
      kids.push(h('dl', { class: 'fm-kv' }, [['Your target', money(target) + ' = $' + (target / miles).toFixed(2) + '/mi'], ...(sg && sg.rate > 0 ? [['Suggested (' + sg.confidence + ' confidence)', money(sg.rate) + ' = $' + (sg.rate / miles).toFixed(2) + '/mi']] : [])].flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])));
    }
    if (road && shapes) {
      const sm = stateMiles(route.coords, shapes, { totalMiles: route.miles });
      if (sm.totals.length) {
        const maxM = sm.totals[0].miles;
        kids.push(h('h4', null, 'Miles by state'));
        kids.push(h('ul', { class: 'fm-states', 'data-test': 'map-states' }, sm.totals.map(t => h('li', null, h('b', null, t.state), h('progress', { max: String(maxM), value: String(t.miles), 'aria-label': t.state + ' ' + t.miles + ' miles' }), h('em', null, fmtMi(t.miles) + ' mi')))));
        kids.push(h('p', { class: 'fm-legs' }, 'In order: ', sm.legs.filter(l => l.miles >= 1).map((l, i) => [i ? ' → ' : '', h('b', null, l.state), ' ' + fmtMi(l.miles)])));
      }
    }
    kids.push(h('div', { class: 'fm-actions' },
      h('button', { class: 'btn small', type: 'button', 'data-act': 'map-copy', onclick: () => copyText(fmtMi(miles), 'Copied ' + fmtMi(miles) + ' miles.') }, 'Copy miles'),
      h('button', { class: 'btn small', type: 'button', 'data-act': 'map-google', onclick: () => { const u = mapsRouteUrl(head); if (u) openExternal(u); } }, 'Open in Google Maps')));
    if (road) kids.push(h('p', { class: 'muted small', 'data-test': 'map-saved' }, 'These road miles are saved on the load and used for the rate suggestion.'));
    if (gTrucks._count) kids.push(h('p', { class: 'muted small' }, gTrucks._count + ' open truck' + (gTrucks._count === 1 ? '' : 's') + ' shown (T markers).'));
    side.replaceChildren(...kids);
  }

  async function loadRoute(force = false) {
    loading = true; route = null; renderSide();
    const allow = ui().mapRouting !== false;
    const r = await fetchRoute(A, B, { equip: head.equip, signal: ctl ? ctl.signal : null, useCache: !force, allowNetwork: allow });
    if (destroyed || (r && r.cancelled)) return;
    loading = false; route = r && r.ok ? r : estimateRoute(A, B);
    if (r && !r.ok) route.tried = r.tried || [];
    drawRoute(); applyOverlays();
    map.fitBounds(boundsOf(route.coords), { padding: [70, 70], animate: true });
    if (!route.estimated) {
      shapes = await stateShapes();
      const saved = safeNumeric(head.routeMiles);
      if (!(saved > 0 && Math.abs(saved - route.miles) < 0.6 && head.routeKey === laneTextKey(head))) { try { await actions.saveRouteMiles(head.id, { miles: route.miles, minutes: route.minutes, via: route.provider }); } catch (e) { console.warn('Could not save route miles:', e); } }
    }
    if (!destroyed) renderSide();
  }
  renderSide();
  loadRoute();
  // test hooks + callers that want to drive the map
  m.map = map; m.L = L; m.refresh = () => loadRoute(true); mapEl.fsMap = map;
  return m;
}

// Test doubles for the lane map: tile servers and routing servers are answered locally, so the tests need no network.
import zlib from 'node:zlib';
import { encodePolyline, haversineMiles, greatCirclePath } from '../../js/core/geo.js';

const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
/** A 256 x 256 plain PNG tile (one colour). */
export function tilePng(rgb = [214, 222, 232]) {
  const raw = Buffer.alloc(256 * (1 + 256 * 3)); for (let y = 0; y < 256; y++) { const o = y * (1 + 768); raw[o] = 0; for (let x = 0; x < 256; x++) { raw[o + 1 + x * 3] = rgb[0]; raw[o + 2 + x * 3] = rgb[1]; raw[o + 3 + x * 3] = rgb[2]; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(256, 0); ihdr.writeUInt32BE(256, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A road-like wiggly path between two points (so the route is not a straight line) and its length in miles. */
export function fakeRoad(from, to, { wiggle = 0.06, steps = 240 } = {}) {
  const base = greatCirclePath(from, to, steps);
  const coords = base.map((p, i) => { const f = i / steps; const w = Math.sin(f * Math.PI * 9) * wiggle * Math.sin(f * Math.PI); return [p[0] + w, p[1] + w * 0.6]; });
  let miles = 0; for (let i = 1; i < coords.length; i++) miles += haversineMiles(coords[i - 1], coords[i]);
  return { coords, miles };
}

/**
 * mockMapNetwork(ctx, { valhalla: 'ok'|'fail'|'slow', osrm: 'ok'|'fail' }) -> { tiles: {host: count}, routes: [urls], setMode(patch) }
 * Valhalla and OSRM answer with the same fake road, so a test can tell which one was used from the labels the app shows.
 */
export async function mockMapNetwork(ctx, modes = {}) {
  const mode = { valhalla: 'ok', osrm: 'ok', ...modes }; const seen = { tiles: {}, routes: [] };
  const png = tilePng();
  await ctx.route(/https:\/\/(tile\.openstreetmap\.org|[a-d]\.basemaps\.cartocdn\.com|server\.arcgisonline\.com|[a-c]\.tile\.opentopomap\.org)\/.*/, (r) => {
    const u = new URL(r.request().url()); seen.tiles[u.host] = (seen.tiles[u.host] || 0) + 1;
    if (mode.tiles === 'fail') return r.fulfill({ status: 403, body: 'blocked' });
    if (mode.tiles && typeof mode.tiles === 'object' && mode.tiles[u.host] === 'fail') return r.fulfill({ status: 403, body: 'blocked' });
    return r.fulfill({ status: 200, contentType: 'image/png', body: png, headers: { 'access-control-allow-origin': '*' } });
  });
  await ctx.route('https://valhalla1.openstreetmap.de/**', async (r) => {
    seen.routes.push(r.request().url());
    const body = JSON.parse(new URL(r.request().url()).searchParams.get('json'));
    const a = [body.locations[0].lat, body.locations[0].lon], b = [body.locations[1].lat, body.locations[1].lon];
    if (mode.valhalla === 'fail') return r.fulfill({ status: 503, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: 'busy', error_code: 503 }) });
    const road = fakeRoad(a, b);
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ trip: { status: 0, legs: [{ shape: encodePolyline(road.coords, 6) }], summary: { length: road.miles, time: road.miles / 57 * 3600 } } }) });
  });
  await ctx.route('https://router.project-osrm.org/**', async (r) => {
    seen.routes.push(r.request().url());
    const m = /driving\/([-\d.]+),([-\d.]+);([-\d.]+),([-\d.]+)/.exec(r.request().url());
    if (mode.osrm === 'fail') return r.fulfill({ status: 500, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ code: 'InvalidQuery', message: 'nope' }) });
    const a = [Number(m[2]), Number(m[1])], b = [Number(m[4]), Number(m[3])]; const road = fakeRoad(a, b);
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ code: 'Ok', routes: [{ distance: road.miles * 1609.344, duration: road.miles / 55 * 3600, geometry: { type: 'LineString', coordinates: road.coords.map(p => [p[1], p[0]]) } }] }) });
  });
  return { seen, setMode: (p) => Object.assign(mode, p) };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { roadworks, worksOn, sameOnce, boxAround } from '../js/works.js';
import { makeLoops, clearRouteCache } from '../js/routes.js';

const LEUVEN = { lat: 50.8798, lon: 4.7005 };
const DAY = { from: new Date('2027-01-05T08:00:00Z'), to: new Date('2027-01-05T19:00:00Z') };
/** A square zone of about `m` metres around a point. */
const square = (lat, lon, m) => { const y = m / 2 / 111195, x = y / Math.cos(lat * Math.PI / 180); return [[lon - x, lat - y], [lon + x, lat - y], [lon + x, lat + y], [lon - x, lat + y], [lon - x, lat - y]]; };
const zone = (id, who, lat, lon, m, text = 'test') => ({ geometry: { type: 'MultiPolygon', coordinates: [[square(lat, lon, m)]] }, properties: { HindranceGipodId: id, ConsequenceTreeLevel0: who, HindranceDescription: text, HindranceEnd: '2027-02-01T16:00:00Z', HindranceOwner: 'Town' } });
const server = (closed, digs = [], log = []) => async url => { log.push(new URL(url)); return new Response(JSON.stringify({ features: url.includes('/INNAME/') ? digs : closed })); };

test('register: closed for all, only the bike path, or only cars', async () => {
  const log = [];
  const list = await roadworks({ start: LEUVEN, km: 40, ...DAY, fetch: server([
    zone(1, 'Fietsers', 50.90, 4.70, 40, 'new  sewer\nhere'), zone(1, 'Gemotoriseerd verkeer', 50.90, 4.70, 40),
    zone(2, 'Fietsers', 50.91, 4.70, 40, ''), zone(3, 'Gemotoriseerd verkeer', 50.92, 4.70, 40),
  ], [{ geometry: { type: 'Polygon', coordinates: [square(50.93, 4.70, 400)] }, properties: { GipodId: 9, Description: 'Riool', End: '2027-03-31T16:00:00Z' } }], log) });
  assert.deepEqual(list.map(x => [x.id, x.kind, x.text]), [['h1', 'shut', 'New sewer here'], ['h2', 'bike', 'Town'], ['i9', 'works', 'Riool']]);
  assert.equal(log.length, 2);
  for (const u of log) { assert.equal(u.host, 'geo.api.vlaanderen.be'); assert.match(u.searchParams.get('filter'), /2027-01-05T19:00:00Z/); }
});

test('register: the start is only sent as a coarse box, nothing outside Flanders, and errors are errors', async () => {
  const box = boxAround({ lat: 50.87981, lon: 4.70053 }, 40);
  for (const x of box) assert.ok(Math.abs(x * 20 - Math.round(x * 20)) < 1e-6, String(x));
  assert.ok(box[0] < 4.55 && box[2] > 4.85 && box[1] < 50.75 && box[3] > 51);
  assert.equal(await roadworks({ start: { lat: 48.85, lon: 2.35 }, km: 40, ...DAY, fetch: () => assert.fail('no request expected') }), null);
  await assert.rejects(roadworks({ start: LEUVEN, km: 40, ...DAY, fetch: async () => new Response('x', { status: 500 }) }), /500/);
  await assert.rejects(roadworks({ start: LEUVEN, km: 40, ...DAY, fetch: async () => new Response('{}') }), /unexpected/);
});

test('worksOn: finds where the route runs through, in order, and ignores a side street', () => {
  const road = [[50.88, 4.70, 20], [50.90, 4.70, 20], [50.90, 4.74, 20]];
  const w = (id, kind, lat, lon, m) => { const ring = square(lat, lon, m), x = ring.map(p => p[0]), y = ring.map(p => p[1]); return { id, kind, zones: [{ ring, box: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)] }] }; };
  const found = worksOn(road, [w('late', 'shut', 50.90, 4.72, 60), w('early', 'works', 50.89, 4.70, 400), w('beside', 'shut', 50.89, 4.701, 60), w('short', 'works', 50.885, 4.70, 60)]);
  assert.deepEqual(found.map(f => f.id), ['early', 'late']);
  assert.ok(Math.abs(found[0].metres - 400) < 20 && Math.abs(found[0].km - .91) < .05);
  assert.ok(found[0].spots.length >= 3 && found[0].spots.every(p => p.lon === 4.70));
  assert.deepEqual(worksOn(road, null), []);
});

test('sameOnce: the same works twice is one line, other places and kinds stay', () => {
  const h = (id, kind, km, metres, until) => ({ id, kind, km, metres, until });
  const out = sameOnce([h('a', 'works', 11, 1500, '2027-07-15'), h('b', 'works', 11.1, 1200, '2028-02-29'), h('c', 'shut', 11.2, 50, '2027-01-09'), h('d', 'works', 26, 900, '2027-05-01')]);
  assert.deepEqual(out.map(x => [x.id, x.until]), [['a', '2028-02-29'], ['c', '2027-01-09'], ['d', '2027-05-01']]);
});

test('makeLoops goes around a street that turns out to be closed', async () => {
  // This pretend server keeps away from bans: it shifts the line where a ban is close.
  const fetch = async url => {
    const q = new URL(url).searchParams, pts = q.get('lonlats').split('|').map(p => p.split(',').map(Number)), bans = (q.get('nogos') || '').split('|').filter(Boolean).map(n => n.split(',').map(Number));
    const line = [], rows = [['Longitude', 'Latitude', 'Distance', 'WayTags']];
    for (let i = 1; i < pts.length; i++) for (let k = i > 1 ? 1 : 0; k <= 60; k++) {
      let lon = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k / 60, lat = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k / 60 + (k % 2 ? .0004 : 0);
      if (bans.some(b => Math.hypot((lon - b[0]) * 70000, (lat - b[1]) * 111000) < 300)) lat += .005;
      line.push([lon, lat, 20]); if (line.length > 1) rows.push([String(Math.round(lon * 1e6)), String(Math.round(lat * 1e6)), '1', 'highway=unclassified surface=asphalt']);
    }
    return new Response(JSON.stringify({ features: [{ properties: { messages: rows }, geometry: { coordinates: line } }] }));
  };
  const opt = { start: LEUVEN, km: 40, seed: 5, count: 1, fetch, pauseMs: 0, retryMs: 1, timeoutMs: 1000 };
  clearRouteCache(); const [first] = await makeLoops(opt);
  const [la, lo] = first.coords[first.coords.length >> 1], ring = square(la, lo, 80), x = ring.map(p => p[0]), y = ring.map(p => p[1]);
  const shut = [{ id: 'a', kind: 'shut', zones: [{ ring, box: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)] }] }];
  assert.equal(worksOn(first.coords, shut).length, 1);
  clearRouteCache(); const [second] = await makeLoops({ ...opt, blocked: c => worksOn(c, shut).flatMap(h => h.spots) });
  assert.deepEqual(worksOn(second.coords, shut), []);
});

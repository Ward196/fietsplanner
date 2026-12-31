import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeLoops, toGPX, clearRouteCache, internals as I } from '../js/routes.js';

// Real BRouter answers for loops from Leuven (map data © OpenStreetMap contributors). No test uses the network.
const fixture = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const FIRST = fixture('leuven-30-first');
const CORRECTED = fixture('leuven-30-corrected');
const START = { lat: 50.8798, lon: 4.7005 };
const FAST = { pauseMs: 0, retryMs: 1, timeoutMs: 1000 };

const QUIET = 'highway=unclassified surface=asphalt';
const answer = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const busy = () => answer(400, 'operation killed by thread-priority-watchdog after 0 seconds');

/** A pretend BRouter: joins the asked points with zigzag roads, `stretch` times longer than straight lines. */
function fakeServer({ stretch = 1.3, tags = () => QUIET, before, ele = () => 30 } = {}) {
  const log = { urls: [], active: 0, maxActive: 0 };
  const fetch = async (url, { signal } = {}) => {
    log.urls.push(url);
    log.active++;
    log.maxActive = Math.max(log.maxActive, log.active);
    try {
      await new Promise(r => setTimeout(r, 1));
      if (signal?.aborted) throw signal.reason;
      const early = await before?.(log.urls.length, url, signal);
      if (early) return early;
      const pts = new URL(url).searchParams.get('lonlats').split('|').map(p => p.split(',').map(Number));
      const line = [[...pts[0], ele(0)]];
      const rows = [['Longitude', 'Latitude', 'Distance', 'WayTags']];
      const side = Math.sqrt(stretch ** 2 - 1) / 2;
      let n = 0;
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1], pts[i]], shrink = Math.cos(a[1] * Math.PI / 180);
        const steps = 40;
        for (let k = 1; k <= steps; k++) {
          const f = k / steps, odd = k % 2 ? side * 2 / steps : 0;
          const lon = a[0] + (b[0] - a[0]) * f - (b[1] - a[1]) * odd / shrink, lat = a[1] + (b[1] - a[1]) * f + (b[0] - a[0]) * odd * shrink;
          line.push([+lon.toFixed(6), +lat.toFixed(6), ele(++n)]);
          rows.push([String(Math.round(lon * 1e6)), String(Math.round(lat * 1e6)), '1', tags(n)]);
        }
      }
      return answer(200, { features: [{ properties: { messages: rows }, geometry: { coordinates: line } }] });
    } finally { log.active--; }
  };
  return { fetch, log };
}

const line = (names, tags = {}) => ({
  pts: names.map(([x, y, e = 0]) => [50 + y / 1000, 4 + x / 1000, e]),
  kinds: names.slice(1).map(() => I.classify({ highway: 'unclassified', surface: 'asphalt', ...tags })),
});

test('real answer: length, climbing and tags match what the server reports', () => {
  for (const json of [FIRST, CORRECTED]) {
    const p = json.features[0].properties;
    const track = I.parseTrack(json);
    const a = I.analyse(track, { dir: 230 });
    assert.ok(Math.abs(a.km * 1000 - p['track-length']) / p['track-length'] < 0.005);
    assert.ok(Math.abs(a.ascent - p['filtered ascend']) <= 3, `${a.ascent} against ${p['filtered ascend']}`);
    // The same shares, added up straight from the message rows.
    const [head, ...rows] = p.messages;
    const d = head.indexOf('Distance'), t = head.indexOf('WayTags');
    const share = f => rows.reduce((s, r) => s + (f(I.classify(I.parseTags(r[t]))) ? +r[d] : 0), 0) / p['track-length'] * 100;
    assert.ok(Math.abs(share(c => c.calm) - a.calmPct) < 1.5);
    assert.ok(Math.abs(share(c => c.bikePath) - a.bikePathPct) < 1.5);
    assert.ok(Math.abs(share(c => c.surface === 'paved') - a.pavedPct) < 1.5);
  }
});

test('real answer: spurs are cut and the ride stays in one piece', () => {
  const raw = I.parseTrack(FIRST);
  const cut = I.trimSpurs(raw);
  assert.ok(cut.cutKm > 5, 'this answer has long spurs');
  assert.equal(cut.kinds.length, cut.pts.length - 1);
  assert.deepEqual(cut.pts[0], raw.pts[0]);
  const longest = t => Math.max(...t.pts.slice(1).map((p, i) => I.metres(t.pts[i], p)));
  assert.ok(longest(cut) <= longest(raw) + 1, 'no jumps');
  assert.ok(Math.abs(I.analyse(raw, {}).km - cut.cutKm - I.analyse(cut, {}).km) < 0.05);
});

test('trimSpurs removes a spur and a turning loop, but keeps a real loop with a shared start', () => {
  const spur = I.trimSpurs(line([[0, 0], [1, 0], [2, 0], [2, 1], [2, 2], [2, 1], [2, 0], [3, 0], [3, 3], [0, 0]]));
  assert.equal(spur.pts.length, 6);
  const lollipop = I.trimSpurs(line([[0, 0], [1, 0], [2, 0], [2, 1], [3, 2], [1, 2], [2, 1], [2, 0], [3, 0], [3, 3], [0, 0]]));
  assert.equal(lollipop.pts.length, 6);
  const shared = [[0, 0], [1, 0], [2, 0], [40, 0], [40, 40], [2, 0], [1, 0], [0, 0]];
  const kept = I.trimSpurs(line(shared));
  assert.equal(kept.pts.length, shared.length);
  assert.ok(I.analyse(kept, {}).overlapPct > 0);
});

test('classify: calm, bike path, main road', () => {
  const c = t => I.classify(I.parseTags(t));
  assert.ok(c('highway=cycleway surface=asphalt').bikePath);
  assert.ok(c('highway=residential cyclestreet=yes').bikePath);
  assert.ok(c('highway=residential').calm);
  assert.ok(!c('highway=residential').bikePath);
  assert.ok(!c('highway=tertiary cycleway=lane estimated_traffic_class=4').bikePath, 'a painted lane is not a bike path');
  assert.ok(!c('highway=tertiary estimated_traffic_class=4').calm);
  assert.ok(c('highway=tertiary estimated_traffic_class=2').calm);
  assert.ok(c('highway=secondary cycleway=track').bikePath);
  assert.ok(!c('highway=secondary cycleway=track').mainRoad);
  assert.ok(c('highway=secondary_link').mainRoad);
  assert.ok(!c('highway=primary cycleway=track').calm, 'a path beside a main road is safe, not quiet');
  assert.ok(!c('highway=tertiary cycleway:left=track cycleway:right=lane').bikePath, 'the path is on the other side');
  assert.ok(c('reversedirection=yes highway=tertiary cycleway:left=track cycleway:right=lane').bikePath);
});

test('classify: surfaces', () => {
  const s = t => I.classify(I.parseTags(t)).surface;
  for (const v of ['asphalt', 'concrete', 'paving_stones']) assert.equal(s('highway=cycleway surface=' + v), 'paved');
  for (const v of ['sett', 'cobblestone']) assert.equal(s('highway=residential surface=' + v), 'cobbles');
  for (const v of ['compacted', 'gravel', 'fine_gravel', 'ground', 'grass']) assert.equal(s('highway=track surface=' + v), 'unpaved');
  assert.equal(s('highway=residential'), 'unknown');
  assert.equal(s('highway=track tracktype=grade3'), 'unpaved');
  assert.ok(I.classify({ highway: 'track' }).risky);
  assert.ok(!I.classify({ highway: 'residential' }).risky);
});

test('unknown surface is never counted as paved and gives a warning', async () => {
  clearRouteCache();
  const { fetch } = fakeServer({ tags: n => (n % 2 ? QUIET : 'highway=residential') });
  const [r] = await makeLoops({ start: START, km: 40, hills: 'flat', count: 1, fetch, ...FAST });
  assert.ok(r.pavedPct > 40 && r.pavedPct < 60);
  assert.equal(r.unpavedKm, 0);
  assert.ok(r.warnings.some(w => /does not say/.test(w)));
});

test('makeLoops: contract, distance, wind, order and progress for 20 to 160 km', async () => {
  for (const km of [20, 30, 60, 100, 160]) {
    clearRouteCache();
    const { fetch, log } = fakeServer({ stretch: 1.45, ele: n => 30 + 10 * Math.sin(n / 9) });
    const seen = [];
    const routes = await makeLoops({ start: START, km, hills: 'flat', windDir: 270, windSpeed: 20, seed: 3, fetch, onProgress: p => seen.push(p), ...FAST });
    assert.equal(routes.length, 3);
    assert.ok(log.urls.length <= 9, `${log.urls.length} requests`);
    assert.equal(log.maxActive, 1);
    for (const r of routes) {
      assert.ok(Math.abs(r.km - km) / km <= 0.08, `${r.km} km for ${km}`);
      for (const k of ['ascent', 'calmPct', 'bikePathPct', 'pavedPct', 'unpavedKm', 'mainRoadKm', 'score']) assert.ok(Number.isFinite(r[k]), k);
      for (const k of ['id', 'name', 'windNote', 'why']) assert.ok(r[k].length > 3, k);
      assert.ok(r.profile.length <= 120 && r.profile[0][0] === 0);
      assert.ok(Math.abs(r.profile.at(-1)[0] - r.km) < 0.1);
      assert.match(r.windNote, /^Into the west wind on the way out/);
      assert.ok(I.metres(r.coords[0], r.coords.at(-1)) < 5, 'ends where it starts');
    }
    assert.deepEqual(routes.map(r => r.score), routes.map(r => r.score).sort((a, b) => b - a));
    assert.equal(new Set(routes.map(r => r.id)).size, 3);
    assert.equal(new Set(routes.map(r => r.name)).size, 3);
    assert.ok(seen.length > 3 && seen.every(p => p.done <= p.total && p.text));
    assert.equal(seen.at(-1).done, seen.at(-1).total);
  }
});

test('real answers: a short first loop is corrected, and bad stretches are avoided in the second request', async () => {
  clearRouteCache();
  const urls = [];
  const fetch = async url => { urls.push(url); return answer(200, urls.length === 1 ? FIRST : CORRECTED); };
  const [r] = await makeLoops({ start: START, km: 30, hills: 'flat', windDir: 230, windSpeed: 15, count: 1, fetch, ...FAST });
  assert.equal(urls.length, 2);
  assert.ok(!urls[0].includes('nogos='));
  assert.match(new URL(urls[1]).searchParams.get('nogos'), /^(\d+\.\d+,\d+\.\d+,35,\d+\|?)+$/);
  assert.ok(Math.abs(r.km - 30) <= 2.4);
  assert.ok(r.unpavedKm <= 0.2 && r.cobblesKm < 1);
});

test('same question: answered from memory; other seed: other loops', async () => {
  clearRouteCache();
  const { fetch, log } = fakeServer();
  const ask = seed => makeLoops({ start: START, km: 50, hills: 'flat', windDir: 200, windSpeed: 15, count: 2, seed, fetch, ...FAST });
  const one = await ask(1), n = log.urls.length;
  const two = await ask(1);
  assert.equal(log.urls.length, n);
  assert.deepEqual(two, one);
  const three = await ask(2);
  assert.ok(log.urls.length > n);
  assert.notEqual(three[0].id, one[0].id);
});

test('two calls at once still send one request at a time', async () => {
  clearRouteCache();
  const { fetch, log } = fakeServer();
  await Promise.all([1, 2].map(seed => makeLoops({ start: START, km: 40, hills: 'flat', count: 1, seed, fetch, ...FAST })));
  assert.equal(log.maxActive, 1);
});

test('a busy server: retry, then halves, and still a whole loop', async () => {
  clearRouteCache();
  const { fetch, log } = fakeServer({ before: (n, url) => (new URL(url).searchParams.get('lonlats').split('|').length > 4 ? busy() : null) });
  const [r] = await makeLoops({ start: START, km: 60, hills: 'flat', count: 1, maxRequests: 12, fetch, ...FAST });
  assert.ok(log.urls.length >= 4);
  assert.ok(Math.abs(r.km - 60) <= 4.8);
  assert.ok(I.metres(r.coords[0], r.coords.at(-1)) < 5);
});

test('some failures give fewer routes, not an error', async () => {
  clearRouteCache();
  const { fetch } = fakeServer({ before: n => (n > 2 ? busy() : null) });
  const routes = await makeLoops({ start: START, km: 60, hills: 'flat', count: 3, fetch, ...FAST });
  assert.ok(routes.length >= 1 && routes.length < 3);
});

test('no answer at all: a clear error, and a limited number of requests', async () => {
  const cases = [
    [async () => busy(), /busy/],
    [async () => { throw new TypeError('Failed to fetch'); }, /connection/],
    [async () => answer(400, 'from-position not mapped in existing datafile'), /no road for bikes/],
    [async () => answer(200, '<html>'), /unreadable|busy/],
    [(url, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))), /too long|busy/],
  ];
  for (const [fake, message] of cases) {
    clearRouteCache();
    let n = 0;
    await assert.rejects(makeLoops({ start: START, km: 60, hills: 'flat', ...FAST, timeoutMs: 20, fetch: (...a) => { n++; return fake(...a); } }), message);
    assert.ok(n <= 12, `${n} requests`);
  }
  await assert.rejects(makeLoops({ km: 60 }), /start point/);
  await assert.rejects(makeLoops({ start: START }), /distance/);
});

test('stopping works before, during and between requests', async () => {
  clearRouteCache();
  const ask = (signal, before, extra) => makeLoops({ start: START, km: 60, hills: 'flat', signal, fetch: fakeServer({ before }).fetch, ...FAST, ...extra });
  await assert.rejects(ask(AbortSignal.abort()), { name: 'AbortError' });
  const during = new AbortController();
  await assert.rejects(ask(during.signal, (n, url, signal) => new Promise((_, no) => {
    signal.addEventListener('abort', () => no(signal.reason));
    during.abort();
  })), { name: 'AbortError' });
  const between = new AbortController();
  const t = Date.now();
  setTimeout(() => between.abort(), 20);          // while it waits for its turn
  await assert.rejects(ask(between.signal, null, { pauseMs: 5000 }), { name: 'AbortError' });
  assert.ok(Date.now() - t < 1000);
  // The queue is still usable afterwards.
  assert.equal((await makeLoops({ start: START, km: 60, hills: 'flat', count: 1, fetch: fakeServer().fetch, ...FAST })).length, 1);
});

test('score prefers calm, paved, flat and fewer spurs', () => {
  const ok = { km: 60, ascent: 180, calmPct: 85, bikePathPct: 50, unpavedKm: 0, riskyKm: 0, cobblesKm: 0, roughKm: 0, stepsKm: 0, unknownKm: 0, mainRoadKm: 0, overlapPct: 0, headOut: 0.5, headHome: -0.5 };
  const goal = { km: 60, hills: 'flat', windSpeed: 20 };
  const score = (change, g = goal) => I.scoreRoute({ ...ok, ...change }, g);
  for (const worse of [{ calmPct: 50 }, { bikePathPct: 10 }, { unpavedKm: 5 }, { ascent: 600 }, { overlapPct: 20 }, { mainRoadKm: 6 }, { km: 66 }, { headOut: -0.5, headHome: 0.5 }]) {
    assert.ok(score(worse) < score({}), JSON.stringify(worse));
  }
  assert.ok(score({ ascent: 480 }, { ...goal, hills: 'rolling' }) > score({ ascent: 60 }, { ...goal, hills: 'rolling' }));
});

test('wind note says so when the wind is against you on the way home', () => {
  assert.match(I.windText({ headOut: -0.4, headHome: 0.4 }, { windDir: 0, windSpeed: 20 }), /north wind is against you on the way home/);
  assert.match(I.windText({ headOut: 0.4, headHome: -0.4 }, { windDir: 0, windSpeed: 4 }), /Hardly any wind/);
});

test('toGPX: escaped, with height, and well formed', () => {
  const gpx = toGPX({ name: 'A <b> & "c"\u0007', why: "it's > ok", km: 1, ascent: 2, coords: [[50.8798, 4.7005, 23.25], [50.88, 4.71, 24]] });
  assert.match(gpx, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<gpx version="1\.1" creator="[^"]+" xmlns="http:\/\/www\.topografix\.com\/GPX\/1\/1"/);
  assert.ok(gpx.includes('<name>A &lt;b&gt; &amp; &quot;c&quot;</name>'));
  assert.ok(gpx.includes('<trkpt lat="50.879800" lon="4.700500"><ele>23.3</ele></trkpt>'));
  const stack = [];
  for (const [, close, name, self] of gpx.replace(/<\?.*?\?>/, '').matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
    if (close) assert.equal(stack.pop(), name); else if (!self) stack.push(name);
  }
  assert.equal(stack.length, 0);
  assert.throws(() => toGPX({ coords: [] }), /no points/);
});

test('terrain: rolling picks the hilliest direction and flat avoids it', () => {
  const { makeShapes, rankByTerrain, terrainPoints } = I;
  const shapes = makeShapes({ km: 50, windDir: NaN, windSpeed: 5, n: 8, seed: 3 });
  const pts = terrainPoints(shapes, [50.8798, 4.7005], 50);
  assert.ok(pts.flat().length <= 400, 'at most four height requests');
  const heights = pts.map((p, i) => p.map((_, k) => (i === 5 ? (k % 2) * 60 : 20)));
  assert.equal(rankByTerrain(shapes, heights, { hills: 'rolling', windDir: 200, windSpeed: 5 })[0], shapes[5]);
  assert.equal(rankByTerrain(shapes, heights, { hills: 'flat', windDir: 200, windSpeed: 5 }).at(-1), shapes[5]);
});

test('closed roads: banned at the server, never in an answer, and a spot at the front door is ignored', async () => {
  const { usesClosed, makeClimbLoops } = await import('../js/routes.js');
  const road = [[50.88, 4.70], [50.88, 4.71]];
  assert.equal(usesClosed(road, [{ lat: 50.88, lon: 4.705 }]), true);          // between two points of the line
  assert.equal(usesClosed(road, [{ lat: 50.8805, lon: 4.705 }]), false);       // the next street, 55 m away
  assert.equal(usesClosed(road, []), false);

  clearRouteCache();
  const open = await makeLoops({ start: START, km: 40, seed: 5, count: 3, fetch: fakeServer().fetch, ...FAST });
  const [lat, lon] = open[0].coords[Math.floor(open[0].coords.length / 2)], spot = { lat, lon, name: 'x' };
  clearRouteCache();
  const { fetch, log } = fakeServer();                                         // this server takes no notice of the ban
  const after = await makeLoops({ start: START, km: 40, seed: 5, count: 3, closed: [spot, { ...START }, { lat: 45, lon: 4 }], fetch, ...FAST });
  assert.ok(after.length && after.every(r => !usesClosed(r.coords, [spot])));
  for (const u of log.urls) assert.equal(new URL(u).searchParams.get('nogos').split('|')[0], `${lon.toFixed(5)},${lat.toFixed(5)},20`);   // no weight: a real ban
  assert.ok(log.urls.every(u => !u.includes('4.70050,50.87980,20')), 'the start itself is never banned');

  const climb = { name: 'Hill', len: 600, up: 40, steep: 8, pts: [[50.92, 4.70], [50.9225, 4.70], [50.925, 4.70]] };
  clearRouteCache(); const none = fakeServer();
  assert.deepEqual(await makeClimbLoops({ start: START, km: 40, climbs: [climb], closed: [{ lat: 50.9225, lon: 4.70 }], fetch: none.fetch, ...FAST }), []);
  assert.equal(none.log.urls.length, 0);                                       // a closed climb is not even asked for
});

test('along the water: asked for, counted on calm roads only, and it raises the score', () => {
  const c = s => I.classify(I.parseTags(s));
  assert.ok(c('highway=cycleway surface=asphalt estimated_river_class=6').water);
  assert.ok(!c('highway=cycleway surface=asphalt estimated_river_class=3').water, 'too far from the water');
  assert.ok(!c('highway=secondary surface=asphalt estimated_river_class=6').water, 'a big road beside the water');
  const a = { km: 40, ascent: 60, calmPct: 90, bikePathPct: 40, unpavedKm: 0, riskyKm: 0, cobblesKm: 0, roughKm: 0, stepsKm: 0, unknownKm: 0, mainRoadKm: 0, overlapPct: 0, headOut: 0, headHome: 0 };
  const goal = { km: 40, hills: 'flat', windSpeed: 5 };
  assert.ok(I.scoreRoute({ ...a, waterKm: 10 }, goal) > I.scoreRoute({ ...a, waterKm: 0 }, goal));
});

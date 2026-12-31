// Route engine: calm, paved loops from a start point, using the free BRouter server.
//
// BRouter (https://brouter.de) is a shared volunteer server without a published quota. It stops the longest running
// request when it is busy, so this module sends one request at a time, pauses between them, retries slowly,
// remembers every answer and stops after a fixed number of requests per call.

import { climbsOn } from './history.js';

const ENDPOINT = 'https://brouter.de/brouter';
// Compared on real loops with trekking, safety, fastbike-lowtraffic and fastbike-verylowtraffic. The first two are calm but
// lead over kilometres of unpaved track; the fastbike family stays on tarmac. Its consider_traffic setting is a multiplier,
// so 3 makes it go out of its way for quiet roads.
const PROFILE = 'fastbike';
// It avoids climbs by default; for a rolling ride that is switched off.
const profileParams = hills => ({ consider_traffic: 3, consider_river: 1, ...(hills === 'rolling' ? { consider_elevation: 0 } : {}) });
const TOLERANCE = 0.08;        // promised distance fit
const AIM = 0.06;              // correct the loop when it is further off than this
const DEFAULTS = { pauseMs: 1200, timeoutMs: 45000, retries: 2, retryMs: 4000, budgetMs: 180000 };

const RAD = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const mod360 = d => ((d % 360) + 360) % 360;
const round1 = x => Math.round(x * 10) / 10;

// ---------------------------------------------------------------- geometry

function metres(a, b) {
  const x = (b[1] - a[1]) * Math.cos((a[0] + b[0]) / 2 * RAD);
  const y = b[0] - a[0];
  return Math.hypot(x, y) * RAD * 6371008;
}

function bearing(a, b) {
  const x = (b[1] - a[1]) * Math.cos((a[0] + b[0]) / 2 * RAD);
  return mod360(Math.atan2(x, b[0] - a[0]) / RAD);
}

/** Point `east`,`north` km away from p ([lat, lon]). */
function offset(p, east, north) {
  const lat = p[0] + north / 111.195;
  return [lat, p[1] + east / (111.195 * Math.cos(p[0] * RAD))];
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const compass = deg => COMPASS[Math.round(mod360(deg) / 45) % 8];

function rng(seed) {
  let s = (Math.imul(Number(seed) | 0, 2654435761) ^ 0x9e3779b9) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Loop outlines: ellipses through the start whose far end points into the wind.
 * With little wind the directions are spread around the compass instead.
 */
function makeShapes({ km, windDir, windSpeed, n, seed }) {
  const rand = rng(seed);
  const windy = Number.isFinite(windDir) && (windSpeed ?? 0) >= 8;
  const base = windy ? windDir : rand() * 360;
  const step = windy ? (windSpeed >= 18 ? 34 : 48) : 360 / n;
  const order = [0, 1, -1, 2, -2, 3, -3, 4];
  const flip = rand() < 0.5 ? 1 : -1;
  const stretch = [1.35, 1.1, 1.65, 1.25, 1.5, 1.2, 1.4, 1.3];
  const vias = km < 40 ? 3 : km < 110 ? 4 : 5;
  return Array.from({ length: n }, (_, i) => ({
    dir: mod360(base + order[i % 8] * step * flip + (rand() - 0.5) * 16),
    stretch: stretch[i % 8] * (0.94 + rand() * 0.12),
    turn: (i % 2 ? 1 : -1) * flip,
    vias,
  }));
}

/** Unit outline (perimeter of the polygon = 1 km) as [east, north] offsets from the start. */
function outline({ dir, stretch, turn, vias }) {
  const pts = [];
  for (let k = 0; k <= vias; k++) {
    const t = Math.PI + turn * 2 * Math.PI * k / (vias + 1);   // PI is the start, 0 the far end
    const along = stretch * (Math.cos(t) + 1), across = Math.sin(t);
    const d = dir * RAD;
    pts.push([along * Math.sin(d) + across * Math.cos(d), along * Math.cos(d) - across * Math.sin(d)]);
  }
  const len = around(pts.slice(1));
  return pts.slice(1).map(p => [p[0] / len, p[1] / len]);
}

/** Points to look up the height for: `per` on every side of each outline, as [lat, lon]. Fewer than about 8 misses the hills. */
function terrainPoints(shapes, origin, km, per = 8) {
  return shapes.map(shape => {
    const pts = [[0, 0], ...outline(shape), [0, 0]], out = [];
    for (let i = 1; i < pts.length; i++) for (let k = 0; k < per; k++) {
      const f = k / per, e = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, n = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f;
      out.push(offset(origin, e * km / 1.28, n * km / 1.28));
    }
    return out;
  });
}

/** Orders loop outlines by how much the land goes up and down, weighed against the wind. heights: one list per shape. */
function rankByTerrain(shapes, heights, { hills, windDir, windSpeed }) {
  const rough = heights.map(h => h.reduce((sum, x, i) => sum + Math.abs(x - h[(i + 1) % h.length]), 0));
  const lo = Math.min(...rough), span = Math.max(20, Math.max(...rough) - lo);
  const push = Number.isFinite(windDir) ? clamp((windSpeed ?? 0) / 25, 0, 1) : 0;
  return shapes.map((shape, i) => {
    const hilly = (rough[i] - lo) / span, into = Math.cos((shape.dir - windDir) * RAD);
    return { shape, value: (hills === 'rolling' ? hilly * 1.2 : -hilly) + (push ? into * push * 0.5 : 0) };
  }).sort((a, b) => b.value - a.value).map(x => x.shape);
}

/** Loop outlines that suit the land around the start. Falls back to wind only when heights cannot be loaded. */
async function chooseShapes(goal, origin, n, seed, fetcher, signal) {
  const plain = makeShapes({ ...goal, n, seed });
  if (!fetcher) return plain;
  const around8 = makeShapes({ ...goal, windDir: NaN, n: 8, seed });
  const timer = new AbortController(), stop = () => timer.abort(), t = setTimeout(stop, 8000);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const pts = terrainPoints(around8, origin, goal.km), flat = pts.flat();
    const parts = [];
    for (let i = 0; i < flat.length; i += 100) parts.push(flat.slice(i, i + 100));     // the service takes 100 points at a time
    const list = (await Promise.all(parts.map(async c => {
      const res = await fetcher(`https://api.open-meteo.com/v1/elevation?latitude=${c.map(p => p[0].toFixed(3))}&longitude=${c.map(p => p[1].toFixed(3))}`, { signal: timer.signal });
      return res.ok ? (await res.json()).elevation : [];
    }))).flat();
    if (list.length !== flat.length || !list.every(Number.isFinite)) return plain;
    let at = 0;
    return rankByTerrain(around8, pts.map(p => list.slice(at, at += p.length)), goal).slice(0, n);
  } catch { return plain; } finally { clearTimeout(t); signal?.removeEventListener('abort', stop); }
}

/** Length of the straight lines start - points - start, for points given relative to the start. */
function around(points) {
  let len = 0, at = [0, 0];
  for (const p of [...points, [0, 0]]) { len += Math.hypot(p[0] - at[0], p[1] - at[1]); at = p; }
  return len;
}

// ---------------------------------------------------------------- way tags

const PAVED = new Set(['paved', 'asphalt', 'chipseal', 'concrete', 'concrete:plates', 'concrete:lanes', 'paving_stones',
  'paving_stones:lanes', 'bricks', 'brick', 'metal', 'metal_grid', 'rubber', 'acrylic', 'tiles', 'wood']);
const COBBLES = new Set(['sett', 'cobblestone', 'unhewn_cobblestone', 'cobblestone:flattened']);
const ROUGH = new Set(['bad', 'very_bad', 'horrible', 'very_horrible', 'impassable']);
const base = hw => (hw || '').replace(/_link$/, '');

function parseTags(text) {
  const tags = {};
  for (const part of String(text || '').split(' ')) {
    const i = part.indexOf('=');
    if (i > 0) tags[part.slice(0, i)] = part.slice(i + 1);
  }
  return tags;
}

/** What one stretch of road means for this rider. */
function classify(tags) {
  const hw = base(tags.highway);
  const traffic = +tags.estimated_traffic_class || 0;

  // surface
  const s = tags.surface;
  let surface = 'unknown';
  if (s) surface = PAVED.has(s) ? 'paved' : COBBLES.has(s) ? 'cobbles' : 'unpaved';
  else if (/^grade[2-5]$/.test(tags.tracktype || '')) surface = 'unpaved';
  if (!s && surface === 'unknown' && ['excellent', 'good'].includes(tags.smoothness)) surface = 'paved';
  const rough = surface === 'paved' && ROUGH.has(tags.smoothness);

  // Traffic drives on the right, so the path that counts is on the right in the direction of travel.
  const side = tags.reversedirection === 'yes' ? 'left' : 'right';
  const other = side === 'left' ? 'right' : 'left';
  const separate = [tags.cycleway, tags['cycleway:both'], tags['cycleway:' + side]].includes('track')
    || (tags['cycleway:' + other] === 'track' && ['no', undefined, 'separate'].includes(tags['cycleway:' + side]))
    || tags.bicycle === 'use_sidepath' || tags['bicycle:forward'] === 'use_sidepath'
    || [tags.cycleway, tags['cycleway:both'], tags['cycleway:' + side]].includes('separate');
  const cyclestreet = tags.bicycle_road === 'yes' || tags.cyclestreet === 'yes';
  const ownPath = hw === 'cycleway' || cyclestreet
    || (['path', 'footway', 'track', 'service', 'pedestrian'].includes(hw) && tags.bicycle === 'designated');
  const bigRoad = ['motorway', 'trunk', 'primary', 'secondary'].includes(hw);

  let calm;
  if (ownPath) calm = true;
  else if (hw === 'primary' || hw === 'trunk' || hw === 'motorway') calm = false;
  else if (hw === 'secondary') calm = separate;
  else if (hw === 'tertiary') calm = separate || (traffic > 0 && traffic <= 2);
  else if (hw === 'residential' || hw === 'unclassified' || hw === 'road') calm = separate || traffic <= 4;
  else calm = hw !== '' && hw !== 'steps';     // living street, service, track, path

  return {
    calm, surface, rough,
    bikePath: ownPath || separate,
    mainRoad: bigRoad && !separate,
    water: calm && +tags.estimated_river_class >= 5,      // a quiet road or path beside a river, canal or lake
    steps: hw === 'steps',
    ferry: tags.route === 'ferry',
    // Tracks and paths without a surface tag are the ones likely to be a nasty surprise.
    risky: surface === 'unknown' && ['track', 'path', 'bridleway', 'footway'].includes(hw),
  };
}

// ---------------------------------------------------------------- reading an answer

/** Turns a BRouter GeoJSON answer into points [lat, lon, ele] and the class of each stretch between them. */
function parseTrack(json) {
  const f = json?.features?.[0];
  const line = f?.geometry?.coordinates;
  const rows = f?.properties?.messages;
  if (!Array.isArray(line) || line.length < 2) throw new Error('The route server sent an empty route.');
  let ele = line.find(c => Number.isFinite(c[2]))?.[2] ?? 0;
  const pts = line.map(c => { if (Number.isFinite(c[2])) ele = c[2]; return [c[1], c[0], ele]; });

  const kinds = new Array(pts.length - 1).fill(null);
  if (Array.isArray(rows) && rows.length > 1) {
    const head = rows[0], iLon = head.indexOf('Longitude'), iLat = head.indexOf('Latitude'), iTags = head.indexOf('WayTags');
    const cache = new Map();
    let at = 0;
    for (const row of rows.slice(1)) {
      // Each row describes the stretch that ends at its own coordinate.
      let end = at + 1;
      while (end < line.length && !(Math.abs(line[end][0] * 1e6 - row[iLon]) < 1.5 && Math.abs(line[end][1] * 1e6 - row[iLat]) < 1.5)) end++;
      if (end >= line.length) continue;
      const text = row[iTags];
      if (!cache.has(text)) cache.set(text, classify(parseTags(text)));
      for (let i = at; i < end; i++) kinds[i] = cache.get(text);
      at = end;
    }
    for (let i = at; i < kinds.length; i++) kinds[i] = kinds[at - 1] ?? null;
  }
  const none = classify({});
  return { pts, kinds: kinds.map(k => k ?? none) };
}

const key = p => Math.round(p[0] * 1e6) + ',' + Math.round(p[1] * 1e6);

/**
 * Removes out-and-back spurs: wherever the track turns round and retraces its own steps, both halves go.
 * A small turning loop at the end of such a spur goes too. What is left is still one continuous ride.
 */
function trimSpurs({ pts, kinds }, maxTurnLoop = 2500) {
  let cut = 0;
  const P = pts.slice(), K = kinds.slice();
  // Small loops that leave and rejoin the same road in opposite directions.
  for (let again = true, guard = 0; again && guard < 40; guard++) {
    again = false;
    reduce();
    const last = new Map();
    const dist = [0];
    for (let i = 1; i < P.length; i++) dist.push(dist[i - 1] + metres(P[i - 1], P[i]));
    for (let j = 0; j < P.length; j++) {
      const id = key(P[j]), i = last.get(id);
      if (i > 0 && j + 1 < P.length && dist[j] - dist[i] < maxTurnLoop && key(P[i - 1]) === key(P[j + 1])) {
        cut += dist[j] - dist[i];
        P.splice(i + 1, j - i);
        K.splice(i, j - i);
        again = true;
        break;
      }
      last.set(id, j);
    }
  }
  return { pts: P, kinds: K, cutKm: cut / 1000 };

  function reduce() {
    const p = [], k = [];
    for (let i = 0; i < P.length; i++) {
      if (p.length && key(p[p.length - 1]) === key(P[i])) continue;
      if (p.length > 1 && key(p[p.length - 2]) === key(P[i])) {
        cut += 2 * metres(p[p.length - 1], P[i]);
        p.pop(); k.pop();
        continue;
      }
      if (p.length) k.push(K[i - 1]);
      p.push(P[i]);
    }
    P.splice(0, P.length, ...p);
    K.splice(0, K.length, ...k);
  }
}

/** Climbing in metres, with the same 5 m filter BRouter uses, so noise in the height data does not add up. */
function climb(pts) {
  let sum = 0, debt = 0;
  for (let i = 1; i < pts.length; i++) {
    debt += pts[i][2] - pts[i - 1][2];
    if (debt > 0) { sum += debt; debt = 0; } else if (debt < -5) debt = -5;
  }
  return Math.round(sum);
}

function analyse(track, wind) {
  const { pts, kinds } = track;
  const seen = new Map();
  const sum = { water: 0, calm: 0, bikePath: 0, mainRoad: 0, paved: 0, unpaved: 0, cobbles: 0, unknown: 0, risky: 0, rough: 0, steps: 0, ferry: 0 };
  const lens = kinds.map((_, i) => metres(pts[i], pts[i + 1]));
  const total = lens.reduce((a, b) => a + b, 0) || 1;
  let overlap = 0, run = 0, headOut = 0, headHome = 0;
  kinds.forEach((k, i) => {
    const d = lens[i];
    for (const f of ['water', 'calm', 'bikePath', 'mainRoad', 'risky', 'rough', 'steps', 'ferry']) if (k[f]) sum[f] += d;
    sum[k.surface] += d;
    const a = key(pts[i]), b = key(pts[i + 1]), edge = a < b ? a + '|' + b : b + '|' + a;
    if (seen.has(edge)) overlap += d; else seen.set(edge, 1);
    if (Number.isFinite(wind?.dir)) {
      const into = Math.cos((bearing(pts[i], pts[i + 1]) - wind.dir) * RAD) * d;   // +1 is straight into the wind
      if (run < total / 2) headOut += into; else headHome += into;
    }
    run += d;
  });
  const pct = m => Math.round(m / total * 100);
  return {
    km: total / 1000, ascent: climb(pts),
    calmPct: pct(sum.calm), bikePathPct: pct(sum.bikePath), pavedPct: pct(sum.paved), unknownPct: pct(sum.unknown),
    unpavedKm: sum.unpaved / 1000, cobblesKm: sum.cobbles / 1000, unknownKm: sum.unknown / 1000, riskyKm: sum.risky / 1000,
    roughKm: sum.rough / 1000, mainRoadKm: sum.mainRoad / 1000, waterKm: sum.water / 1000, stepsKm: sum.steps / 1000, ferryKm: sum.ferry / 1000,
    overlapPct: pct(overlap),
    headOut: headOut / (total / 2), headHome: headHome / (total / 2),
  };
}

/**
 * Spots the next request should keep away from: unpaved or cobbled stretches, steps, ferries and longer pieces of main road.
 * `weight` is a cost per metre inside the circle, not a ban, so a route is still found when there is no way around.
 */
function badStretches({ pts, kinds }, start) {
  const kindOf = k => k.surface === 'unpaved' || k.risky || k.steps || k.ferry ? 'surface' : k.surface === 'cobbles' ? 'cobbles' : k.mainRoad ? 'main' : '';
  const rule = { surface: { min: 120, every: 1500, weight: 45 }, cobbles: { min: 250, every: 1500, weight: 25 }, main: { min: 500, every: 1200, weight: 25 } };
  const out = [];
  for (let i = 0; i < kinds.length;) {
    const what = kindOf(kinds[i]);
    let j = i, len = 0;
    while (j < kinds.length && kindOf(kinds[j]) === what) { len += metres(pts[j], pts[j + 1]); j++; }
    if (what && len >= rule[what].min) {
      const n = Math.ceil(len / rule[what].every);
      let run = 0, next = len / n / 2;
      for (let m = i; m < j; m++) {
        const d = metres(pts[m], pts[m + 1]);
        while (next <= run + d && next < len) {
          const f = d ? (next - run) / d : 0;
          const p = [pts[m][0] + (pts[m + 1][0] - pts[m][0]) * f, pts[m][1] + (pts[m + 1][1] - pts[m][1]) * f];
          if (metres(p, start) > 400) out.push({ lat: p[0], lon: p[1], r: 35, weight: rule[what].weight, len: len / n, what });
          next += len / n;
        }
        run += d;
      }
    }
    i = j;
  }
  return out;
}

/** Closed roads are spots {lat, lon} on the road. A ban of this many metres around the spot blocks the whole width. */
const CLOSED_R = 20;
/** Does the line pass one of the closed spots? */
export function usesClosed(coords, spots = []) {
  return spots.some(s => {
    const kx = 111195 * Math.cos(s.lat * RAD), at = p => [(p[1] - s.lon) * kx, (p[0] - s.lat) * 111195];
    for (let i = 1; i < coords.length; i++) {
      const [x, y] = at(coords[i - 1]), [u, v] = at(coords[i]), dx = u - x, dy = v - y, f = clamp(-(x * dx + y * dy) / (dx * dx + dy * dy || 1), 0, 1);
      if (Math.hypot(x + f * dx, y + f * dy) < CLOSED_R - 5) return true;
    }
    return false;
  });
}
/** The closed spots that matter for a ride of km from origin. One at the front door is left out, or no ride could start. */
const bans = (spots = [], origin, km) => spots.map(s => ({ lat: s.lat, lon: s.lon, r: CLOSED_R, d: metres(origin, [s.lat, s.lon]) }))
  .filter(s => s.d > 60 && s.d < km * 650).sort((a, b) => a.d - b.d).slice(0, 40).map(({ d, ...s }) => s);

/** `blocked` gives the spots where a line runs into a street that is closed today. They join the bans, so the next try goes around them. */
function learnClosed(blocked, pts, origin, closed) {
  for (const h of blocked?.(pts) ?? []) if (metres(origin, [h.lat, h.lon]) > 60) closed.push({ lat: h.lat, lon: h.lon, r: CLOSED_R });
}

// ---------------------------------------------------------------- talking to the server

const cache = new Map();
const CACHE_MAX = 60;
let queue = Promise.resolve();
let lastEnd = 0;

const abortError = signal => signal?.reason instanceof Error ? signal.reason : new DOMException('Stopped', 'AbortError');

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const t = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    const stop = () => { clearTimeout(t); reject(abortError(signal)); };
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/** Runs jobs strictly one after another, also when two makeLoops calls overlap. Stopping does not wait for its turn. */
function enqueue(job, signal) {
  const run = queue.then(job);
  queue = run.catch(() => {});
  if (!signal) return run;
  return new Promise((resolve, reject) => {
    const stop = () => reject(abortError(signal));
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    run.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** `points` are [lat, lon] in riding order, start and finish included. */
function routeUrl({ points, profile, nogos = [], params = {} }) {
  const q = new URLSearchParams({ lonlats: points.map(([la, lo]) => lo.toFixed(5) + ',' + la.toFixed(5)).join('|'), profile, alternativeidx: '0', format: 'geojson' });
  if (nogos.length) q.set('nogos', nogos.map(n => [n.lon.toFixed(5), n.lat.toFixed(5), n.r, n.weight].filter(x => x != null).join(',')).join('|'));   // without a weight it is a ban
  for (const [k, v] of Object.entries(params)) q.set('profile:' + k, v);
  return ENDPOINT + '?' + q;
}

class RouteError extends Error {
  constructor(message, kind) { super(message); this.name = 'RouteError'; this.kind = kind; }
}

async function once(url, { fetch: doFetch, timeoutMs, signal }) {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  if (signal?.aborted) throw abortError(signal);
  signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, timeoutMs);
  try {
    const res = await doFetch(url, { signal: ctl.signal });
    const text = await res.text();
    if (res.ok) {
      try { return JSON.parse(text); } catch { throw new RouteError('The route server sent an unreadable answer.', 'busy'); }
    }
    if (res.status === 429 || res.status >= 500 || /watchdog|timeout|killed/i.test(text)) throw new RouteError('The route server is busy.', 'busy');
    if (/^(from|to)-position not mapped/i.test(text.trim())) throw new RouteError('There is no road for bikes near this start point.', 'start');
    throw new RouteError('The route server found no route here.', 'noroute');
  } catch (err) {
    if (signal?.aborted) throw abortError(signal);
    if (err instanceof RouteError) throw err;
    if (ctl.signal.aborted) throw new RouteError('The route server took too long to answer.', 'busy');
    throw new RouteError('The route server could not be reached. Check your connection.', 'offline');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/** One answer from cache or server. `net.spend` counts every real request and says no when the budget is gone. */
function getPart(req, net, retries) {
  const url = routeUrl(req);
  const hit = cache.get(url);
  if (hit) return Promise.resolve(hit);
  return enqueue(async () => {
    if (cache.has(url)) return cache.get(url);
    for (let attempt = 0; ; attempt++) {
      const pause = Math.max(0, lastEnd + net.pauseMs - Date.now());
      await sleep(Math.max(pause, attempt ? net.retryMs * 2 ** (attempt - 1) : 0), net.signal);
      if (!net.spend()) throw new RouteError('The route server is busy. Try again in a minute.', 'budget');
      try {
        const track = parseTrack(await once(url, net));
        cache.set(url, track);
        if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
        return track;
      } catch (err) {
        const again = err instanceof RouteError && (err.kind === 'busy' ? retries : err.kind === 'offline' ? Math.min(1, retries) : 0);
        if (!again || attempt >= again) throw err;
        net.say?.('The route server is busy, trying again');
      } finally {
        lastEnd = Date.now();
      }
    }
  }, net.signal);
}

/**
 * A whole loop. When the server is busy it stops the request that has been running longest, so a loop that was
 * refused twice is asked again in two halves, which are quicker to work out.
 */
async function getTrack(req, net) {
  const { points } = req, trim = req.keepSpurs ? x => x : trimSpurs;   // on a climb, up and back down the same road is fine
  try {
    return trim(await getPart(req, net, points.length > 3 ? Math.min(1, net.retries) : net.retries));
  } catch (err) {
    if (!(err instanceof RouteError) || err.kind !== 'busy' || points.length <= 3) throw err;
    net.say?.('The route server is busy, asking in smaller parts');
    const mid = Math.floor(points.length / 2);
    const a = await getPart({ ...req, points: points.slice(0, mid + 1) }, net, net.retries);
    const b = await getPart({ ...req, points: points.slice(mid) }, net, net.retries);
    return trim(join(a, b));
  }
}

function join(a, b) {
  const gap = metres(a.pts[a.pts.length - 1], b.pts[0]);
  if (gap > 200) throw new RouteError('The route server found no route here.', 'noroute');
  return gap < 0.5
    ? { pts: [...a.pts, ...b.pts.slice(1)], kinds: [...a.kinds, ...b.kinds] }
    : { pts: [...a.pts, ...b.pts], kinds: [...a.kinds, b.kinds[0], ...b.kinds] };
}

// ---------------------------------------------------------------- judging and describing

function scoreRoute(a, { km, hills, windSpeed }) {
  const off = Math.abs(a.km - km) / km;
  const perKm = a.ascent / a.km;                       // metres of climbing per km
  const hill = hills === 'rolling' ? clamp(1 - Math.abs(perKm - 8) / 8, 0, 1) : clamp(1 - (perKm - 2) / 8, 0, 1);
  const goodSurface = clamp(1 - (a.unpavedKm * 3 + a.riskyKm * 1.5 + a.cobblesKm + a.roughKm + a.stepsKm * 5 + (a.unknownKm - a.riskyKm) * 0.15) / a.km * 4, 0, 1);
  const wind = clamp((a.headOut - a.headHome) / 1.2 + 0.5, 0, 1);
  const windWeight = Number.isFinite(windSpeed) ? clamp((windSpeed - 6) / 20, 0, 1) * 10 : 0;
  const parts = [
    [28, a.calmPct / 100],
    [14, clamp(a.bikePathPct / 60, 0, 1)],
    [12, clamp((a.waterKm ?? 0) / a.km / 0.25, 0, 1)],
    [24, goodSurface],
    [10, clamp(1 - off / 0.16, 0, 1)],
    [10, hill],
    [10, clamp(1 - (a.overlapPct - 3) / 22, 0, 1)],
    [8, clamp(1 - a.mainRoadKm / a.km * 8, 0, 1)],
    [windWeight, wind],
  ];
  const max = parts.reduce((s, p) => s + p[0], 0);
  return Math.round(parts.reduce((s, p) => s + p[0] * p[1], 0) / max * 100);
}

function windText(a, { windDir, windSpeed }) {
  if (!Number.isFinite(windDir) || !Number.isFinite(windSpeed)) return 'No wind data used for this route.';
  if (windSpeed < 8) return 'Hardly any wind, so the direction does not matter.';
  const from = compass(windDir);
  const gain = a.headOut - a.headHome;
  if (gain > 0.35) return `Into the ${from} wind on the way out, wind behind you on the way home.`;
  if (gain > 0.1) return `A bit more ${from} wind against you on the way out than on the way home.`;
  if (gain > -0.1) return `The ${from} wind is about the same out and home.`;
  return `The ${from} wind is against you on the way home.`;
}

const kmText = x => (x < 10 ? round1(x) : Math.round(x)) + ' km';

function warningsFor(a, { km }) {
  const w = [];
  if (Math.abs(a.km - km) / km > TOLERANCE) w.push(`${Math.round(Math.abs(a.km - km))} km ${a.km > km ? 'longer' : 'shorter'} than you asked for.`);
  if (a.unpavedKm >= 0.1) w.push(`${kmText(a.unpavedKm)} is unpaved.`);
  if (a.cobblesKm >= 0.1) w.push(`${kmText(a.cobblesKm)} of cobbles or setts.`);
  if (a.riskyKm >= 0.3) w.push(`${kmText(a.riskyKm)} on tracks or paths with no surface on the map. Could be unpaved.`);
  if (a.unknownPct >= 8 || a.unknownKm - a.riskyKm >= 4) w.push(`The map does not say what the surface is for ${kmText(a.unknownKm)}.`);
  if (a.roughKm >= 0.3) w.push(`${kmText(a.roughKm)} of bad road surface.`);
  if (a.mainRoadKm >= 1) w.push(`${kmText(a.mainRoadKm)} on main roads without a separate bike path.`);
  if (a.overlapPct >= 12) w.push(`${a.overlapPct}% of the ride uses the same road twice.`);
  if (a.stepsKm > 0) w.push('There are steps where you have to carry the bike.');
  if (a.ferryKm > 0) w.push('This route uses a ferry.');
  return w;
}

function whyText(r, all, hills) {
  const best = (f, dir = 1) => all.length > 1 && all.every(o => o === r || (o[f] - r[f]) * dir < 0);
  const water = r.waterKm >= 1 ? ` ${kmText(r.waterKm)} runs along the water.` : '';
  const lead = r.waterKm >= 3 && best('waterKm') ? 'The most along the water' : best('calmPct') ? 'The calmest option'
    : best('bikePathPct') ? 'The most bike path'
      : hills !== 'rolling' && best('ascent', -1) ? 'The flattest option'
        : hills === 'rolling' && best('ascent') ? 'The hilliest option'
          : best('mainRoadKm', -1) ? 'The least main road' : 'A good all-round loop';
  return `${lead}: ${r.calmPct}% on quiet roads or bike paths, ${r.bikePathPct}% on bike paths, ${r.ascent} m of climbing.${water}`;
}

function profileOf(pts, max = 120) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + metres(pts[i - 1], pts[i]) / 1000);
  const total = cum[cum.length - 1], n = Math.min(max, pts.length), out = [];
  for (let k = 0, i = 0; k < n; k++) {
    const d = total * k / (n - 1);
    while (i < pts.length - 2 && cum[i + 1] < d) i++;
    const span = cum[i + 1] - cum[i] || 1;
    out.push([Math.round(d * 100) / 100, round1(pts[i][2] + (pts[i + 1][2] - pts[i][2]) * clamp((d - cum[i]) / span, 0, 1))]);
  }
  return out;
}

function middleDirection(pts) {
  let lat = 0, lon = 0;
  for (const p of pts) { lat += p[0]; lon += p[1]; }
  return bearing(pts[0], [lat / pts.length, lon / pts.length]);
}

function clockwise(pts) {
  let area = 0;
  for (let i = 1; i < pts.length; i++) area += (pts[i][1] - pts[i - 1][1]) * (pts[i][0] + pts[i - 1][0]);
  return area > 0;
}

/** Share of a's road that b also uses. */
function similarity(a, b) {
  const edges = new Set();
  for (let i = 1; i < b.length; i++) { const p = key(b[i - 1]), q = key(b[i]); edges.add(p < q ? p + '|' + q : q + '|' + p); }
  let same = 0, all = 0;
  for (let i = 1; i < a.length; i++) {
    const p = key(a[i - 1]), q = key(a[i]), d = metres(a[i - 1], a[i]);
    all += d;
    if (edges.has(p < q ? p + '|' + q : q + '|' + p)) same += d;
  }
  return all ? same / all : 0;
}

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

// ---------------------------------------------------------------- the search

/**
 * Finds up to `count` loops, best first. See SPEC.md for the shape of a Route.
 * Extra options, mainly for tests: fetch, profile, pauseMs, timeoutMs, retries, retryMs, budgetMs, maxRequests.
 */
export async function makeLoops(options) {
  const { start, hills = 'flat', windDir, windSpeed, count = 3, seed = 1, signal, onProgress, onRoutes } = options;
  const lat = Number(start?.lat), lon = Number(start?.lon);
  if (start?.lat == null || start?.lon == null || !(Math.abs(lat) <= 85) || !(Math.abs(lon) <= 180)) throw new Error('Choose a start point first.');
  if (!(Number(options.km) > 0)) throw new Error('Choose a distance first.');
  if (signal?.aborted) throw abortError(signal);

  const km = clamp(Number(options.km), 10, 160);
  const want = clamp(Math.round(count) || 3, 1, 5);
  const opt = { ...DEFAULTS, ...Object.fromEntries(Object.entries(options).filter(([k, v]) => k in DEFAULTS && v != null)) };
  const maxRequests = options.maxRequests ?? want * 3 + 5;
  const origin = [lat, lon];
  const wind = { dir: Number.isFinite(windDir) ? windDir : NaN };
  const goal = { km, hills, windDir, windSpeed };
  const began = Date.now();
  const profile = options.profile ?? PROFILE;
  const params = options.profile ? {} : profileParams(hills);

  let sent = 0, label = '';
  const planned = want * 2;
  const say = text => { label = text; onProgress?.({ done: Math.min(sent, maxRequests), total: Math.min(maxRequests, Math.max(planned, sent + 1)), text }); };
  const net = {
    ...opt, signal,
    fetch: options.fetch ?? ((...a) => globalThis.fetch(...a)),
    say: text => say(text),
    spend: () => {
      if (sent >= maxRequests || (sent > 0 && Date.now() - began > opt.budgetMs)) return false;
      sent++;
      say(label);
      return true;
    },
  };

  say('Checking where the hills are');
  const heightFetch = options.fetch ? options.heightFetch : (...a) => globalThis.fetch(...a);
  const shapes = await chooseShapes(goal, origin, want + 3, seed, heightFetch, signal);
  if (signal?.aborted) throw abortError(signal);
  const nogos = [], closed = bans(options.closed, origin, km);
  const found = [];
  let detour = 1.28;                 // road distance divided by the length of the outline, learned as we go
  let failure = null, silent = 0;

  const good = () => found.filter(c => c.off <= TOLERANCE && c.a.overlapPct < 25);
  const nice = () => good().filter(c => c.a.mainRoadKm <= c.a.km * 0.05);      // hardly any main road
  for (let i = 0; i < shapes.length && nice().length < want; i++) {
    try {
      say(`Drawing loop ${Math.min(good().length + 1, want)} of ${want}`);
      const best = await searchShape(shapes[i], `Improving loop ${Math.min(good().length + 1, want)} of ${want}`);
      silent = 0;
      if (!found.some(c => similarity(best.track.pts, c.track.pts) > 0.7)) {
        found.push(best);
        if (onRoutes && good().length && good().length < want) onRoutes(present(good()));
      }
    } catch (err) {
      if (signal?.aborted) throw abortError(signal);
      if (!(err instanceof RouteError)) throw err;
      failure = err;
      if (['start', 'budget', 'offline'].includes(err.kind)) break;
      if (err.kind === 'busy' && ++silent >= 2) break;            // no answer for two shapes in a row: give up
    }
  }

  let chosen = nice().length > 1 ? nice() : good();
  if (!chosen.length) chosen = found.sort((x, y) => x.off - y.off).slice(0, 1).filter(c => c.off < 0.35);
  if (!chosen.length) throw failure ?? new Error('No good loop found here. Try another distance or start point.');
  const routes = present(chosen);
  onProgress?.({ done: planned, total: planned, text: routes.length === 1 ? 'Found 1 loop' : `Found ${routes.length} loops` });
  return routes;

  function present(list) {
    const routes = list.map(c => finish(c, goal)).sort((x, y) => y.score - x.score).slice(0, want);
    nameAll(routes);
    for (const r of routes) r.why = whyText(r, routes, hills);
    return routes;
  }

  async function searchShape(shape, improving) {
    let spots = outline(shape).map(([e, n]) => [e * km / detour, n * km / detour]);     // km east and north of the start
    let best = null;
    for (let round = 0; ; round++) {
      let track;
      try {
        const vias = spots.map(([e, n]) => offset(origin, e, n));
        track = await getTrack({ points: [origin, ...vias, origin], profile, params, nogos: [...closed.slice(-60), ...nogos.slice(-40)] }, net);
      } catch (err) {
        if (best && err instanceof RouteError) return best;       // keep the first version when a correction fails
        throw err;
      }
      const a = analyse(track, wind);
      learnClosed(options.blocked, track.pts, origin, closed);
      const cand = { track, a, off: usesClosed(track.pts, closed) ? 9 : Math.abs(a.km - km) / km };    // 9: never good enough to show
      cand.cost = Math.max(0, cand.off - 0.03) * (cand.off > TOLERANCE ? 12 : 3) + a.overlapPct / 100
        + (a.unpavedKm * 8 + a.riskyKm * 4 + a.cobblesKm * 3 + a.mainRoadKm * 4) / a.km;
      cand.cost -= Math.min(0.25, a.waterKm / a.km) * 0.4;       // rather the version along the water
      if (!best || cand.cost < best.cost) best = cand;
      if (!round) detour = clamp(detour * 0.4 + a.km / around(spots) * 0.6, 1, 1.7);

      const fresh = badStretches(track, origin).filter(b => !nogos.some(n => metres([n.lat, n.lon], [b.lat, b.lon]) < 80));
      nogos.push(...fresh);
      const worthFixing = fresh.reduce((sum, b) => sum + b.len, 0) / 1000 > Math.max(0.5, km * 0.03);
      if (round === 2 || (cand.off <= AIM && !worthFixing)) return best;
      if (onRoutes && !found.length && best.off < 0.25 && best.a.overlapPct < 25) onRoutes(present([best]));   // something to look at meanwhile
      spots = resize(spots, track, a.km);
      say(improving);
    }
  }

  /**
   * Via points for the corrected loop. Points that only gave a spur (cut off by now) first move to where the ride really
   * passes, so they are on the network and the new size is worked out from the loop that was ridden, not the one drawn.
   */
  function resize(spots, track, length) {
    const kmPerLon = 111.195 * Math.cos(origin[0] * RAD);
    const settled = spots.map(([e, n]) => {
      const via = offset(origin, e, n);
      let near = null, d = Infinity;
      for (const p of track.pts) { const m = metres(p, via); if (m < d) { d = m; near = p; } }
      return d < 60 ? [e, n] : [(near[1] - origin[1]) * kmPerLon, (near[0] - origin[0]) * 111.195];
    });
    const size = around(settled);
    const f = clamp(km / clamp(length / size, 1.1, 1.7) / size, 0.5, 2);
    return settled.map(([e, n]) => [e * f, n * f]);
  }
}

/**
 * Loops over one of the rider's own climbs, for training on it. The repeats are not in the line, they are in extraKm.
 * climbs: [{name, len, up, steep, pts}]. Each route gets climb: {name, len, up, steep, km}.
 */
export async function makeClimbLoops(options) {
  const { start, km, climbs = [], reps = 6, windDir, windSpeed, count = 3, signal, onProgress, onRoutes } = options;
  const origin = [Number(start.lat), Number(start.lon)], opt = { ...DEFAULTS, ...Object.fromEntries(Object.entries(options).filter(([k, v]) => k in DEFAULTS && v != null)) };
  const wind = { dir: Number.isFinite(windDir) ? windDir : NaN }, began = Date.now(), max = options.maxRequests ?? count * 4;
  let sent = 0, label = '';
  const say = text => { label = text; onProgress?.({ done: Math.min(sent, max), total: max, text }); };
  const net = {
    ...opt, signal, fetch: options.fetch ?? ((...a) => globalThis.fetch(...a)), say,
    spend: () => { if (sent >= max || (sent > 0 && Date.now() - began > opt.budgetMs)) return false; sent++; say(label); return true; },
  };
  const closed = bans(options.closed, origin, km);
  const list = climbs.filter(c => !usesClosed(c.pts, closed) && c.len >= 350 && c.len <= 2500 && c.up >= 25 && c.up / c.len >= .03).map(c => {
    const base = Math.max(8, km - (reps - 1) * 2 * c.len / 1000), straight = (metres(origin, c.pts[0]) + metres(c.pts.at(-1), origin) + c.len) / 1000;
    return { c, base, straight, miss: Math.max(0, straight * 1.25 - base) };
  }).filter(x => x.straight * 1.25 <= x.base * 1.35).sort((x, y) => (x.miss - y.miss) || y.c.up / y.c.len - x.c.up / x.c.len);
  const found = [], nogos = []; let failure = null;
  for (const { c, base } of list) {
    if (found.length >= count) break;
    say('Drawing a loop over ' + c.name);
    const top = c.pts.at(-1), mid = c.pts[c.pts.length >> 1], kmPerLon = 111.195 * Math.cos(origin[0] * RAD);
    const back = [(origin[1] - top[1]) * kmPerLon, (origin[0] - top[0]) * 111.195], d = Math.hypot(...back) || .1;
    const left = base / 1.28 - metres(origin, c.pts[0]) / 1000 - c.len / 1000, wide = clamp(Math.sqrt(Math.max(0, (left / 2) ** 2 - (d / 2) ** 2)), d * .2, d * .9 + 1);
    let best = null;
    for (const side of [1, -1]) {
      const via = offset(top, back[0] / 2 - back[1] / d * wide * side, back[1] / 2 + back[0] / d * wide * side);
      let track;
      try { track = await getTrack({ points: [origin, c.pts[0], mid, top, via, origin], profile: PROFILE, params: profileParams('rolling'), nogos: [...closed.slice(-60), ...nogos.slice(-20)], keepSpurs: true }, net); }
      catch (err) { if (signal?.aborted) throw abortError(signal); if (!(err instanceof RouteError)) throw err; failure = err; if (['start', 'offline', 'budget'].includes(err.kind)) break; continue; }
      learnClosed(options.blocked, track.pts, origin, closed);
      const on = climbsOn(track.pts, [c])[0]; if (!on || usesClosed(track.pts, closed)) continue;
      nogos.push(...badStretches(track, origin).filter(b => b.what === 'surface' && c.pts.every(p => metres(p, [b.lat, b.lon]) > 150) && !nogos.some(n => metres([n.lat, n.lon], [b.lat, b.lon]) < 80)));   // the next try goes around these
      const a = analyse(track, wind), off = Math.abs(a.km - base) / base, cost = off + a.overlapPct / 100 + (a.unpavedKm * 8 + a.riskyKm * 4 + a.cobblesKm * 3 + a.mainRoadKm * 1.5) / a.km;
      if (!best || cost < best.cost) best = { track, a, on, cost, off };
      if (off < .25 && a.unpavedKm + a.riskyKm < .3 && a.overlapPct < 30) break;                 // good enough, leave the free server alone
    }
    if (!best || best.off > .4 || best.a.unpavedKm > .5) { if (failure && ['start', 'offline', 'budget'].includes(failure.kind)) break; continue; }
    const goal = { km: best.a.km, hills: 'rolling', windDir, windSpeed }, r = finish(best, goal);
    found.push({ ...r, name: c.name, climb: { name: c.name, len: c.len, up: c.up, steep: c.steep, km: best.on.km }, extraKm: round1((reps - 1) * 2 * c.len / 1000),
      why: c.name + ' is ' + Math.round(c.len / 10) * 10 + ' m long with ' + c.up + ' m of climbing. ' + r.calmPct + '% of the way there and back is on quiet roads or bike paths.' });
    onRoutes?.([...found]);
  }
  if (!found.length && failure) throw failure;
  return found;
}

function finish({ track, a }, goal) {
  const coords = track.pts.map(p => [p[0], p[1], p[2]]);
  return {
    id: 'loop-' + hash(coords.filter((_, i) => i % 7 === 0).map(key).join(';')),
    name: '', km: round1(a.km), ascent: a.ascent,
    calmPct: a.calmPct, bikePathPct: a.bikePathPct, pavedPct: a.pavedPct,
    unpavedKm: round1(a.unpavedKm), mainRoadKm: round1(a.mainRoadKm), waterKm: round1(a.waterKm),
    cobblesKm: round1(a.cobblesKm), unknownKm: round1(a.unknownKm), overlapPct: a.overlapPct,
    windNote: windText(a, goal), score: scoreRoute(a, goal), warnings: warningsFor(a, goal), why: '',
    coords, profile: profileOf(track.pts),
  };
}

function nameAll(routes) {
  const names = routes.map(r => { const d = compass(middleDirection(r.coords)); return d[0].toUpperCase() + d.slice(1) + ' loop'; });
  routes.forEach((r, i) => {
    r.name = names[i];
    if (names.filter(n => n === names[i]).length > 1) r.name += clockwise(r.coords) ? ', clockwise' : ', anticlockwise';
  });
  const used = new Map();
  for (const r of routes) {
    const n = (used.get(r.name) ?? 0) + 1;
    used.set(r.name, n);
    if (n > 1) r.name += ' ' + n;
  }
}

// ---------------------------------------------------------------- GPX

const xml = s => String(s ?? '').replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export function toGPX(route) {
  const pts = (route?.coords ?? []).filter(c => Number.isFinite(c[0]) && Number.isFinite(c[1]));
  if (!pts.length) throw new Error('This route has no points.');
  const body = pts.map(([la, lo, el]) => `      <trkpt lat="${la.toFixed(6)}" lon="${lo.toFixed(6)}">${Number.isFinite(el) ? `<ele>${el.toFixed(1)}</ele>` : ''}</trkpt>`).join('\n');
  const name = xml(route.name || 'Ride');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Ride app" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata>
    <name>${name}</name>
    <copyright author="OpenStreetMap contributors"><license>https://www.openstreetmap.org/copyright</license></copyright>
  </metadata>
  <trk>
    <name>${name}</name>
    <desc>${xml(`${route.km} km, ${route.ascent} m of climbing. ${route.why ?? ''}`.trim())}</desc>
    <type>cycling</type>
    <trkseg>
${body}
    </trkseg>
  </trk>
</gpx>
`;
}

/** Forgets cached answers. */
export function clearRouteCache() { cache.clear(); }

/** Building blocks, exported for tests only. */
export const internals = { makeShapes, terrainPoints, rankByTerrain, outline, parseTags, classify, parseTrack, trimSpurs, climb, analyse, badStretches, scoreRoute, warningsFor, windText, routeUrl, similarity, metres, bearing, offset, profileOf };

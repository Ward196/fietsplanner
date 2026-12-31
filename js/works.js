// Closed streets and road works in Flanders, from GIPOD, the public register of Digitaal Vlaanderen (open data, no key).
// The register is not complete, so the rider can also mark a closed road (see usesClosed in routes.js).

const API = 'https://geo.api.vlaanderen.be/GIPOD/ogc/features/v1/collections/';
const RAD = Math.PI / 180;
const FLANDERS = [2.5, 50.65, 5.95, 51.52];
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;

/** The area asked for: a box around the start, on a coarse grid so it does not give away the address. */
export function boxAround({ lat, lon }, km) {
  const r = Math.min(35, km * .36 + 3), dy = r / 111.2, dx = dy / Math.cos(lat * RAD), g = .05;
  return [Math.floor((lon - dx) / g) * g, Math.floor((lat - dy) / g) * g, Math.ceil((lon + dx) / g) * g, Math.ceil((lat + dy) / g) * g].map(x => +x.toFixed(2));
}

async function get(collection, filter, box, { signal, fetch: f = (...a) => globalThis.fetch(...a) }) {
  const q = new URLSearchParams({ f: 'application/json', limit: '1000', bbox: box.join(','), 'filter-lang': 'cql2-text', filter });
  const res = await f(API + collection + '/items?' + q, { signal });
  if (!res.ok) throw new Error('Road works: ' + res.status);
  const j = await res.json(); if (!Array.isArray(j.features)) throw new Error('Road works: unexpected answer');
  return j.features;
}

function ringsOf(g) {
  const polys = g?.type === 'MultiPolygon' ? g.coordinates : g?.type === 'Polygon' ? [g.coordinates] : [];
  return polys.map(p => p[0]).filter(r => Array.isArray(r) && r.length > 3).map(ring => {
    const x = ring.map(p => p[0]), y = ring.map(p => p[1]);
    return { ring, box: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)] };
  });
}

/**
 * What is closed around the start between two moments (Date objects).
 * -> [{id, kind, text, until, zones}]. kind: 'shut' nobody can pass, 'bike' only the bike path is closed, 'works' big works, may be closed.
 * Outside Flanders the answer is null: not known.
 */
export async function roadworks({ start, km, from, to, signal, fetch }) {
  const box = boxAround(start, km);
  if (start.lon < FLANDERS[0] || start.lon > FLANDERS[2] || start.lat < FLANDERS[1] || start.lat > FLANDERS[3]) return null;
  const when = (a, b) => `${a} <= TIMESTAMP('${to.toISOString().slice(0, 19)}Z') AND ${b} >= TIMESTAMP('${from.toISOString().slice(0, 19)}Z')`;
  const [closed, digs] = await Promise.all([
    get('HINDERGEVOLG', `(ConsequenceTreeLevel1 LIKE 'Geen doorgang voor fietsers%' OR ConsequenceTreeLevel1 LIKE 'Geen doorgang voor gemotoriseerd%') AND ${when('HindranceStart', 'HindranceEnd')}`, box, { signal, fetch }),
    get('INNAME', `Type = 'Grondwerk' AND Status = 'In uitvoering' AND (PublicDomainOccupancyTypes LIKE '%iolering%' OR PublicDomainOccupancyTypes LIKE '%egen%') AND ${when('Start', 'End')}`, box, { signal, fetch }),
  ]);
  const by = new Map();
  for (const f of closed) {
    const p = f.properties ?? {}, w = by.get(p.HindranceGipodId) ?? { id: 'h' + p.HindranceGipodId, text: String(p.HindranceDescription || p.HindranceOwner || ''), until: p.HindranceEnd, cars: [], bikes: [] };
    (p.ConsequenceTreeLevel0 === 'Fietsers' ? w.bikes : w.cars).push(...ringsOf(f.geometry)); by.set(p.HindranceGipodId, w);
  }
  const out = [];
  for (const { cars, bikes, ...w } of by.values()) if (bikes.length) out.push({ ...w, kind: cars.length ? 'shut' : 'bike', zones: bikes });    // closed for cars only is good news for a cyclist
  for (const f of digs) out.push({ id: 'i' + f.properties?.GipodId, kind: 'works', text: String(f.properties?.Description || ''), until: f.properties?.End, zones: ringsOf(f.geometry) });
  return out.filter(w => w.zones.length).map(w => ({ ...w, text: cap(w.text.replace(/\s+/g, ' ').trim()).slice(0, 140) }));
}

const inside = (x, y, { ring, box }) => {
  if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) return false;
  let c = false;
  for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[k];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) c = !c;
  }
  return c;
};
/** From how many metres inside a zone it counts. Less is a side street that only touches the route. */
const MIN = { shut: 12, bike: 25, works: 120 };

/** Where a route runs through the works: [{...work, km, metres, spots: [{lat, lon}]}], in riding order. Spots lie on the route, about 120 m apart. */
export function worksOn(coords, list) {
  if (!list?.length || coords.length < 2) return [];
  let w = 1e9, s = 1e9, e = -1e9, n = -1e9; for (const [la, lo] of coords) { w = Math.min(w, lo); e = Math.max(e, lo); s = Math.min(s, la); n = Math.max(n, la); }
  const near = list.map(x => ({ x, zones: x.zones.filter(({ box: b }) => b[2] >= w && b[0] <= e && b[3] >= s && b[1] <= n), hit: null })).filter(c => c.zones.length);
  let at = 0;
  for (let i = 1; i < coords.length && near.length; i++) {
    const a = coords[i - 1], b = coords[i], d = Math.hypot((b[1] - a[1]) * Math.cos(a[0] * RAD), b[0] - a[0]) * 111195, k = Math.max(1, Math.ceil(d / 8));
    for (let j = 0; j < k; j++) {
      const f = (j + .5) / k, la = a[0] + (b[0] - a[0]) * f, lo = a[1] + (b[1] - a[1]) * f;
      for (const c of near) if (c.zones.some(z => inside(lo, la, z))) { c.hit ??= { km: (at + d * f) / 1000, metres: 0, pts: [] }; c.hit.metres += d / k; c.hit.pts.push([la, lo]); }
    }
    at += d;
  }
  return near.filter(c => c.hit && c.hit.metres >= MIN[c.x.kind]).map(({ x, hit: { pts, ...hit } }) => {
    const step = Math.max(1, Math.round(pts.length / Math.ceil(hit.metres / 120)));
    const spots = []; for (let i = step >> 1; i < pts.length; i += step) spots.push({ lat: pts[i][0], lon: pts[i][1] });
    return { ...x, ...hit, spots };
  }).sort((p, q) => p.km - q.km);
}

/** The register often has the same works more than once. Keeps one per stretch: the longest one, with the latest end. */
export function sameOnce(found) {
  const out = [];
  for (const h of [...found].sort((a, b) => b.metres - a.metres)) {
    const o = out.find(x => x.kind === h.kind && h.km >= x.km - .1 && h.km + h.metres / 1000 <= x.km + x.metres / 1000 + .1);
    if (!o) out.push({ ...h }); else if (String(h.until) > String(o.until)) o.until = h.until;
  }
  return out.sort((a, b) => a.km - b.km);
}

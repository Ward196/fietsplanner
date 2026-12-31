// Past rides and climbs, read from the rider's own private file. Nothing personal is stored in the app itself.

/** Google encoded polyline -> [[lat, lon], ...] */
export function decode(text) {
  const out = []; let i = 0, lat = 0, lon = 0;
  const next = () => { let r = 0, s = 0, b; do { b = text.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32 && i < text.length); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < text.length) { lat += next(); lon += next(); out.push([lat / 1e5, lon / 1e5]); }
  return out.filter(p => Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180);
}

const RAD = Math.PI / 180;
export function metres(a, b) {
  return Math.hypot((b[1] - a[1]) * Math.cos((a[0] + b[0]) / 2 * RAD), b[0] - a[0]) * RAD * 6371008;
}
/** Calls f(lat, lon, metres) about every `step` metres along a line. */
function walk(line, step, f) {
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], d = metres(a, b), n = Math.max(1, Math.ceil(d / step));
    for (let k = 0; k < n; k++) f(a[0] + (b[0] - a[0]) * (k + .5) / n, a[1] + (b[1] - a[1]) * (k + .5) / n, d / n);
  }
}

const CELL = .0007;                                // about 80 m north to south
const cell = (lat, lon) => Math.round(lat / CELL) + ':' + Math.round(lon / (CELL * 1.6));
/** A lookup of everywhere the rider has been. */
export function knownRoads(lines) {
  const set = new Set();
  for (const l of lines) walk(l, 40, (la, lo) => { for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) set.add(cell(la + y * CELL, lo + x * CELL * 1.6)); });
  return set;
}
/** Percentage of a route that is close to a road ridden before. */
export function familiar(coords, known) {
  if (!known.size) return null;
  let yes = 0, all = 0;
  walk(coords, 60, (la, lo, d) => { all += d; if (known.has(cell(la, lo))) yes += d; });
  return all ? Math.round(yes / all * 100) : 0;
}

/** Climbs that this route really rides up, in the right direction: [{...climb, km}] */
export function climbsOn(coords, climbs) {
  const cum = [0]; for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + metres(coords[i - 1], coords[i]));
  const near = (p, from, to) => { let best = -1, d = 55; for (let i = from; i < coords.length && cum[i] <= to; i++) { const m = metres(coords[i], p); if (m < d) { d = m; best = i; } else if (best >= 0 && m > 200) break; } return best; };
  const out = [];
  for (const c of climbs) for (let from = 0; from < coords.length;) {
    const a = near(c.pts[0], from, Infinity); if (a < 0) break;
    let at = a, ok = true;
    for (const p of c.pts.slice(1)) { at = near(p, at + 1, cum[a] + c.len * 1.6 + 250); if (at < 0) { ok = false; break; } }
    if (ok) { out.push({ ...c, km: cum[a] / 1000, endKm: cum[at] / 1000 }); break; }
    from = a + 1; while (from < coords.length && cum[from] < cum[a] + 300) from++;
  }
  return out.sort((x, y) => x.km - y.km);
}

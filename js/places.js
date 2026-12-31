// Finds streets and house numbers, and the address that belongs to a point on the map.
// Flanders and Brussels come from Geopunt, the official Flemish address register. Everything else comes from Photon (OpenStreetMap).

const GEOPUNT = 'https://geo.api.vlaanderen.be/geolocation/v4/';
const PHOTON = 'https://photon.komoot.io/';
const BOX = '2.3,49.3,7.3,53.7';                   // Belgium and the Netherlands
const TOWN = new Set(['city', 'district', 'locality', 'town', 'village', 'hamlet']);

const get = async (url, signal, doFetch) => {
  const res = await doFetch(url, { signal });
  if (!res.ok) throw new Error('Address search failed: ' + res.status);
  return res.json();
};
const plain = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function fromGeopunt(r) {
  const p = r?.Location, lat = p?.Lat_WGS84, lon = p?.Lon_WGS84;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon, name: r.FormattedAddress, exact: !!r.Housenumber };
}

function fromPhoton(f) {
  const p = f?.properties, [lon, lat] = f?.geometry?.coordinates ?? [];
  if (!p || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const road = p.street ?? (p.type === 'street' ? p.name : ''), first = road ? [road, p.housenumber].filter(Boolean).join(' ') : p.name;
  if (!first) return null;
  const town = [p.postcode, p.city ?? p.county].filter(Boolean).join(' ');
  return { lat, lon, name: [first, first === p.city ? '' : town].filter(Boolean).join(', '), exact: !!p.housenumber, town: TOWN.has(p.type) || p.osm_key === 'place' };
}

/** Suggestions while typing: [{name, exact?, lat?, lon?}]. A suggestion without lat/lon still has to go through locate(). */
export async function suggest(q, { signal, fetch: f = (...a) => globalThis.fetch(...a) } = {}) {
  const text = encodeURIComponent(q.trim());
  const [flemish, rest] = await Promise.allSettled([
    get(`${GEOPUNT}Suggestion?q=${text}&c=6`, signal, f).then(j => (j.SuggestionResult ?? []).map(name => ({ name: String(name), exact: /\d/.test(String(name).split(',')[0]) }))),
    get(`${PHOTON}api/?q=${text}&limit=6&bbox=${BOX}`, signal, f).then(j => (j.features ?? []).map(fromPhoton).filter(Boolean)),
  ]);
  if (flemish.status === 'rejected' && rest.status === 'rejected') throw flemish.reason;
  const a = flemish.value ?? [], b = (rest.value ?? []).filter(p => !a.length || p.town), seen = new Set();
  const wanted = plain(q);
  return [...a, ...b].filter(p => { const k = plain(p.name); return !seen.has(k) && seen.add(k); })
    .sort((x, y) => plain(y.name.split(',')[0]).startsWith(wanted) - plain(x.name.split(',')[0]).startsWith(wanted)).slice(0, 7);
}

/** Turns a suggestion into a point. */
export async function locate(name, { signal, fetch: f = (...a) => globalThis.fetch(...a) } = {}) {
  const j = await get(`${GEOPUNT}Location?q=${encodeURIComponent(name)}&c=1`, signal, f);
  return fromGeopunt(j.LocationResult?.[0]);
}

/** The nearest address to a point, or null. */
export async function addressAt(lat, lon, { signal, fetch: f = (...a) => globalThis.fetch(...a) } = {}) {
  const at = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  try { const a = fromGeopunt((await get(`${GEOPUNT}Location?latlon=${at}&c=1`, signal, f)).LocationResult?.[0]); if (a) return a.name; } catch { /* try the other one */ }
  try { return fromPhoton((await get(`${PHOTON}reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`, signal, f)).features?.[0])?.name ?? null; } catch { return null; }
}

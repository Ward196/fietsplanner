import test from 'node:test'; import assert from 'node:assert/strict';
import { suggest, locate, addressAt } from '../js/places.js';
import { decode, knownRoads, familiar, climbsOn, metres } from '../js/history.js';
const reply = map => async url => { const k = Object.keys(map).find(k => url.includes(k)); if (!k || map[k] === 'fail') throw new TypeError('offline'); return { ok: true, json: async () => map[k] }; };
const loc = (n, no) => ({ LocationResult: [{ FormattedAddress: n, Housenumber: no, Location: { Lat_WGS84: 50.88, Lon_WGS84: 4.7 } }] });
const ph = (props, c = [4.7, 50.88]) => ({ properties: props, geometry: { coordinates: c } });
test('suggestions put the official streets first and add towns', async () => {
  const l = await suggest('Bondgenotenlaan 20', { fetch: reply({ Suggestion: { SuggestionResult: ['Bondgenotenlaan 20, 3000 Leuven'] }, photon: { features: [ph({ type: 'house', street: 'Bondgenotenlaan', housenumber: '20', postcode: '3000', city: 'Leuven' }), ph({ type: 'city', name: 'Leuven' })] } }) });
  assert.deepEqual(l.map(p => [p.name, p.exact]), [['Bondgenotenlaan 20, 3000 Leuven', true], ['Leuven', false]]);
});
test('outside Flanders streets come from Photon', async () => {
  const l = await suggest('Rue Neuve', { fetch: reply({ Suggestion: { SuggestionResult: [] }, photon: { features: [ph({ type: 'street', name: 'Rue Neuve', postcode: '4000', city: 'Liège' })] } }) });
  assert.equal(l[0].name, 'Rue Neuve, 4000 Liège'); assert.equal(l[0].lat, 50.88);
});
test('one broken service is fine, two is an error', async () => {
  assert.equal((await suggest('Leuven', { fetch: reply({ Suggestion: 'fail', photon: { features: [ph({ type: 'city', name: 'Leuven' })] } }) })).length, 1);
  await assert.rejects(suggest('Leuven', { fetch: reply({}) }));
});
test('locate and reverse lookup', async () => {
  assert.deepEqual(await locate('x', { fetch: reply({ Location: loc('X 1, Leuven', '1') }) }), { lat: 50.88, lon: 4.7, name: 'X 1, Leuven', exact: true });
  assert.equal(await locate('x', { fetch: reply({ Location: { LocationResult: [] } }) }), null);
  assert.equal(await addressAt(50.88, 4.7, { fetch: reply({ geolocation: 'fail', photon: { features: [ph({ street: 'Kerkstraat', housenumber: '3', city: 'Hasselt', type: 'house' })] } }) }), 'Kerkstraat 3, Hasselt');
  assert.equal(await addressAt(50.88, 4.7, { fetch: reply({}) }), null);
});
test('decode reads the example from the format description', () => assert.deepEqual(decode('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]));
const line = (a, b, n = 50) => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
test('familiar counts only roads close to past rides', () => {
  const A = [50.88, 4.7], B = [50.92, 4.7], C = [50.92, 4.66], k = knownRoads([[A, B]]);
  assert.equal(familiar(line(A, B), k), 100); assert.ok(familiar(line(C, [50.88, 4.66]), k) === 0);
  const half = familiar([...line(A, B), ...line(B, [50.96, 4.7])], k); assert.ok(half > 45 && half < 56, String(half)); assert.equal(familiar(line(A, B), new Set()), null);
});
test('a climb counts only when ridden up', () => {
  const pts = [[50.9, 4.7], [50.902, 4.7], [50.904, 4.7]], climb = { name: 'Test', len: 450, steep: 10, pts }, road = line([50.88, 4.7], [50.92, 4.7], 200);
  const on = climbsOn(road, [climb]); assert.equal(on.length, 1); assert.ok(Math.abs(on[0].km - metres([50.88, 4.7], pts[0]) / 1000) < .1);
  assert.equal(climbsOn([...road].reverse(), [climb]).length, 0); assert.equal(climbsOn(line([50.88, 4.71], [50.92, 4.71], 200), [climb]).length, 0);
  assert.equal(climbsOn([...[...road].reverse(), ...road], [climb]).length, 1);
});

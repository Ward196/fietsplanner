import test from 'node:test';
import assert from 'node:assert/strict';
import { steps, summary, placeBlocks, corners, CLIMBS } from '../js/training.js';
import { fuelPlan, DRINKS, GELS } from '../js/fuel.js';
import { makeClimbLoops } from '../js/routes.js';
import { allWeeks } from '../js/plan.js';
import { water } from '../js/kit.js';

const T = { kind: 'ride', intensity: 'tempo', min: 60, km: 25 }, C = { ...T, intensity: 'threshold' };
const sum = l => l.reduce((a, x) => a + x.min, 0);

test('every ride in the plan becomes steps that add up, with watts in order', () => {
  for (const w of allWeeks()) for (const s of w.sessions) {
    const l = steps(s, { ftp: 200 });
    assert.ok(Math.abs(sum(l) - s.min) <= 5, `${s.id} ${sum(l)} ${s.min}`);
    for (const x of l) { assert.ok(x.min > 0); if (s.kind === 'ride') assert.ok(x.watts[0] < x.watts[1]); else assert.equal(x.watts, null); }
  }
});
test('tempo: two blocks at 76 to 90 percent, climbs: six times at 95 to 105 percent', () => {
  const t = steps(T, { ftp: 200 }).filter(x => x.hard), c = steps(C, { ftp: 200, climb: { up: 28, len: 500, km: 8 } }).filter(x => x.hard);
  assert.equal(t.length, 2); assert.deepEqual(t[0].watts, [150, 180]); assert.equal(c.length, CLIMBS); assert.deepEqual(c[0].watts, [190, 210]);
  assert.deepEqual(summary(steps(T)).map(x => x.name), ['Warm-up', 'Blocks', 'Easy in between', 'Ride home easy']);
});
test('a shorter ride drops blocks instead of running over', () => { const l = steps({ ...T, min: 36, km: 15 }); assert.ok(sum(l) <= 41); assert.equal(l.filter(x => x.hard).length, 1); });
test('blocks move to the part without corners', () => {
  const p = [[50.88, 4.7]]; for (let i = 0; i < 40; i++) p.push(i % 2 ? [p.at(-1)[0], p.at(-1)[1] + .0028] : [p.at(-1)[0] + .0018, p.at(-1)[1]]); // 8 km of corners
  p.push([p.at(-1)[0] + .16, p.at(-1)[1]]);                                                                                                // then straight on
  assert.ok(corners(p).length > 25); const b = placeBlocks(p, T); assert.ok(b.shift >= 4); assert.equal(b.turns, 0);
});
test('fuel: close to the goal, never stronger than the label', () => {
  for (const drink of [null, ...Object.values(DRINKS)]) for (const gel of [null, ...Object.values(GELS)]) for (const min of [60, 110, 180, 235, 335]) for (const temp of [2, 15, 28]) {
    const d = water({ durationMin: min, temp, feels: temp, intensity: 'easy', bottles: [500, 750] }), f = fuelPlan({ durationMin: min, carbsG: d.carbsG, fill: d.fill, refillMl: d.refillMl, drink, gel });
    if (!d.carbsG) { assert.equal(f.carbs, 0); continue; }
    if (drink) assert.ok(f.first * drink.carbs / drink.parts / d.fill[0].ml <= drink.carbs / drink.ml * 1.05);
    assert.ok(Math.abs(f.carbs + f.food - d.carbsG) <= 40, `${drink?.name} ${gel?.name} ${min} ${temp}: ${f.carbs}+${f.food} for ${d.carbsG}`);
    assert.ok(f.gels.every((m, i) => m > 0 && m < min && (!i || m > f.gels[i - 1])));
  }
});
test('climb loops go over the climb and leave room for the repeats', async () => {
  const start = { lat: 50.88, lon: 4.7 }, climb = { name: 'Hill', len: 600, up: 36, steep: 9, pts: [[50.85, 4.7], [50.8475, 4.702], [50.845, 4.704]] };
  const urls = [], fetch = async url => { urls.push(url); const pts = new URL(url).searchParams.get('lonlats').split('|').map(p => p.split(',').map(Number)), line = [], rows = [['Longitude', 'Latitude', 'Distance', 'WayTags']];
    for (let i = 1; i < pts.length; i++) for (let k = i > 1 ? 1 : 0; k <= 30; k++) { const q = [0, 1].map(j => +(pts[i - 1][j] + (pts[i][j] - pts[i - 1][j]) * k / 30).toFixed(6)); line.push([...q, 30]); rows.push([String(Math.round(q[0] * 1e6)), String(Math.round(q[1] * 1e6)), '1', 'highway=unclassified surface=asphalt']); }
    return new Response(JSON.stringify({ features: [{ properties: { messages: rows }, geometry: { coordinates: line } }] })); };
  const r = await makeClimbLoops({ start, km: 27, climbs: [climb, { ...climb, name: 'Too flat', up: 10 }], windDir: 270, windSpeed: 10, fetch, pauseMs: 0 });
  assert.equal(r.length, 1); assert.equal(r[0].climb.name, 'Hill'); assert.equal(r[0].extraKm, 6); assert.ok(r[0].climb.km > 2 && r[0].climb.km < r[0].km); assert.ok(urls.length <= 2);
});

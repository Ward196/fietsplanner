import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG, recommend, water } from '../js/kit.js';

const TYPES = new Set(CATALOG.map((c) => c.type));
const SLOTS = ['head', 'eyes', 'neck', 'base', 'jersey', 'outer', 'hands', 'legs', 'feet', 'extras'];
const own = (...types) => types.map((type, i) => ({ id: `${type}-${i}`, type, name: `My ${type}` }));
const everything = own(...TYPES);
const sky = (temp, feels, more = {}) => ({
  temp, feels, feelsMin: feels - 1, rainProb: 5, rainMm: 0, wind: 15, gust: 25, windDir: 220, code: 3, uv: 1, ...more,
});
const RAIN = { rainProb: 85, rainMm: 3, code: 63 };
const worn = (r) => r.wear.filter((w) => w.item).map((w) => w.item.type);
const ideal = (r) => r.wear.map((w) => w.idealType);
const lacks = (r) => r.missing.map((m) => m.type);
const has = (list, ...types) => types.some((t) => list.includes(t));

test('catalog entries are complete and unique', () => {
  assert.ok(CATALOG.length >= 45);
  assert.equal(TYPES.size, CATALOG.length);
  for (const c of CATALOG) {
    assert.ok(SLOTS.includes(c.slot), c.type);
    assert.ok(c.label && c.group && c.hint);
    assert.ok(c.warmth >= 1 && c.warmth <= 5);
    for (const k of ['rain', 'wind']) assert.ok(c[k] >= 0 && c[k] <= 3);
  }
});

test('never recommends something the user does not own, whatever the weather', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 1500; i++) {
    const wardrobe = everything.filter(() => rnd() < 0.3).map((g) => ({ ...g, warmth: rnd() < 0.3 ? 1 + Math.floor(rnd() * 5) : undefined }));
    const temp = Math.round(rnd() * 45 - 10);
    const r = recommend({
      wardrobe, weather: sky(temp, temp - rnd() * 6, { rainProb: rnd() * 100, rainMm: rnd() * 4, code: Math.floor(rnd() * 4), uv: rnd() * 8, wind: rnd() * 45 }),
      durationMin: 30 + rnd() * 270, coldness: Math.floor(rnd() * 3) - 1, activity: rnd() < 0.3 ? 'run' : 'ride', dark: rnd() < 0.2,
      intensity: ['easy', 'tempo', 'threshold'][Math.floor(rnd() * 3)],
    });
    const used = [...r.wear, ...r.pack].filter((e) => e.item).map((e) => e.item);
    for (const item of used) assert.ok(wardrobe.includes(item), 'owned');
    assert.equal(new Set(used).size, used.length, 'no garment used twice');
    for (const e of [...r.wear, ...r.pack]) {
      assert.ok(TYPES.has(e.idealType));
      assert.ok(e.why && !/undefined|NaN|-0°/.test(e.why), e.why);
    }
    for (const w of r.wear) assert.ok(SLOTS.includes(w.slot));
    for (const m of r.missing) assert.ok(m.label && m.why);
    assert.equal(new Set(lacks(r)).size, r.missing.length);
    assert.ok(r.note);
  }
});

test('freezing: full winter kit with hands, feet and ears covered', () => {
  const r = recommend({ wardrobe: everything, weather: sky(0, -5), durationMin: 120 });
  assert.ok(has(worn(r), 'winter-jacket', 'softshell'));
  for (const t of ['base-thermal', 'bib-tights-thermal', 'gloves-winter', 'helmet']) assert.ok(worn(r).includes(t), t);
  assert.ok(has(worn(r), 'overshoes-winter', 'winter-shoes'));
  assert.ok(has(worn(r), 'skull-cap', 'balaclava'));
  assert.deepEqual(r.missing, []);
});

test('freezing with only summer kit: honest about it, hands and feet first', () => {
  const r = recommend({ wardrobe: own('jersey-ss', 'bib-shorts', 'gloves-fingerless', 'socks-summer', 'helmet'), weather: sky(0, -5) });
  assert.equal(lacks(r)[0], 'gloves-winter');
  for (const t of ['overshoes-winter', 'skull-cap', 'bib-tights-thermal']) assert.ok(lacks(r).includes(t), t);
  assert.match(r.note, /too light/);
});

test('5 degrees and dry: warm, windproof, no rain jacket', () => {
  const r = recommend({ wardrobe: everything, weather: sky(5, 1) });
  assert.ok(has(worn(r), 'softshell', 'wind-jacket', 'gilet', 'winter-jacket'));
  assert.ok(!worn(r).includes('rain-jacket'));
  assert.ok(has(worn(r), 'gloves-winter', 'gloves-windproof'));
  assert.ok(has(worn(r), 'headband', 'skull-cap'));
  assert.ok(has(worn(r), 'bib-tights', 'bib-tights-thermal'));
  assert.deepEqual(r.missing, []);
});

test('rain: jacket worn when it will rain, packed when it might, listed when not owned', () => {
  const wet = recommend({ wardrobe: everything, weather: sky(7, 3, RAIN), durationMin: 120 });
  assert.ok(worn(wet).includes('rain-jacket'));
  assert.ok(has(worn(wet), 'gloves-winter', 'gloves-rain'));
  assert.ok(has(worn(wet), 'overshoes-rain', 'overshoes-winter', 'winter-shoes', 'socks-waterproof'));
  const maybe = recommend({ wardrobe: everything, weather: sky(10, 7, { rainProb: 40, rainMm: 0.2 }) });
  assert.ok(!worn(maybe).includes('rain-jacket'));
  assert.ok(maybe.pack.some((p) => p.item?.type === 'rain-jacket'));
  const none = recommend({ wardrobe: everything.filter((i) => i.type !== 'rain-jacket'), weather: sky(7, 3, RAIN) });
  assert.ok(lacks(none).includes('rain-jacket'));
});

test('28 degrees: summer kit only, sunscreen, no nagging about winter clothes', () => {
  const r = recommend({ wardrobe: everything, weather: sky(28, 29, { uv: 7, code: 0 }) });
  for (const t of ['jersey-ss', 'bib-shorts', 'glasses-dark']) assert.ok(worn(r).includes(t), t);
  for (const slot of ['outer', 'neck', 'head']) assert.ok(!r.wear.some((w) => w.slot === slot), slot);
  assert.match(r.note, /sunscreen/i);
  const winterOnly = recommend({ wardrobe: own('jersey-thermal', 'bib-tights-thermal', 'helmet'), weather: sky(28, 29) });
  assert.deepEqual(lacks(winterOnly).sort(), ['bib-shorts', 'jersey-ss']);
});

test('arm and leg warmers stand in for long sleeves and tights', () => {
  const wardrobe = own('jersey-ss', 'arm-warmers', 'bib-shorts', 'leg-warmers', 'gilet', 'base-ss', 'gloves-thin', 'socks-merino', 'toe-covers', 'helmet', 'headband');
  const r = recommend({ wardrobe, weather: sky(11, 9) });
  for (const t of ['jersey-ss', 'arm-warmers', 'bib-shorts', 'leg-warmers']) assert.ok(worn(r).includes(t), t);
  assert.ok(!has(lacks(r), 'jersey-ls', 'bib-tights'));
});

test('empty wardrobe still gives an ideal outfit', () => {
  const cold = recommend({ wardrobe: [], weather: sky(4, 0) });
  assert.ok(cold.wear.every((w) => w.item === null));
  for (const slot of ['base', 'jersey', 'outer', 'legs', 'hands', 'feet', 'head', 'extras']) assert.ok(cold.wear.some((w) => w.slot === slot), slot);
  assert.match(cold.note, /empty/);
  const warm = recommend({ wardrobe: [], weather: sky(28, 29) });
  assert.ok(ideal(warm).includes('jersey-ss') && ideal(warm).includes('bib-shorts'));
  assert.ok(warm.missing.length <= 4);
  assert.doesNotThrow(() => recommend());
});

test('coldness and warmth ratings change the outfit', () => {
  const at = (coldness) => ideal(recommend({ wardrobe: [], weather: sky(8, 6), coldness }));
  assert.ok(at(1).includes('gloves-winter'));
  assert.ok(!at(-1).includes('gloves-winter'));
  const weak = own('gloves-winter').map((g) => ({ ...g, warmth: 1 }));
  assert.ok(lacks(recommend({ wardrobe: weak, weather: sky(0, -5) })).includes('gloves-winter'));
});

test('runs dress lighter than rides and need no helmet', () => {
  const run = recommend({ wardrobe: everything, weather: sky(5, 1), activity: 'run', durationMin: 30 });
  assert.ok(!worn(run).includes('helmet'));
  assert.ok(worn(run).includes('run-tights') && worn(run).includes('run-ls'));
  assert.ok(!has(worn(run), 'softshell', 'winter-jacket', 'overshoes-winter', 'gloves-winter'));
  const mild = recommend({ wardrobe: everything, weather: sky(14, 13), activity: 'run', durationMin: 30 });
  assert.ok(worn(mild).includes('run-tee') && worn(mild).includes('run-shorts'));
});

test('helmet on every ride, lights when dark', () => {
  for (const t of [-2, 8, 25]) assert.ok(ideal(recommend({ wardrobe: [], weather: sky(t, t) })).includes('helmet'));
  assert.ok(lacks(recommend({ wardrobe: [], weather: sky(8, 5), dark: true })).includes('lights'));
});

test('water: bottles plus refill always add up, and no bottle is overfilled', () => {
  for (const durationMin of [20, 45, 75, 130, 185, 300, 420]) {
    for (const temp of [-3, 5, 12, 20, 28, 35]) {
      for (const bottles of [[500], [500, 750], [750, 750], [350], []]) {
        for (const intensity of ['easy', 'tempo', 'threshold']) {
          for (const activity of ['ride', 'run']) {
            const w = water({ durationMin, temp, feels: temp - 2, intensity, bottles, activity, weightKg: 80 });
            assert.equal(w.fill.reduce((a, f) => a + f.ml, 0) + w.refillMl, w.totalMl);
            const sizes = [...bottles].sort((a, b) => b - a);
            assert.ok(w.fill.length <= sizes.length);
            const fills = w.fill.map((f) => f.ml).sort((a, b) => b - a);
            fills.forEach((ml, i) => assert.ok(ml > 0 && ml <= sizes[i]));
            assert.ok(w.perHourMl <= 900 && w.refillMl >= 0 && w.note);
            assert.ok(w.carbsPerHourG <= 90);
            if (w.totalMl && durationMin >= 75) assert.ok(Math.abs(w.totalMl - (w.perHourMl * durationMin) / 60) <= 200);
            if (w.refillAtMin !== null) assert.ok(w.refillMl > 0 && w.refillAtMin < durationMin);
          }
        }
      }
    }
  }
});

test('water: modest in the cold, more in the heat, carbs only on longer rides', () => {
  const winter = water({ durationMin: 75, temp: 5, feels: 1, bottles: [500, 750] });
  assert.ok(winter.totalMl <= 500 && winter.fill.length === 1 && winter.carbsG === 0);
  const summer = water({ durationMin: 270, temp: 28, feels: 29, bottles: [500, 750] });
  assert.ok(summer.perHourMl >= 700 && summer.refillMl > 0 && summer.refillAtMin > 0);
  assert.ok(summer.carbsPerHourG >= 45);
  assert.match(summer.note, /thirst/i);
  assert.match(summer.note, /Refill/);
  assert.equal(water({ durationMin: 30, temp: 5, activity: 'run' }).totalMl, 0);
});

test('no arm warmers under a jacket with long sleeves, and a base layer first', () => {
  const wardrobe = ['base-ss', 'jersey-ss', 'arm-warmers', 'softshell', 'gilet', 'bib-tights'].map((type, i) => ({ id: String(i), type, name: type }));
  for (let temp = -2; temp <= 16; temp++) for (const wind of [8, 28]) {
    const w = recommend({ wardrobe, weather: { temp, feels: temp - 3, feelsMin: temp - 4, rainProb: 0, rainMm: 0, wind, gust: wind + 8, code: 2, uv: 1 }, durationMin: 105 }).wear.filter(x => x.item).map(x => x.item.type);
    if (w.includes('softshell')) { assert.ok(!w.includes('arm-warmers'), temp + ' ' + w); assert.ok(w.includes('base-ss'), temp + ' ' + w); }
    if (temp >= 10) assert.ok(!(w.includes('softshell') && w.includes('jersey-ss')), temp + ' ' + w);
  }
});

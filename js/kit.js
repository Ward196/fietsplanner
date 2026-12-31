// What to wear and how much to drink.
//
// Clothing: the weather becomes one "dressing temperature" (see dressingTemp). Every body part has a
// warmth target at that temperature, every garment adds some warmth ("clo", an informal scale used only
// here), and we search all combinations of OWNED garments for the closest match. So arm warmers plus a
// short sleeve jersey compete fairly with a long sleeve jersey. If the best owned combination is clearly
// too cold, too hot or not weatherproof, we add the smallest number of ideal garments that would fix it
// and report those as missing.

// type, slot, label, group, warmth 1-5, rain 0-3, wind 0-3, hint, use ('ride'|'run'|'both'), clo
const ROWS = [
  ['base-mesh', 'base', 'Mesh base layer', 'Base layers', 1, 0, 0, 'Sleeveless and very thin, for warm days', 'both', 0.4],
  ['base-ss', 'base', 'Short sleeve base layer', 'Base layers', 2, 0, 0, 'Thin, for spring and autumn', 'both', 0.7],
  ['base-ls', 'base', 'Thin long sleeve base layer', 'Base layers', 3, 0, 0, 'Light merino or synthetic', 'both', 1.4],
  ['base-thermal', 'base', 'Thermal base layer', 'Base layers', 4, 0, 0, 'Thick, long sleeves, for winter', 'both', 2],

  ['jersey-ss', 'jersey', 'Short sleeve jersey', 'Jerseys', 1, 0, 0, 'Normal summer jersey', 'ride', 1],
  ['jersey-ls', 'jersey', 'Long sleeve jersey', 'Jerseys', 3, 0, 0, 'Light, without fleece inside', 'ride', 2],
  ['jersey-thermal', 'jersey', 'Thermal jersey', 'Jerseys', 4, 0, 1, 'Long sleeves with a fleece inside', 'ride', 3.3],
  ['arm-warmers', 'jersey', 'Arm warmers', 'Jerseys', 2, 0, 0, 'Turn a short sleeve jersey into a long one', 'ride', 0.9],

  ['gilet', 'outer', 'Gilet', 'Jackets', 2, 0, 2, 'Windproof vest without sleeves', 'both', 1],
  ['wind-jacket', 'outer', 'Wind jacket', 'Jackets', 2, 1, 3, 'Thin, folds into a pocket', 'both', 1.2],
  ['softshell', 'outer', 'Softshell jacket', 'Jackets', 4, 1, 3, 'Warm and windproof, handles light drizzle', 'ride', 2.5],
  ['winter-jacket', 'outer', 'Winter jacket', 'Jackets', 5, 1, 3, 'Thick jacket for days around freezing', 'ride', 3.5],
  ['rain-jacket', 'outer', 'Rain jacket', 'Jackets', 2, 3, 3, 'Waterproof hardshell', 'both', 1.2],

  ['bib-shorts', 'legs', 'Bib shorts', 'Legs', 1, 0, 0, 'Normal cycling shorts', 'ride', 1],
  ['bib-shorts-thermal', 'legs', 'Thermal bib shorts', 'Legs', 2, 0, 0, 'Shorts with a fleece inside', 'ride', 1.6],
  ['knee-warmers', 'legs', 'Knee warmers', 'Legs', 2, 0, 0, 'For cool mornings', 'ride', 0.7],
  ['leg-warmers', 'legs', 'Leg warmers', 'Legs', 3, 0, 0, 'Turn shorts into long tights', 'ride', 1.4],
  ['bib-tights', 'legs', 'Bib tights', 'Legs', 3, 0, 0, 'Long tights, light fleece', 'ride', 3],
  ['bib-tights-thermal', 'legs', 'Winter bib tights', 'Legs', 5, 1, 2, 'Thick, often windproof at the front', 'ride', 4.2],

  ['gloves-fingerless', 'hands', 'Fingerless gloves', 'Gloves', 1, 0, 0, 'Summer gloves', 'ride', 0.8],
  ['gloves-liner', 'hands', 'Liner gloves', 'Gloves', 2, 0, 0, 'Very thin, worn alone or under winter gloves', 'both', 1],
  ['gloves-thin', 'hands', 'Thin long finger gloves', 'Gloves', 2, 0, 0, 'Light gloves without lining', 'both', 1.9],
  ['gloves-windproof', 'hands', 'Windproof gloves', 'Gloves', 3, 1, 3, 'Medium gloves for cool days', 'both', 3],
  ['gloves-winter', 'hands', 'Winter gloves', 'Gloves', 5, 2, 3, 'Thick, padded and water resistant', 'both', 4.2],
  ['gloves-rain', 'hands', 'Neoprene or waterproof gloves', 'Gloves', 3, 3, 3, 'Stay warm when soaked', 'ride', 3.2],

  ['socks-summer', 'feet', 'Thin socks', 'Feet', 1, 0, 0, 'Summer or running socks', 'both', 0.9],
  ['socks-merino', 'feet', 'Merino socks', 'Feet', 3, 0, 0, 'Medium wool socks', 'both', 1.7],
  ['socks-winter', 'feet', 'Winter socks', 'Feet', 4, 0, 0, 'Thick and high', 'both', 2.6],
  ['socks-waterproof', 'feet', 'Waterproof socks', 'Feet', 4, 3, 3, 'Socks with a waterproof layer', 'both', 2.4],
  ['toe-covers', 'feet', 'Toe covers', 'Feet', 2, 1, 2, 'Cover only the front of the shoe', 'ride', 0.8],
  ['overshoes-light', 'feet', 'Light overshoes', 'Feet', 2, 1, 2, 'Thin stretch covers against the wind', 'ride', 1.2],
  ['overshoes-rain', 'feet', 'Rain overshoes', 'Feet', 2, 3, 3, 'Waterproof, little warmth', 'ride', 1.5],
  ['overshoes-winter', 'feet', 'Winter overshoes', 'Feet', 5, 2, 3, 'Thick neoprene or fleece', 'ride', 2.4],
  ['winter-shoes', 'feet', 'Winter cycling shoes', 'Feet', 5, 2, 3, 'Insulated shoes, no overshoes needed', 'ride', 2.8],

  ['cap', 'head', 'Cycling cap', 'Head and neck', 1, 1, 0, 'The peak keeps rain and low sun out of your eyes', 'ride', 0.8],
  ['headband', 'head', 'Headband', 'Head and neck', 3, 0, 2, 'Covers the ears', 'both', 2],
  ['skull-cap', 'head', 'Skull cap', 'Head and neck', 4, 0, 2, 'Thin hat under the helmet, covers the ears', 'both', 3],
  ['balaclava', 'head', 'Balaclava', 'Head and neck', 5, 0, 2, 'Covers head, ears and neck', 'ride', 4.4],
  ['buff', 'neck', 'Buff', 'Head and neck', 2, 0, 1, 'Thin tube scarf', 'both', 1.4],
  ['buff-thermal', 'neck', 'Winter buff', 'Head and neck', 4, 0, 2, 'Tube scarf with a fleece inside', 'both', 2.6],

  ['glasses-clear', 'eyes', 'Clear glasses', 'Glasses', 1, 1, 3, 'For dull days, rain and dusk', 'both', 0],
  ['glasses-dark', 'eyes', 'Sunglasses', 'Glasses', 1, 0, 3, 'For bright sun', 'both', 0],
  ['glasses-photochromic', 'eyes', 'Photochromic glasses', 'Glasses', 1, 1, 3, 'Turn darker in the sun', 'both', 0],

  ['helmet', 'extras', 'Helmet', 'Safety', 1, 0, 0, 'On every ride', 'ride', 0],
  ['lights', 'extras', 'Front and rear lights', 'Safety', 1, 2, 0, 'Also useful by day when it is dull', 'ride', 0],
  ['hi-vis', 'extras', 'Reflective vest', 'Safety', 1, 0, 0, 'Helps drivers see you', 'both', 0],

  ['run-tee', 'jersey', 'Running T-shirt', 'Running', 1, 0, 0, 'Short sleeves', 'run', 1],
  ['run-ls', 'jersey', 'Long sleeve running top', 'Running', 3, 0, 0, 'Light long sleeves', 'run', 2],
  ['run-jacket', 'outer', 'Running jacket', 'Running', 2, 1, 3, 'Thin and windproof', 'run', 1.2],
  ['run-shorts', 'legs', 'Running shorts', 'Running', 1, 0, 0, 'For mild and warm days', 'run', 1],
  ['run-tights', 'legs', 'Running tights', 'Running', 3, 0, 0, 'Long tights', 'run', 2.5],
  ['run-tights-thermal', 'legs', 'Winter running tights', 'Running', 4, 0, 1, 'With a fleece inside', 'run', 3.6],
];

const CLO = {};
export const CATALOG = ROWS.map(([type, slot, label, group, warmth, rain, wind, hint, use, clo]) => {
  CLO[type] = clo;
  return { type, slot, label, group, warmth, rain, wind, hint, use };
});
const BY_TYPE = new Map(CATALOG.map((c) => [c.type, c]));

const num = (v, fallback) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : fallback);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const degrees = (t) => `${Math.round(t) || 0}°`; // '|| 0' avoids "-0"

// Straight-line interpolation through [x, y] points sorted by x.
function lerp(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x0, y0] = points[i - 1];
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return points.at(-1)[1];
}

// Standard wind chill (°C, km/h), used for what the airflow of riding does to bare skin.
function windChill(temp, kmh) {
  if (temp > 10 || kmh < 5) return temp; // the formula is only valid up to 10 °C
  const v = kmh ** 0.16;
  return Math.min(temp, 13.12 + 0.6215 * temp - 11.37 * v + 0.3965 * temp * v);
}

// Air temperature in calm-ish weather that needs the same clothes as today. The warmth targets below
// already include the airflow of an easy ride, so runs, which have far less airflow, get 9 degrees extra.
function readWeather({ weather, intensity, durationMin, coldness, activity, dark }) {
  const w = weather ?? {};
  const temp = num(w.temp, num(w.feels, 10));
  const feels = num(w.feels, temp);
  const feelsMin = Math.min(feels, num(w.feelsMin, feels));
  const wind = Math.max(0, num(w.wind, 10));
  const rainProb = num(w.rainProb, 0);
  const rainMm = num(w.rainMm, 0);
  const code = num(w.code, 2);
  const run = activity === 'run';
  const duration = Math.max(0, num(durationMin, 90));
  const effort = { tempo: 1.5, threshold: 2.5 }[intensity] ?? 0;
  const speed = { tempo: 27, threshold: 29 }[intensity] ?? 24;

  const wet = (rainProb >= 60 && rainMm >= 0.5) || (rainProb >= 40 && rainMm >= 2);
  let T = (temp + 0.6 * feels + 0.4 * feelsMin + 2) / 2; // feels-like runs about 2 below air on a normal day
  T += effort - 3 * clamp(num(coldness, 0), -1, 1);
  if (wet) T -= 1;
  if (duration > 150) T -= 1;
  if (run) T += 9;

  return {
    T, temp, feels, feelsMin, wind, rainProb, rainMm, code, run, wet, duration, uv: num(w.uv, 0), dark: !!dark,
    skin: windChill(Math.min(temp, feels + 2), speed + 0.3 * wind),
    rainRisk: wet || rainProb >= 30 || rainMm >= 0.3,
    fog: code === 45 || code === 48,
  };
}

// Little extras that never deserve a place on the missing list.
const MINOR = new Set(['base-mesh', 'gloves-fingerless', 'socks-summer']);

/* ---------- warmth targets, ideal outfits and rules per body part ---------- */

const TARGETS = {
  torso: [[-6, 9.8], [0, 8], [4, 6.4], [8, 4.9], [12, 3.5], [16, 2.4], [20, 1.5], [24, 1]],
  legs: [[-5, 5], [0, 4.3], [5, 3.3], [10, 2.5], [15, 1.8], [19, 1.1], [24, 1]],
  hands: [[-6, 5.6], [-2, 5], [2, 4.3], [6, 3.4], [10, 2.4], [14, 1.4], [17, 0.8], [22, 0.5]],
  feet: [[-5, 5.8], [0, 5], [4, 4.1], [8, 3.1], [12, 2.1], [16, 1.2], [20, 0.9]],
  head: [[-5, 4.4], [0, 3.7], [4, 3], [8, 2], [12, 1], [15, 0.2], [18, 0]],
  neck: [[-4, 3], [0, 2.4], [5, 1.6], [9, 1], [13, 0.2], [16, 0]],
};

function idealFor(part, c) {
  const { T, wet, run } = c;
  switch (part) {
    case 'torso': {
      if (run) {
        if (T >= 19) return ['run-tee'];
        if (T >= 14.5) return ['run-ls'];
        if (T >= 10) return ['run-ls', 'run-jacket'];
        return [T >= 4 ? 'base-ls' : 'base-thermal', 'run-ls', 'run-jacket'];
      }
      let set;
      if (T >= 21) set = ['jersey-ss'];
      else if (T >= 17) set = ['base-mesh', 'jersey-ss'];
      else if (T >= 14) set = ['base-ss', 'jersey-ss', 'arm-warmers'];
      else if (T >= 10) set = ['base-ss', 'jersey-ls', 'gilet'];
      else if (T >= 6) set = ['base-ls', 'jersey-thermal', 'gilet'];
      else if (T >= 2) set = ['base-thermal', wet ? 'jersey-thermal' : 'jersey-ls', 'softshell'];
      else set = ['base-thermal', 'jersey-thermal', 'winter-jacket'];
      if (wet && T < 18) set = [...set.filter((t) => BY_TYPE.get(t).slot !== 'outer'), 'rain-jacket'];
      return set;
    }
    case 'legs':
      if (run) return [T >= 18 ? 'run-shorts' : T >= 6 ? 'run-tights' : 'run-tights-thermal'];
      if (T >= 18) return ['bib-shorts'];
      if (T >= 14) return ['bib-shorts', 'knee-warmers'];
      if (T >= 10) return ['bib-shorts', 'leg-warmers'];
      return [T >= 5 ? 'bib-tights' : 'bib-tights-thermal'];
    case 'hands':
      if (run) return [T >= 9 ? 'gloves-thin' : 'gloves-windproof'];
      if (T >= 16) return ['gloves-fingerless'];
      if (wet && T >= 5 && T < 12) return ['gloves-rain'];
      if (T >= 11) return ['gloves-thin'];
      if (T >= 5) return ['gloves-windproof'];
      return T >= 0 ? ['gloves-winter'] : ['gloves-winter', 'gloves-liner'];
    case 'feet':
      if (run) return [T >= 12 ? 'socks-summer' : 'socks-merino'];
      if (wet && T >= 8 && T < 14) return ['socks-merino', 'overshoes-rain'];
      if (T >= 16) return ['socks-summer'];
      if (T >= 12) return ['socks-merino'];
      if (T >= 8) return ['socks-merino', 'toe-covers'];
      return [T >= 3 ? 'socks-merino' : 'socks-winter', 'overshoes-winter'];
    case 'head':
      if (T >= 10) return [run ? 'headband' : 'cap'];
      if (T >= 5) return ['headband'];
      return [T >= -2 || run ? 'skull-cap' : 'balaclava'];
    default: // neck
      return [T >= 1 ? 'buff' : 'buff-thermal'];
  }
}

// Which garments can fill each role. Roles are combined freely, subject to `allowed` in PARTS.
const ROLES = {
  torso: {
    ride: {
      base: ['base-mesh', 'base-ss', 'base-ls', 'base-thermal'],
      jersey: ['jersey-ss', 'jersey-ls', 'jersey-thermal'],
      arms: ['arm-warmers'],
      outer: ['gilet', 'wind-jacket', 'softshell', 'winter-jacket', 'rain-jacket'],
    },
    run: {
      base: ['base-mesh', 'base-ss', 'base-ls', 'base-thermal'],
      jersey: ['run-tee', 'run-ls', 'base-ls', 'base-thermal'],
      outer: ['run-jacket', 'wind-jacket', 'gilet', 'rain-jacket'],
    },
  },
  legs: {
    ride: { main: ['bib-shorts', 'bib-shorts-thermal', 'bib-tights', 'bib-tights-thermal'], add: ['knee-warmers', 'leg-warmers'] },
    run: { main: ['run-shorts', 'run-tights', 'run-tights-thermal'] },
  },
  hands: {
    ride: { main: ['gloves-fingerless', 'gloves-thin', 'gloves-windproof', 'gloves-winter', 'gloves-rain'], add: ['gloves-liner'] },
    run: { main: ['gloves-thin', 'gloves-windproof', 'gloves-winter'], add: ['gloves-liner'] },
  },
  feet: {
    ride: {
      main: ['socks-summer', 'socks-merino', 'socks-winter', 'socks-waterproof'],
      add: ['toe-covers', 'overshoes-light', 'overshoes-rain', 'overshoes-winter', 'winter-shoes'],
    },
    run: { main: ['socks-summer', 'socks-merino', 'socks-winter', 'socks-waterproof'] },
  },
  head: { ride: { main: ['cap', 'headband', 'skull-cap', 'balaclava'] }, run: { main: ['headband', 'skull-cap'] } },
  neck: { ride: { main: ['buff', 'buff-thermal'] }, run: { main: ['buff', 'buff-thermal'] } },
};

const rainOf = (p) => (p ? p.cat.rain : 0);
const windOf = (p) => (p ? p.cat.wind : 0);
const sleeved = (p) => ['softshell', 'winter-jacket'].includes(p?.cat.type); // warm jackets with long sleeves

const PARTS = {
  torso: {
    under: () => 0.9,
    over: (c) => (c.T >= 18 ? 0.9 : 1.8),
    allowed: (s, c) => {
      if (s.outer && c.T >= 18 && !c.wet) return false;      // no jacket on a warm dry day, however small the wardrobe
      if (s.arms && (s.jersey?.cat.type !== 'jersey-ss' || sleeved(s.outer))) return false; // the jacket already covers your arms
      if (s.base && s.jersey && s.base.item && s.base.item === s.jersey.item) return false;
      return !!s.jersey || (s.base && sleeved(s.outer));
    },
    // Weather protection that warmth alone cannot replace.
    exposed: (s, c) => {
      const outerRain = rainOf(s.outer);
      if (c.run) return c.wet && c.T < 13 && outerRain < 1 ? 0.5 : 0;
      let bad = 0;
      if (c.wet && c.T < 18 && outerRain < 2) bad += outerRain === 1 ? 0.8 : 1.5;
      if ((c.T < 7 || (c.T < 13 && c.wind >= 25)) && Math.max(windOf(s.outer), windOf(s.jersey)) < 2) bad += 0.5;
      return bad;
    },
    // Next to the skin comes a base layer, and a warm jacket is worn as the jersey unless it is really cold.
    fuss: (s, c) => (sleeved(s.outer) ? (s.base ? 0 : 1) + (s.jersey && c.T >= 6 ? 1 : 0) : 0) + (!c.rainRisk && s.outer?.cat.type === 'rain-jacket' ? 0.8 : 0),
  },
  legs: {
    under: () => 1.1,
    over: (c) => (c.T >= 18 ? 0.9 : 1.8),
    allowed: (s) => !!s.main && (!s.add || s.main.cat.type.startsWith('bib-shorts')),
  },
  hands: {
    under: (c) => (c.T < 12 ? 0.7 : 0.9),
    over: () => 1.8,
    allowed: (s, c) => (c.run && c.T >= 16 ? !s.main && !s.add // bare hands
      : !(s.add && (c.T >= 16 || s.main?.cat.type === 'gloves-fingerless'))),
    exposed: (s, c) => (c.wet && !c.run && c.T < 12 ? [0.4, 0.2, 0, 0][rainOf(s.main)] : 0),
  },
  feet: {
    under: (c) => (c.run ? 9 : 0.8), // shoes and moving feet do the work on a run
    over: () => 2,
    allowed: (s) => !!s.main,
    exposed: (s, c) => (c.wet && !c.run && c.T < 14 && Math.max(rainOf(s.main), rainOf(s.add)) < 2 ? 0.4 : 0),
    fuss: (s, c) => (!c.wet && [s.main, s.add].some((p) => p?.cat.rain === 3) ? 0.4 : 0),
  },
  head: { under: () => 0.8, over: () => 1.5, allowed: () => true },
  neck: { under: () => 0.8, over: () => 1.5, allowed: () => true },
};

const NEEDED = 0.25; // a shortfall smaller than this is not worth buying or mentioning anything for

function* combinations(roleNames, pool) {
  if (!roleNames.length) { yield {}; return; }
  const [role, ...rest] = roleNames;
  for (const others of combinations(rest, pool)) {
    yield { [role]: null, ...others };
    for (const piece of pool[role]) yield { [role]: piece, ...others };
  }
}

function bestCombination(part, pool, c) {
  const rules = PARTS[part];
  const target = lerp(TARGETS[part], c.T);
  const usual = idealFor(part, c);
  let best = null;
  for (const set of combinations(Object.keys(pool), pool)) {
    if (!rules.allowed(set, c)) continue;
    const pieces = Object.values(set).filter(Boolean);
    const clo = pieces.reduce((sum, p) => sum + p.clo, 0);
    const under = Math.max(0, target - clo);
    const over = Math.max(0, clo - target);
    const cold = Math.max(0, under - rules.under(c)) + (rules.exposed?.(set, c) ?? 0);
    const bad = cold + Math.max(0, over - rules.over(c));
    const cost = bad * 5 + under * 2 + over * 1.2 + pieces.length * 0.08 + (rules.fuss?.(set, c) ?? 0)
      - 0.4 * new Set(pieces.map((p) => p.cat.type).filter((t) => usual.includes(t))).size; // prefer the usual choice when close
    if (!best || cost < best.cost - 1e-9) best = { set, pieces, cold, bad, cost, under, over };
  }
  return best;
}

function dress(part, wardrobe, c) {
  const roles = ROLES[part][c.run ? 'run' : 'ride'];
  const pool = {};
  for (const [role, types] of Object.entries(roles)) {
    pool[role] = wardrobe.filter((p) => types.includes(p.cat.type)).map((p) => ({ ...p, role }));
  }
  const owned = bestCombination(part, pool, c);
  const ideal = idealFor(part, c);
  const roleOf = (type) => (c.run && part === 'torso' && type.startsWith('base-') ? 'base' : Object.keys(roles).find((r) => roles[r].includes(type)));
  const wanted = ideal.map((type) => ({ item: null, cat: BY_TYPE.get(type), clo: CLO[type], role: roleOf(type) }));

  let needed = [];
  if (!owned) {
    const nothing = Object.values(pool).every((list) => !list.length);
    needed = nothing ? wanted : completeWith(part, pool, wanted, null, c);
  } else if (owned.bad >= NEEDED) {
    needed = completeWith(part, pool, wanted, owned, c);
  }
  return { part, owned, needed, wanted, roles: Object.keys(roles) };
}

// Adds ideal garments one by one, best improvement first, until the outfit is good enough.
function completeWith(part, pool, wanted, start, c) {
  const extended = Object.fromEntries(Object.entries(pool).map(([r, list]) => [r, [...list]]));
  const added = [];
  let current = start;
  let left = wanted.filter((w) => !extended[w.role].some((p) => p.cat.type === w.cat.type && p.clo >= w.clo));
  while (left.length && (!current || current.bad >= NEEDED)) {
    let pick = null;
    for (const w of left) {
      extended[w.role].push(w);
      const result = bestCombination(part, extended, c);
      extended[w.role].pop();
      if (result && (!pick || result.cost < pick.result.cost)) pick = { w, result };
    }
    if (!pick || (current && current.bad - pick.result.bad < NEEDED)) break;
    extended[pick.w.role].push(pick.w);
    added.push(pick.w);
    left = left.filter((w) => w !== pick.w);
    current = pick.result;
  }
  // Something bought early may have been overtaken by a later pick.
  return current ? added.filter((w) => current.pieces.includes(w)) : added;
}

/* ---------- plain reasons ---------- */

function reason(type, c, layered = true) {
  const air = degrees(c.temp);
  const skin = degrees(c.skin);
  const chilled = !c.run && c.skin < c.temp - 1.5;
  switch (type) {
    case 'base-mesh': return 'Keeps sweat off your skin.';
    case 'base-ss': return 'Keeps your chest dry and a touch warmer.';
    case 'base-ls': return `A light warm layer for ${air}.`;
    case 'base-thermal': return `Warm layer on your skin for ${air}.`;
    case 'jersey-ss': return layered ? 'The start of your layers.' : `Enough at ${air}.`;
    case 'jersey-ls': return `Covers your arms at ${air}.`;
    case 'jersey-thermal': return `Fleece keeps your body warm at ${air}.`;
    case 'arm-warmers': return 'With a short sleeve jersey they do the job of long sleeves, and you can pull them down.';
    case 'gilet': return 'Stops the wind on your chest and opens easily when you warm up.';
    case 'wind-jacket': return 'Stops the wind without much bulk.';
    case 'softshell': return `Keeps out the cold wind at ${air}.`;
    case 'winter-jacket': return `Thick and windproof, right for ${air}.`;
    case 'rain-jacket': return c.wet ? 'Rain is likely, and wet clothes cool you fast.' : 'The wind and showers stay out.';
    case 'run-jacket': return 'Keeps wind and light rain off while you run.';
    case 'run-tee': return `Enough for running at ${air}, you warm up fast.`;
    case 'run-ls': return `Long sleeves suit running at ${air}.`;
    case 'bib-shorts': case 'bib-shorts-thermal':
      return layered ? 'The base for your knee or leg warmers.' : c.T >= 17 ? `Bare legs are fine at ${air}.` : `Warm enough at ${air}.`;
    case 'knee-warmers': return `Keep your knees warm at ${air}.`;
    case 'leg-warmers': return 'With shorts they do the job of long tights.';
    case 'bib-tights': return `Long tights keep your knees warm at ${air}.`;
    case 'bib-tights-thermal': return `Thick tights for ${air}, cold knees get sore.`;
    case 'run-shorts': return `Warm enough for shorts while running at ${air}.`;
    case 'run-tights': return `Long tights keep your legs warm at ${air}.`;
    case 'run-tights-thermal': return `Fleece tights for ${air}.`;
    case 'gloves-fingerless': return 'Grip and padding.';
    case 'gloves-liner': return 'Extra warmth on your fingers.';
    case 'gloves-rain': return 'Wet hands get cold first, these stay warm when soaked.';
    case 'gloves-thin': case 'gloves-windproof': case 'gloves-winter':
      return chilled ? `At riding speed ${air} feels like ${skin} on your hands.` : `Hands cool down first at ${air}.`;
    case 'socks-summer': return c.T >= 12 ? 'Thin socks are enough.' : 'Fine once your shoes are covered.';
    case 'socks-merino': return 'Wool stays warm, even when damp.';
    case 'socks-winter': return c.run ? `Warm feet at ${air}.` : 'Your feet hardly move, so they get cold early.';
    case 'socks-waterproof': return c.wet ? 'Keep your feet dry in the rain.' : 'Warm and windproof.';
    case 'toe-covers': return 'Stop cold air coming through the front of your shoes.';
    case 'overshoes-light': return 'Stop the wind coming through your shoes.';
    case 'overshoes-rain': return 'Keep the rain out of your shoes.';
    case 'overshoes-winter': case 'winter-shoes':
      return chilled ? `Cold wind goes straight through road shoes, it feels like ${skin} at speed.` : 'Keep your feet warm.';
    case 'cap': return c.wet ? 'The peak keeps rain out of your eyes.' : 'A thin layer under your helmet.';
    case 'headband': return `Covers your ears at ${air}.`;
    case 'skull-cap': case 'balaclava': return c.run ? `Covers your ears and head at ${air}.` : 'Covers your ears and head, helmet vents let the cold in.';
    case 'buff': case 'buff-thermal': return 'Closes the gap at your neck, and you can pull it over your nose.';
    default: return '';
  }
}

const mid = (label) => label.charAt(0).toLowerCase() + label.slice(1);
// Used in "X would be better", so plural names need no article.
const phrase = (cat) => (/(s|legs)$/.test(cat.label) && !/less$/.test(cat.label) ? mid(cat.label) : `a ${mid(cat.label)}`);

function chooseGlasses(wardrobe, c) {
  const sunny = !c.dark && !c.wet && (c.code <= 1 || (c.code === 2 && c.uv >= 3));
  const idealType = sunny ? 'glasses-dark' : 'glasses-clear';
  const order = sunny ? ['glasses-dark', 'glasses-photochromic', 'glasses-clear'] : ['glasses-clear', 'glasses-photochromic'];
  const item = order.map((t) => wardrobe.find((p) => p.cat.type === t)).find(Boolean);
  if (c.run) return item && sunny && c.uv >= 3 && item.cat.type !== 'glasses-clear' ? { item: item.item, idealType, why: 'Bright sun.' } : null;
  const why = sunny ? 'The sun is out, and glasses keep wind and insects away.'
    : c.wet ? 'Keep spray and rain out of your eyes.'
      : c.T < 10 ? 'Cold wind makes your eyes water.' : 'Keep wind and insects out of your eyes.';
  if (item) {
    const poor = sunny && item.cat.type === 'glasses-clear';
    return { item: item.item, idealType, why: poor ? 'No tint, but they do keep the wind out.' : why };
  }
  return c.T < 10 || c.wet || c.uv >= 3 ? { item: null, idealType, why } : null;
}

/* ---------- public: clothing ---------- */

// coldness: 1 = feels the cold easily, 0 = normal, -1 = always warm.
// In `wear`, idealType equals the item's own type when it suits the day. When it differs, the item is the
// closest thing owned and `why` says what falls short. item:null means nothing owned fills that place.
// A slot can hold several entries, for example a jersey and arm warmers.
export function recommend({ wardrobe = [], weather = {}, intensity = 'easy', durationMin = 90, coldness = 0, activity = 'ride', dark = false } = {}) {
  const c = readWeather({ weather, intensity, durationMin, coldness, activity, dark });
  const pieces = (wardrobe ?? []).filter((item) => item && BY_TYPE.has(item.type)).map((item) => {
    const cat = BY_TYPE.get(item.type);
    const warmth = clamp(num(item.warmth, cat.warmth), 1, 5);
    return { item, cat, clo: CLO[item.type] * (1 + 0.18 * (warmth - cat.warmth)) };
  }).map((p) => ({ ...p, clo: Math.max(p.clo, CLO[p.cat.type] * 0.4) }));

  const wear = [];
  const missing = [];
  const pack = [];
  const lacking = (type, why) => {
    if (!missing.some((m) => m.type === type)) missing.push({ type, label: BY_TYPE.get(type).label, why });
  };

  const parts = Object.keys(PARTS).map((part) => dress(part, pieces, c));
  for (const { part, owned, needed, roles } of parts) {
    const shown = [...(owned?.pieces ?? []), ...needed];
    const why = (cat) => reason(cat.type, c, shown.some((p) => (part === 'legs' ? p.role === 'add' : ['arms', 'outer'].includes(p.role))));
    for (const role of roles) {
      const piece = owned?.set[role];
      const need = needed.find((n) => n.role === role);
      if (piece) {
        let text = why(piece.cat);
        if (need) {
          const problem = need.clo > piece.clo ? `a bit thin for ${degrees(c.temp)}`
            : c.wet && need.cat.rain > piece.cat.rain ? 'not made for rain' : `too warm for ${degrees(c.temp)}`;
          const better = need.cat.type === piece.cat.type ? 'Something warmer' : phrase(need.cat).replace(/^./, (l) => l.toUpperCase());
          text = `The closest you own, but ${problem}. ${better} would be better.`;
        }
        wear.push({ slot: piece.cat.slot, item: piece.item, idealType: need ? need.cat.type : piece.cat.type, why: text });
      } else if (need) {
        wear.push({ slot: need.cat.slot, item: null, idealType: need.cat.type, why: why(need.cat) });
      }
      if (need && !MINOR.has(need.cat.type)) lacking(need.cat.type, why(need.cat));
    }
  }

  const eyes = chooseGlasses(pieces, c);
  if (eyes) {
    wear.push({ slot: 'eyes', ...eyes });
    if (!eyes.item) lacking(eyes.idealType, eyes.why);
  }

  const find = (...types) => types.map((t) => pieces.find((p) => p.cat.type === t && !wear.some((w) => w.item === p.item))).find(Boolean);
  const wearing = (type) => wear.some((w) => w.item?.type === type);

  if (!c.run) {
    const helmet = find('helmet');
    const why = helmet ? 'Always, also on short rides.' : 'Always wear one. Add yours to your list.';
    wear.push({ slot: 'extras', item: helmet?.item ?? null, idealType: 'helmet', why });
    if (!helmet) lacking('helmet', why);

    const mustBeSeen = c.dark || c.fog;
    const lights = find('lights');
    if (mustBeSeen || (lights && (c.wet || c.code >= 3))) {
      const seen = c.dark ? 'You will ride in poor light.' : c.fog ? 'Fog makes you hard to see.' : 'Drivers see you sooner on a dull day.';
      wear.push({ slot: 'extras', item: lights?.item ?? null, idealType: 'lights', why: seen });
      if (!lights) lacking('lights', seen);
    }
  }
  if (c.dark || c.fog) {
    const vest = find('hi-vis');
    const seen = 'Makes you easier to see.';
    if (vest || c.run) wear.push({ slot: 'extras', item: vest?.item ?? null, idealType: 'hi-vis', why: seen });
    if (!vest && c.run) lacking('hi-vis', seen);
  }

  // Things for the pockets. Runs are short enough to go without.
  const outerWorn = wear.some((w) => w.slot === 'outer' && w.item);
  if (!c.run) {
    if (c.rainRisk && !wearing('rain-jacket') && !wear.some((w) => !w.item && w.idealType === 'rain-jacket')) {
      const jacket = find('rain-jacket', 'wind-jacket');
      const matters = c.wet || c.rainProb >= 40 || c.rainMm >= 0.5;
      const real = jacket?.cat.type === 'rain-jacket';
      const chance = c.rainProb > 0 ? `${Math.round(c.rainProb)}% chance of rain.` : 'A shower is possible.';
      if (jacket || matters) {
        pack.push({ item: jacket?.item ?? null, idealType: 'rain-jacket', why: jacket && !real ? `${chance} Only good for a light shower.` : chance });
      }
      if (matters && !real) lacking('rain-jacket', chance);
    }
    const chilly = c.feels - c.feelsMin >= 3 || (c.duration >= 90 && c.T >= 10 && c.T < 20);
    if (chilly && !outerWorn && !pack.some((p) => p.item)) {
      const layer = find('gilet', 'wind-jacket');
      if (layer) pack.push({ item: layer.item, idealType: layer.cat.type, why: 'For the cooler part of the ride and for stops.' });
    }
    if (wearing('jersey-ss') && !wearing('arm-warmers') && !wearing('softshell') && !wearing('winter-jacket') && c.T < 20) {
      const arms = find('arm-warmers');
      if (arms) pack.push({ item: arms.item, idealType: 'arm-warmers', why: 'In case it feels cooler than expected.' });
    }
    if (c.wet && c.T < 12 && c.duration >= 90) {
      const spare = pieces.filter((p) => ['gloves-winter', 'gloves-windproof', 'gloves-rain', 'gloves-thin'].includes(p.cat.type)
        && !wear.some((w) => w.item === p.item)).sort((a, b) => b.clo - a.clo)[0];
      if (spare) pack.push({ item: spare.item, idealType: spare.cat.type, why: 'A dry pair for when the first gets soaked.' });
    }
  }

  // Most important first: in the cold that is hands, feet and ears.
  const order = c.T < 10
    ? ['extras', 'hands', 'feet', 'head', 'outer', 'legs', 'jersey', 'base', 'neck', 'eyes']
    : ['extras', 'jersey', 'legs', 'outer', 'base', 'hands', 'feet', 'head', 'neck', 'eyes'];
  const rank = (m) => order.indexOf(BY_TYPE.get(m.type).slot);
  missing.sort((a, b) => rank(a) - rank(b));

  return { wear, pack, missing, note: clothingNote(pieces, parts, c) };
}

function clothingNote(pieces, parts, c) {
  if (!pieces.length) return 'Your wardrobe is empty, so this is the ideal outfit for the day. Add your clothes to see what you can use.';
  const notes = [];
  const names = { torso: 'body', legs: 'legs', hands: 'hands', feet: 'feet', head: 'ears' };
  const cold = parts.filter((p) => names[p.part] && p.owned && p.owned.cold >= 0.8).map((p) => names[p.part]);
  if (cold.length && c.T < 14) {
    const list = cold.length > 1 ? `${cold.slice(0, -1).join(', ')} and ${cold.at(-1)}` : cold[0];
    notes.push(c.T < 6 ? `What you own is too light for your ${list} today, so keep it short or pick a milder day.`
      : `With what you own, your ${list} may get cold.`);
  }
  if (c.wet && c.temp < 10) notes.push('Rain and cold together chill you fast, so stay close to home.');
  if (c.run && c.temp < 15) notes.push('You should feel slightly cold for the first 10 minutes of the run.');
  else if (!notes.length && c.T < 12) notes.push('You should feel slightly cool for the first 10 minutes. If you start warm, you wear too much.');
  if (c.uv >= 3) notes.push('Put on sunscreen.');
  return notes.slice(0, 2).join(' ') || 'Easy weather to dress for.';
}

/* ---------- public: water ---------- */

// Need per hour for a 75 kg rider at easy effort. Starting point: ACSM/AND/DC (2016) and ACSM (2007),
// 0.4-0.8 L/h for most athletes, less when it is cool and the pace is easy. Below 10 °C we go a little
// under 0.4 on purpose: sweat loss is small there. Drinking to thirst comes first (Wilderness Medical
// Society guideline on exercise-associated hyponatremia, 2019 update).
const DRINK = [[0, 330], [5, 370], [10, 430], [15, 500], [20, 580], [25, 690], [30, 800]];

// Carbohydrate, g per hour: 30-60 for 1 to 2.5 hours, up to 90 beyond that (ACSM 2016). Easy rides sit low.
function carbsPerHour(durationMin, intensity) {
  const hard = intensity === 'tempo' || intensity === 'threshold';
  if (durationMin < (hard ? 75 : 90)) return 0;
  if (durationMin <= 150) return hard ? 45 : 30;
  if (durationMin <= 240) return hard ? 60 : 45;
  return hard ? 75 : 60;
}

const round = (v, step) => Math.round(v / step) * step;
const litres = (ml) => `${(ml / 1000).toFixed(2).replace(/0$/, '')} L`;

function hoursText(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} h${m ? ` ${m}` : ''}` : `${m} min`;
}

// carbsG is the total for the session; carbsPerHourG is the hourly amount. totalMl always equals the sum
// of fill plus refillMl. refillAtMin says when the bottles run low (null when no refill is needed).
export function water({ durationMin = 60, temp, feels, intensity = 'easy', weightKg, bottles = [500, 500], activity = 'ride' } = {}) {
  const duration = Math.max(0, num(durationMin, 60));
  const air = num(temp, num(feels, 15));
  const heat = air >= 20 ? Math.max(air, num(feels, air)) : air; // humid heat counts, wind chill does not
  const effort = { tempo: 1.12, threshold: 1.2 }[intensity] ?? 1;
  const perHour = clamp(lerp(DRINK, heat) * effort * clamp(num(weightKg, 75) / 75, 0.8, 1.25), 300, 900);
  const carbsPerHourG = carbsPerHour(duration, intensity);
  const carbsG = round((carbsPerHourG * duration) / 60, 5);
  const run = activity === 'run';

  if (!duration || (run && duration <= 60 && heat < 22)) {
    return {
      totalMl: 0, perHourMl: 0, fill: [], refillMl: 0, refillAtMin: null, carbsG: 0, carbsPerHourG: 0,
      note: duration ? 'No bottle needed on a run this short. Drink a glass of water before and after.' : '',
    };
  }

  const sizes = (Array.isArray(bottles) ? bottles : [bottles]).map((b) => num(b, 0)).filter((b) => b >= 100).sort((a, b) => b - a);
  const need = Math.max(250, round((perHour * duration) / 60, 50));
  const capacity = sizes.reduce((a, b) => a + b, 0);

  // Take the smallest single bottle that holds everything, otherwise fill from the largest down.
  const amounts = [];
  const single = sizes.filter((s) => s >= need).at(-1);
  if (single) {
    amounts.push(need);
  } else {
    let left = need;
    for (const size of sizes) {
      if (left < 100) break; // not worth carrying another bottle for a few sips
      const ml = Math.min(size, Math.max(left, Math.min(200, size)));
      amounts.push(ml);
      left -= ml;
    }
  }
  const carried = amounts.reduce((a, b) => a + b, 0);
  let refillMl = Math.max(0, need - carried);
  if (capacity && refillMl % capacity < 150) refillMl -= refillMl % capacity; // a few sips are not worth a stop
  const totalMl = carried + refillMl;

  const salty = duration > 120 && heat >= 20;
  const drinkMix = carbsPerHourG >= 45 || (carbsPerHourG && heat >= 20);
  const plain = salty ? 'Water with an electrolyte tablet' : air <= 5 ? 'Lukewarm water' : 'Water';
  const fill = amounts.map((ml, i) => {
    const grams = round(ml * 0.06, 5); // 6% keeps it easy on the stomach
    return { ml, what: i === 0 && drinkMix ? `Sports drink with ${grams} g carbs` : plain };
  });

  const notes = [];
  let refillAtMin = null;
  if (refillMl) {
    if (!capacity) {
      notes.push('Add your bottles to see how to fill them.');
    } else {
      const lasts = (carried / perHour) * 60;
      refillAtMin = Math.max(15, Math.floor((lasts * 0.9) / 15) * 15);
      const stops = Math.ceil(refillMl / capacity);
      notes.push(`Refill ${litres(refillMl)} on the way${stops > 1 ? ` in ${stops} stops` : ''}, the first time after about ${hoursText(refillAtMin)}.`);
    }
  }
  if (carbsPerHourG) notes.push(`Eat or drink about ${carbsPerHourG} g of carbs per hour.`);
  if (air < 10) notes.push('You sweat less in the cold, so take small sips and don’t force the bottle empty.');
  else if (heat >= 25) notes.push('Drink when you feel thirsty and stop before your stomach feels full. Far more than that can be dangerous.');
  else notes.push('Let thirst guide you and don’t drink far beyond it.');

  return { totalMl, perHourMl: round(perHour, 10), fill, refillMl, refillAtMin, carbsG, carbsPerHourG, note: notes.join(' ') };
}

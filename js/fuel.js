// What to put in the bottles and pockets. Numbers per portion come from the makers' product pages and shops.
export const DRINKS = {
  '6d': { name: '6d Ultra Drink', list: '6d Ultra Drink (also unflavoured)', carbs: 90, ml: 500, salt: 400, parts: 3, part: 'scoop' },
  maurten: { name: 'Maurten Drink Mix 320', list: 'Maurten Drink Mix 320 (unflavoured)', carbs: 80, ml: 500, salt: 245, parts: 1, part: 'sachet' },
};
export const GELS = {
  '6d': { name: '6d Ultra Gel', list: '6d Ultra Gel', carbs: 45, salt: 200, tip: 'Cherry and Blackcurrant have 75 mg of caffeine, so keep those for the end.' },
  maurten: { name: 'Maurten Gel 100', list: 'Maurten Gel 100 (unflavoured)', carbs: 25, salt: null },
  pf30: { name: 'Precision PF 30', list: 'Precision PF 30 Original (unflavoured)', carbs: 30, salt: 0 },
};

/** carbsG, fill and refillMl come from water() in kit.js. -> {first, spare, gels:[minutes], carbs, salt|null, food} */
export function fuelPlan({ durationMin, carbsG, fill = [], refillMl = 0, drink = null, gel = null }) {
  const none = { first: 0, spare: 0, gels: [], carbs: 0, salt: 0, food: 0 };
  if (!(carbsG > 0)) return none;
  let rest = carbsG, first = 0, spare = 0;
  if (drink) {
    const unit = drink.carbs / drink.parts;
    const fits = Math.floor((fill[0]?.ml || 0) * drink.carbs / drink.ml / unit + .1);      // never stronger than the maker says
    first = Math.min(fits, Math.max(1, Math.round(rest / unit))); rest -= first * unit;
    if (refillMl >= 300 && rest >= unit) { spare = Math.min(drink.parts, Math.floor(rest / unit)); rest -= spare * unit; }
  }
  const n = gel ? Math.max(0, Math.round(rest / gel.carbs)) : 0; rest -= n * (gel?.carbs || 0);
  const gels = Array.from({ length: n }, (_, i) => Math.round(durationMin * (i + 1) / (n + 1) / 5) * 5);
  const known = (!n || gel.salt != null) && (!(first + spare) || drink.salt != null);
  return {
    first, spare, gels, carbs: Math.round((drink ? (first + spare) * drink.carbs / drink.parts : 0) + n * (gel?.carbs || 0)),
    salt: known ? Math.round((drink ? (first + spare) * drink.salt / drink.parts : 0) + n * (gel?.salt || 0)) : null,
    food: rest >= 20 ? Math.round(rest / 5) * 5 : 0,
  };
}

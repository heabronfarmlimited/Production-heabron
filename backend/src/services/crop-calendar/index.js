'use strict';

/**
 * WHEN NIGERIAN FARMERS PLANT WHAT.
 *
 * Heabron asked for a season demand forecast built from "crop + farm size
 * from farmer profile + standard crop calendar + last season order". This
 * file is the standard crop calendar. It is the only part of that forecast
 * that is not derived from Heabron's own data, which makes it the part most
 * worth reviewing — an agronomist should read this table and correct it.
 *
 * WHAT IT IS FOR, AND WHAT IT IS NOT
 *
 * It answers one question: in which months is this crop normally planted?
 * That is all. It says nothing about how much fertiliser an acre needs —
 * that figure is derived from the supplier's OWN past orders, because a
 * made-up input rate is the one number in a demand forecast that would send
 * somebody to buy stock they cannot sell.
 *
 * Months are 1-12. A crop planted across a year boundary (yam, which goes in
 * from November) simply lists both ends; the windows are read as a set of
 * months, not a range, so there is no wrap-around to get wrong.
 *
 * `crop_type` on `farm_profiles` is free text typed by field agents, so the
 * lookup normalises and carries the spellings that actually turn up. An
 * unknown crop returns null, and a crop with no calendar is excluded from
 * the forecast and reported as such rather than silently assumed.
 */

/** Planting months by crop, 1 = January. Rain-fed unless noted. */
const PLANTING_MONTHS = Object.freeze({
  maize: [4, 5, 6],
  rice: [4, 5, 6, 7, 11, 12], // wet-season and dry-season irrigated
  sorghum: [5, 6, 7],
  millet: [5, 6],
  cowpea: [6, 7],
  soyabean: [6, 7],
  groundnut: [6, 7],
  sesame: [6, 7],
  cotton: [6, 7],
  cassava: [3, 4, 5, 6],
  yam: [11, 12, 1, 2, 3],
  tomato: [11, 12, 1], // dry season, irrigated
  pepper: [11, 12, 1],
  onion: [11, 12, 1],
  wheat: [11, 12], // dry season, irrigated, far north
  ginger: [3, 4, 5],
  cocoa: [4, 5, 6],
  oil_palm: [4, 5, 6],
  plantain: [4, 5, 6],
  cashew: [6, 7],
});

/**
 * The spellings field agents actually type, mapped to the names above.
 *
 * Not an attempt at every possible input — just the ones that would
 * otherwise drop a whole crop out of the forecast without anyone noticing.
 */
const ALIASES = Object.freeze({
  soybean: 'soyabean',
  soya: 'soyabean',
  soya_bean: 'soyabean',
  soya_beans: 'soyabean',
  soyabeans: 'soyabean',
  soybeans: 'soyabean',
  soy: 'soyabean',
  soy_bean: 'soyabean',
  soy_beans: 'soyabean',
  beans: 'cowpea',
  cowpeas: 'cowpea',
  groundnuts: 'groundnut',
  ground_nut: 'groundnut',
  guinea_corn: 'sorghum',
  guineacorn: 'sorghum',
  corn: 'maize',
  paddy: 'rice',
  paddy_rice: 'rice',
  irish_potato: 'potato',
  sweet_potato: 'potato',
  benniseed: 'sesame',
  beniseed: 'sesame',
  palm: 'oil_palm',
  oilpalm: 'oil_palm',
  tomatoes: 'tomato',
  peppers: 'pepper',
  onions: 'onion',
});

/**
 * "Maize " / "MAIZE" / "guinea corn" / "Soya-Bean" all land on one key.
 *
 * Returns null for anything empty, so a farmer with no crop recorded is
 * excluded rather than bucketed under a guess.
 */
function normaliseCrop(value) {
  if (value === null || value === undefined) return null;
  const key = String(value)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z_]/g, '');
  if (!key) return null;
  return ALIASES[key] || key;
}

/** The months this crop is planted in, or null if we have no calendar. */
function plantingMonths(crop) {
  const key = normaliseCrop(crop);
  if (!key) return null;
  return PLANTING_MONTHS[key] || null;
}

/**
 * Is this crop planted within the next `horizonDays`?
 *
 * Walks forward a day at a time rather than doing arithmetic on month
 * numbers, because the only interesting case — a horizon that crosses from
 * December into January — is exactly where that arithmetic goes wrong, and
 * ninety iterations costs nothing.
 *
 * Returns `{ plantsSoon, startsOn }`: whether it falls in the window, and
 * the first date in it, so the page can say "from April" rather than only
 * that something is coming.
 */
function plantingWindow(crop, horizonDays = 90, from = new Date()) {
  const months = plantingMonths(crop);
  if (!months) return { known: false, plantsSoon: false, startsOn: null, months: null };

  const set = new Set(months);
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));

  for (let i = 0; i <= horizonDays; i += 1) {
    if (set.has(cursor.getUTCMonth() + 1)) {
      return {
        known: true,
        plantsSoon: true,
        startsOn: cursor.toISOString().slice(0, 10),
        months,
      };
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return { known: true, plantsSoon: false, startsOn: null, months };
}

module.exports = {
  PLANTING_MONTHS,
  ALIASES,
  normaliseCrop,
  plantingMonths,
  plantingWindow,
};

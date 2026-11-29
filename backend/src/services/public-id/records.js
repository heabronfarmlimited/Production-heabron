'use strict';

/**
 * CP-OY-0007 and FM-OY-000317-4 — the IDs a cooperative and a farmer are
 * known by.
 *
 * WHERE THE IDS ARE ACTUALLY MADE
 *
 * In the database. Migration 019 puts a BEFORE INSERT trigger on both
 * tables, so every path that creates a record — mobile onboarding, the CSV
 * import, the admin portal, the duplicate merge, the backfill — gets an ID
 * without having to remember to ask for one, and allocation is atomic with
 * the insert.
 *
 * WHAT THIS FILE IS FOR, THEN
 *
 * Reading them back. The API has to validate an ID that arrives in a search
 * box or a CSV column, the portals have to decide whether a typed string is
 * an ID or a name, and the whole reason the farmer ID carries a check digit
 * is to reject a mistyped one BEFORE it is used to look anything up. None
 * of that can call a database trigger.
 *
 * So the format lives here as well, and `records.test.js` checks this
 * implementation against the SQL one's stated rules. Two implementations of
 * one format is a real risk; the mitigation is that this one is only ever
 * used to parse and verify, never to allocate, so they cannot disagree
 * about what number comes next — only about whether a string is well
 * formed, which is what the tests pin down.
 */

/**
 * ISO 3166-2:NG. Must match `ng_state_code()` in migration 019.
 *
 * Not "the first two letters of the name": Kano, Kaduna and Katsina all
 * give KA, which would put three states on one counter and make an ID look
 * like it came from a state it did not.
 */
const STATE_CODES = Object.freeze({
  ABIA: 'AB',
  ADAMAWA: 'AD',
  'AKWA IBOM': 'AK',
  ANAMBRA: 'AN',
  BAUCHI: 'BA',
  BAYELSA: 'BY',
  BENUE: 'BE',
  BORNO: 'BO',
  'CROSS RIVER': 'CR',
  DELTA: 'DE',
  EBONYI: 'EB',
  EDO: 'ED',
  EKITI: 'EK',
  ENUGU: 'EN',
  GOMBE: 'GO',
  IMO: 'IM',
  JIGAWA: 'JI',
  KADUNA: 'KD',
  KANO: 'KN',
  KATSINA: 'KT',
  KEBBI: 'KE',
  KOGI: 'KO',
  KWARA: 'KW',
  LAGOS: 'LA',
  NASARAWA: 'NA',
  NASSARAWA: 'NA',
  NIGER: 'NI',
  OGUN: 'OG',
  ONDO: 'ON',
  OSUN: 'OS',
  OYO: 'OY',
  PLATEAU: 'PL',
  RIVERS: 'RI',
  SOKOTO: 'SO',
  TARABA: 'TA',
  YOBE: 'YO',
  ZAMFARA: 'ZA',
  FCT: 'FC',
  ABUJA: 'FC',
  'FEDERAL CAPITAL TERRITORY': 'FC',
  'FCT ABUJA': 'FC',
  'FCT, ABUJA': 'FC',
});

/** The code for a state name, or 'XX' when it is missing or unrecognised. */
function ngStateCode(state) {
  const key = String(state ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  return STATE_CODES[key] || 'XX';
}

/**
 * The standard order-10 totally anti-symmetric quasigroup used by Damm.
 * Same table as migration 019.
 */
const DAMM = Object.freeze([
  [0, 3, 1, 7, 5, 9, 8, 6, 4, 2],
  [7, 0, 9, 2, 1, 5, 4, 8, 6, 3],
  [4, 2, 0, 6, 8, 7, 1, 3, 5, 9],
  [1, 7, 5, 0, 9, 8, 3, 4, 2, 6],
  [6, 1, 2, 3, 0, 4, 5, 9, 7, 8],
  [3, 6, 7, 4, 2, 0, 9, 5, 8, 1],
  [5, 8, 6, 9, 7, 2, 0, 1, 3, 4],
  [8, 9, 4, 5, 3, 6, 2, 0, 1, 7],
  [9, 4, 3, 8, 6, 1, 7, 2, 0, 5],
  [2, 5, 8, 1, 4, 3, 6, 7, 9, 0],
]);

/**
 * The Damm check digit over a string's digits.
 *
 * Damm rather than Luhn because of what the digit is for: an agent reading
 * an ID down a phone line. Luhn misses the transposition 09 <-> 90; Damm
 * catches every single-digit error and every adjacent transposition.
 *
 * Letters fold to digits the way ISO 7064 does it (A=10 ... Z=35, then each
 * of those digits in turn), so the state code is covered too and
 * FM-OS-000317-4 fails the check instead of resolving to a real farmer in
 * another state.
 */
function dammCheckDigit(body) {
  let interim = 0;
  for (const ch of String(body ?? '').toUpperCase()) {
    let digits;
    if (ch >= '0' && ch <= '9') digits = ch;
    else if (ch >= 'A' && ch <= 'Z') digits = String(ch.charCodeAt(0) - 55);
    else continue;
    for (const d of digits) interim = DAMM[interim][Number(d)];
  }
  return interim;
}

const COOPERATIVE_RE = /^CP-([A-Z]{2})-(\d{4,})$/;
const FARMER_RE = /^FM-([A-Z]{2})-(\d{6,})-(\d)$/;

/** Format a cooperative ID from its parts. Mirrors the SQL trigger. */
function cooperativePublicId(state, sequence) {
  return `CP-${ngStateCode(state)}-${String(sequence).padStart(4, '0')}`;
}

/** Format a farmer ID, check digit included. Mirrors the SQL trigger. */
function farmerPublicId(state, sequence) {
  const body = `FM-${ngStateCode(state)}-${String(sequence).padStart(6, '0')}`;
  return `${body}-${dammCheckDigit(body)}`;
}

/**
 * Parse an ID someone typed, read out or pasted into a CSV.
 *
 * Tolerant about the things people do to an ID in transit — lower case,
 * surrounding spaces, en dashes pasted out of a document, spaces instead of
 * hyphens — and strict about the thing that matters, which is whether the
 * digits are right.
 *
 * @returns {{kind:'farmer'|'cooperative', publicId:string, stateCode:string,
 *            sequence:number, valid:boolean, reason?:string} | null}
 *          null when it is not shaped like an ID at all, which is how a
 *          caller tells "this is a name" from "this is a broken ID".
 */
function parsePublicId(input) {
  const raw = String(input ?? '')
    .trim()
    .toUpperCase()
    // En dash, em dash and non-breaking hyphen all survive a copy-paste out
    // of a PDF and none of them is a hyphen.
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');

  const coop = COOPERATIVE_RE.exec(raw);
  if (coop) {
    return {
      kind: 'cooperative',
      publicId: raw,
      stateCode: coop[1],
      sequence: Number(coop[2]),
      valid: true,
    };
  }

  const farmer = FARMER_RE.exec(raw);
  if (farmer) {
    const body = raw.slice(0, raw.lastIndexOf('-'));
    const expected = dammCheckDigit(body);
    const given = Number(farmer[3]);
    return {
      kind: 'farmer',
      publicId: raw,
      stateCode: farmer[1],
      sequence: Number(farmer[2]),
      valid: given === expected,
      ...(given === expected
        ? {}
        : { reason: `check digit should be ${expected}, not ${given}` }),
    };
  }

  return null;
}

/** True when the string is a well-formed ID whose check digit holds. */
function isValidPublicId(input) {
  const parsed = parsePublicId(input);
  return Boolean(parsed && parsed.valid);
}

module.exports = {
  STATE_CODES,
  ngStateCode,
  dammCheckDigit,
  cooperativePublicId,
  farmerPublicId,
  parsePublicId,
  isValidPublicId,
};

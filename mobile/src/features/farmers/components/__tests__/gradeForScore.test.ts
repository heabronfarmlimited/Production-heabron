/**
 * The A–D grade, and keeping it the same number as the server's.
 *
 * WHY THIS MATTERS MORE THAN IT LOOKS
 *
 * The grade the agent reads out to a farmer standing in front of them has to
 * be the grade the lender sees in the portal. The thresholds live in the
 * backend — `TIER_THRESHOLDS` in services/credit-score — and this app has to
 * repeat them, because the list endpoint sends a score and the row draws the
 * mark from it offline, with no server to ask.
 *
 * Two copies of a number is a drift waiting to happen, and this one drifts
 * silently: a farmer at 94 would show B on the phone and A in the portal,
 * nothing would error, and the first anyone would hear of it is an agent
 * being contradicted in a field. So the second test reads the backend's
 * constant and fails if they diverge.
 *
 * The backend header itself said "A 90-100" while the constant said 95 — a
 * comment nobody had reconciled with the code under it. That is what this
 * class of bug looks like before anyone notices.
 */
import fs from 'node:fs';
import path from 'node:path';

import { gradeForScore } from '../FarmerScoreTile';

describe('gradeForScore', () => {
  it('puts each score in the band the platform settled on', () => {
    // The boundaries, from both sides. An `>` where `>=` belongs moves every
    // farmer sitting exactly on a threshold down a grade, which is the most
    // likely mistake and the hardest to see.
    expect(gradeForScore(100)).toBe('A');
    expect(gradeForScore(95)).toBe('A');
    expect(gradeForScore(94.9)).toBe('B');

    expect(gradeForScore(85)).toBe('B');
    expect(gradeForScore(84.9)).toBe('C');

    expect(gradeForScore(75)).toBe('C');
    expect(gradeForScore(74.9)).toBe('D');

    expect(gradeForScore(0)).toBe('D');
  });

  it('a farmer nobody has scored is not a D', () => {
    // D is a judgement. A farmer who has not been assessed has not been
    // judged, and the mark must say "not yet scored" rather than show them
    // the lowest grade — which is both wrong and something a farmer
    // remembers being told.
    expect(gradeForScore(null)).toBeNull();
    expect(gradeForScore(undefined)).toBeNull();
    expect(gradeForScore(Number.NaN)).toBeNull();
  });

  it('a zero score is a real D, not a missing one', () => {
    // The trap in the line above: `if (!score) return null` would make 0
    // unscored, and 0 is a score — a farmer with defaults.
    expect(gradeForScore(0)).toBe('D');
  });

  it('matches the thresholds the backend scores with', () => {
    const backend = path.join(
      __dirname,
      '..',
      '..',
      '..',
      '..',
      '..',
      '..',
      'backend',
      'src',
      'services',
      'credit-score',
      'index.js',
    );
    // The mobile app is deployed on its own. Skipping there is correct — the
    // backend's own gate covers the same ground from the other side.
    if (!fs.existsSync(backend)) return;

    const src = fs
      .readFileSync(backend, 'utf8')
      // Comments stripped first: the header above the constant quotes the
      // bands in prose, and a test that matched its own documentation would
      // pass while the code disagreed.
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

    const m = src.match(/TIER_THRESHOLDS\s*=\s*\{([^}]*)\}/);
    expect(m).not.toBeNull();

    const theirs: Record<string, number> = {};
    const body = (m as RegExpMatchArray)[1] ?? '';
    for (const pair of body.matchAll(/(\w+)\s*:\s*([\d.]+)/g)) {
      theirs[String(pair[1])] = Number(pair[2]);
    }

    // Read our own boundaries back out of the function rather than
    // restating them: a test comparing two literals it wrote itself proves
    // only that it can copy.
    const ours = {
      A: boundaryOf('A'),
      B: boundaryOf('B'),
      C: boundaryOf('C'),
    };

    expect(ours).toEqual(theirs);
  });
});

/**
 * The lowest score that still earns `grade`, found by asking the function.
 *
 * Walks down in tenths because the backend truncates scores to one decimal,
 * so a tenth is the smallest difference that can exist.
 */
function boundaryOf(grade: 'A' | 'B' | 'C'): number {
  let last = 100;
  for (let n = 1000; n >= 0; n -= 1) {
    const score = n / 10;
    if (gradeForScore(score) === grade) last = score;
    else if (last !== 100 || gradeForScore(score) !== grade) {
      if (gradeForScore(score) !== grade && last !== 100) break;
    }
  }
  return last;
}

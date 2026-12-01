/**
 * Every dynamic route hands its screen the id.
 *
 * WHAT WENT WRONG
 *
 * `src/app/**` exports each screen as the default component, and expo-router
 * renders a default export WITHOUT PROPS — the ids arrive as route params.
 * The farmers module reads them with `useRouteParams()`. The cooperatives
 * module did not: `CooperativeDetailsScreen({ id })` destructured a prop that
 * was never passed, so `id` was `undefined` on every entry.
 *
 * That did not fail gracefully. `useCooperative` guarded its query with
 * `enabled: id.length > 0`, and `undefined.length` throws a TypeError during
 * render. In a release APK there is no error overlay to catch it, so the whole
 * tree unmounted: tapping an existing cooperative closed the app.
 *
 * Two guards, because either alone leaves the trap set:
 *
 *   1. Every file under `src/app` with a `[param]` segment must export a
 *      screen that reads route params. That is the actual bug.
 *   2. No hook may reach into an id that might be missing. That is what
 *      turned a blank screen into a crash, and the next screen wired up
 *      wrong would hit it again.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(__dirname, '..', '..', '..');
const APP = path.join(ROOT, 'app');
const FEATURES = path.join(ROOT, 'features');

/** Every .tsx under src/app whose path has a `[param]` segment. */
function dynamicRouteFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) dynamicRouteFiles(full, out);
    else if (entry.name.endsWith('.tsx') && full.includes('[')) out.push(full);
  }
  return out;
}

/** Every .ts/.tsx under src/features. */
function featureFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) featureFiles(full, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

const ALL_FEATURES = featureFiles(FEATURES);

/** Block and line comments removed, so prose never satisfies or trips a rule. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** The feature file that declares `export function <name>`. */
function sourceOf(component: string): string | null {
  return (
    ALL_FEATURES.find((f) =>
      new RegExp(`export function ${component}\\b`).test(fs.readFileSync(f, 'utf8')),
    ) ?? null
  );
}

describe('dynamic routes', () => {
  const files = dynamicRouteFiles(APP);

  it('finds the dynamic route files at all', () => {
    // If this ever reaches zero the sweep below passes by testing nothing.
    expect(files.length).toBeGreaterThan(10);
  });

  it('every screen behind a [param] route reads its route params', () => {
    const offenders: string[] = [];

    for (const file of files) {
      const route = fs.readFileSync(file, 'utf8');
      const exported = /export \{\s*(\w+)/.exec(route)?.[1];
      if (!exported) continue;

      const source = sourceOf(exported);
      if (!source) {
        offenders.push(`${path.relative(APP, file)} → ${exported} (no source found)`);
        continue;
      }

      // The call, not the import. Deleting the one line that reads the
      // params leaves the import behind, and a test that greps for the
      // name alone would still pass on the exact bug it exists to catch.
      // Comments are stripped so a mention in prose does not count, and
      // anything may sit between the name and its parenthesis — a type
      // argument, as in `useLocalSearchParams<{ id?: string }>()`.
      const body = stripComments(fs.readFileSync(source, 'utf8'));
      if (!/(useRouteParams|useLocalSearchParams)[^\n]*\(/.test(body)) {
        offenders.push(
          `${path.relative(APP, file)} → ${exported} takes its id from props only; ` +
            'expo-router passes none',
        );
      }
    }

    expect(offenders).toEqual([]);
  });
});

describe('hooks that take a record id', () => {
  it('no hook reads .length off an id that could be missing', () => {
    const offenders: string[] = [];

    for (const file of ALL_FEATURES) {
      // The sweep must not find its own regex in this file.
      if (file.endsWith('routeWiring.test.ts')) continue;

      // Comments stripped: the rule is about what runs, and a comment
      // explaining why the pattern was removed is not a reintroduction of
      // it — flagging one would push the next person to delete the
      // explanation instead of keeping the fix.
      const body = stripComments(fs.readFileSync(file, 'utf8'));

      // `enabled: id.length > 0` and friends. A screen wired up wrong hands
      // these `undefined`, and the TypeError takes the app down rather than
      // leaving an empty screen.
      // Any identifier, not just ones spelled "id". Renaming the variable
      // to `key` does not make `undefined.length` safe, and a rule that
      // only matched id-shaped names was satisfied by exactly that rename.
      const bad = body.match(/enabled:[^,\n]*\b\w+\.length\b/g);
      if (bad) {
        offenders.push(`${path.relative(ROOT, file)}: ${bad.join(', ')}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});

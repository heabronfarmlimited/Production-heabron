/**
 * No emoji in the interface, and no second icon API.
 *
 * WHY THIS TEST EXISTS
 *
 * Forty-three files drew their icons as text: 👛 for the wallet, 🕘 for
 * history, 🙈 on the password reveal, 🧾 on a settlement receipt, 🏦 for a
 * bank, 🌾 and 🚚 across the activity feed. It was a reasonable shortcut
 * during the Flutter port — the file that started it said so, "drawn with
 * text so no icon font or SVG asset is needed" — and it spread from three
 * files to forty-three because nothing stopped it.
 *
 * Emoji are the wrong material here for reasons that do not depend on
 * taste:
 *
 *   They are not one set. Each OEM ships its own emoji font, so a screen of
 *   them is drawn differently on a Samsung, a Tecno and an iPhone. The app
 *   had no consistent icon style on ANY device.
 *
 *   They ignore `color`. A colour emoji supplies its own palette, so a
 *   disabled icon rendered full-colour, and an icon on the green header
 *   rendered full-colour against green.
 *
 *   A screen reader announces 👛 as "purse" and 🕘 as "nine o'clock".
 *
 *   And the register is wrong. This app's records decide whether a
 *   smallholder is lent ₦400,000, and the institutions reading them are
 *   banks. The client's words were: "imagine using emoji instead of
 *   standard icons".
 *
 * Catching the next one in review is not a plan — that is how the first
 * forty-three arrived. This test is the plan.
 */
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.join(__dirname, '..', '..');

/**
 * Pictographic ranges, plus the arrows and dingbats that were being used as
 * icons here (→ ↗ ⬆ ↓ ✕ ✓ ✎ ⊘ ⚠ ＋).
 *
 * Deliberately NOT a general "non-ASCII" check: ₦ is a currency symbol in
 * running text, – and — are punctuation, and ’ is an apostrophe. All three
 * belong in the interface and none of them is an icon.
 */
const PICTOGRAPHIC = new RegExp(
  '[' +
    '\\u{1F000}-\\u{1FAFF}' + // emoji and pictographs
    '\\u{2190}-\\u{21FF}' + //  arrows
    '\\u{2300}-\\u{23FF}' + //  technical (⌛ ⏳ ⌚)
    '\\u{25A0}-\\u{25FF}' + //  geometric shapes — the gap this class had.
    //                          The GPS "use my location" button on the farm
    //                          form drew U+25CE BULLSEYE as text, and the
    //                          consent recorder drew U+25CF BLACK CIRCLE.
    //                          Neither is pictographic, so neither was
    //                          caught, and both are exactly the thing this
    //                          test exists to stop: a glyph standing in for
    //                          an icon, at whatever weight the handset's
    //                          font happens to draw it, ignoring the colour
    //                          and size it was given.
    '\\u{2600}-\\u{27BF}' + //  dingbats (✓ ✕ ✎ ☁ ⚠ ➕)
    '\\u{2B00}-\\u{2BFF}' + //  more arrows and stars
    '\\u{FF0B}' + //            ＋ fullwidth plus, used as an add icon
    ']',
  'u',
);

/**
 * The variation selector, checked on its own.
 *
 * U+FE0F is the "render the previous character as emoji" mark — it is what
 * turns ⚠ into ⚠️. It cannot go in the character class above: combined with
 * its neighbour it forms one grapheme, and a class that splits a grapheme is
 * a lint error in its own right (no-misleading-character-class), and would
 * match half of one.
 */
const EMOJI_PRESENTATION = /\uFE0F/u;

/**
 * Lines allowed to contain one.
 *
 * Only prose that DESCRIBES a path to the user, where the arrow is
 * punctuation in a sentence rather than a thing being drawn. Each entry is
 * the exact file and the reason.
 */
const ALLOWED: { file: string; reason: string }[] = [
  {
    file: 'features/wallet/screens/RequestSettlementScreen.tsx',
    reason: '"Profile → Bank" is a navigation path written in a sentence',
  },
];

/** Every .ts/.tsx under src, with comments stripped. */
function sourceFiles(): { rel: string; code: string }[] {
  const out: { rel: string; code: string }[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
        walk(full);
        continue;
      }
      if (!/\.tsx?$/.test(entry.name)) continue;
      const raw = fs.readFileSync(full, 'utf8');
      // Comments are stripped before matching: the files that USED to hold
      // these glyphs now explain in a comment which ones they replaced, and
      // a test that failed on its own explanation would be useless.
      const code = raw
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
      out.push({ rel: path.relative(SRC, full).replace(/\\/g, '/'), code });
    }
  };
  walk(SRC);
  return out;
}

describe('icons', () => {
  it('no screen draws an icon as an emoji or a dingbat', () => {
    const offenders: string[] = [];

    for (const { rel, code } of sourceFiles()) {
      if (ALLOWED.some((a) => a.file === rel)) continue;
      code.split('\n').forEach((line, i) => {
        const m = PICTOGRAPHIC.exec(line) ?? EMOJI_PRESENTATION.exec(line);
        if (m) offenders.push(`${rel}:${i + 1}  ${m[0]}  ${line.trim().slice(0, 70)}`);
      });
    }

    expect(offenders).toEqual([]);
  });

  it('the allow-list only holds files that still exist', () => {
    // An entry left behind after a file is deleted or fixed silently widens
    // the rule for a path that may later be reused.
    for (const { file } of ALLOWED) {
      expect(fs.existsSync(path.join(SRC, file))).toBe(true);
    }
  });

  it('every icon is exported through one module, named for this domain', () => {
    // A screen importing straight from lucide would get an icon with a
    // different default stroke and size, and would name it from Lucide's
    // catalogue — `<Sprout/>` rather than `<Icon.Farmer/>`, which the next
    // reader has to decode.
    const direct: string[] = [];
    for (const { rel, code } of sourceFiles()) {
      if (rel === 'components/Icon.tsx') continue;
      if (/from\s+'lucide-react-native'/.test(code)) direct.push(rel);
    }
    expect(direct).toEqual([]);
  });

  it('Icon exports a component for every name it advertises', () => {
    // A typo in the map — `Farmer: make(Sprour)` — is `undefined`, and React
    // renders nothing at all rather than throwing, so the icon just silently
    // is not there.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Icon } = require('../Icon') as { Icon: Record<string, unknown> };
    const names = Object.keys(Icon);
    expect(names.length).toBeGreaterThan(30);
    for (const name of names) {
      expect(typeof Icon[name]).toBe('function');
    }
  });
});

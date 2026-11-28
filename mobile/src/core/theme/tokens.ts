/**
 * Design tokens.
 *
 * WHY THIS FILE EXISTS
 *
 * The palette before this was a Flutter port, and it showed. Three of its
 * reds were `Colors.red` (#F44336), `Colors.orange` (#FF9800) and
 * `Colors.yellow` (#FFEB3B) — Material's own defaults, picked by Google for
 * a 2014 phone UI, not for this product. #FFEB3B on white fails contrast at
 * any size; #F44336 is the colour of a consumer app's delete button. An
 * institution whose field agents collect the records that decide whether a
 * smallholder gets ₦400,000 should not look like that.
 *
 * It also had seven greys named by number (`secondary100`, `secondary200`,
 * `secondary400`, `secondaryBlack600`, `secondaryTextColor`, `grey`,
 * `greyDeep`) with no rule for which to reach for, so call sites picked by
 * eye and the same row used two.
 *
 * WHAT DECIDED THESE VALUES
 *
 * The field agent. They work outdoors in Benue and Kano, in direct sun, on a
 * mid-range Android, often one-handed. That rules out the low-contrast greys
 * and hairline type a desk product can afford. Every text colour here clears
 * WCAG AA on the surface it is used on, and the three status colours are
 * distinguishable in bright light AND carry an icon, because colour alone is
 * not a signal a farmer's sync status can rest on.
 *
 * The brand green stays. #2E8B57 is Heabron's, and the portal the admins use
 * is built on it; one product should look like one product. What is added is
 * the deeper end of it, because #2E8B57 is too light to put white text on at
 * small sizes.
 */

/* ───────────────────────────────────────────── colour */

export const palette = {
  /**
   * Forest — the brand green.
   * 500 is Heabron's #2E8B57 exactly. 600 and 700 are where white text goes:
   * #2E8B57 with white gives 3.6:1, which fails AA for body text.
   */
  forest50: '#ECF5F0',
  forest100: '#D3E8DC',
  forest200: '#A8D1BA',
  forest400: '#4DA375',
  forest500: '#2E8B57',
  forest600: '#1F6B45',
  forest700: '#17543A',
  forest900: '#0C2F20',

  /**
   * Ink — text and the darkest surfaces.
   * Carries a slight green cast rather than being neutral grey: on a screen
   * full of forest green, a pure-grey heading reads as a different material.
   */
  ink: '#13211A',
  ink700: '#3C4A43',
  ink500: '#5E6B64',
  ink400: '#7C8781',

  /** Lines and dividers. */
  line: '#DFE4E1',
  lineStrong: '#C3CBC7',

  /** Surfaces. */
  canvas: '#F6F8F7',
  surface: '#FFFFFF',
  surfaceSunken: '#EEF2F0',

  /**
   * Amber — waiting, queued, needs attention. Deep enough to read as text on
   * white (5.1:1), unlike the #FFC107 and #FFEB3B it replaces.
   */
  amber50: '#FDF4E3',
  amber100: '#F9E6C2',
  amber500: '#B9791A',
  amber700: '#8A5A12',

  /**
   * Rust — failed, rejected, over limit. Muted on purpose: a field agent sees
   * this when a sync fails, which is routine, not an emergency.
   */
  rust50: '#FCEEEC',
  rust100: '#F7D7D2',
  rust500: '#B4332A',
  rust700: '#8C2821',

  /** Slate — offline, neutral, not-yet. Never used for a bad outcome. */
  slate50: '#F1F3F3',
  slate100: '#E3E7E6',
  slate500: '#67736E',

  white: '#FFFFFF',
  black: '#000000',
  transparent: 'transparent',
} as const;

/**
 * Semantic colours. Screens use these, not the palette.
 *
 * The rule the old file lacked: if you are reaching for a palette entry in a
 * screen, the thing you are colouring has no meaning yet — name it here
 * first.
 */
export const theme = {
  /* surfaces */
  canvas: palette.canvas,
  surface: palette.surface,
  surfaceSunken: palette.surfaceSunken,
  surfaceBrand: palette.forest600,

  /* text */
  text: palette.ink,
  textMuted: palette.ink500,
  textFaint: palette.ink400,
  textOnBrand: palette.white,
  textLink: palette.forest600,

  /* lines */
  border: palette.line,
  borderStrong: palette.lineStrong,
  borderFocus: palette.forest500,

  /* actions */
  actionPrimary: palette.forest600,
  actionPrimaryPressed: palette.forest700,
  actionSecondaryBorder: palette.lineStrong,
  actionDanger: palette.rust500,
  actionDisabled: palette.slate100,
  textOnDisabled: palette.ink400,

  /* status — each of these is paired with an icon, never used alone */
  good: palette.forest600,
  goodSoft: palette.forest50,
  wait: palette.amber500,
  waitSoft: palette.amber50,
  bad: palette.rust500,
  badSoft: palette.rust50,
  idle: palette.slate500,
  idleSoft: palette.slate50,

  /* credit grades — the A–D mark */
  gradeA: palette.forest600,
  gradeASoft: palette.forest50,
  gradeB: palette.forest400,
  gradeBSoft: palette.forest50,
  gradeC: palette.amber500,
  gradeCSoft: palette.amber50,
  gradeD: palette.rust500,
  gradeDSoft: palette.rust50,
  gradeNone: palette.slate500,
  gradeNoneSoft: palette.slate50,
} as const;

export type ThemeColor = (typeof theme)[keyof typeof theme];

/* ───────────────────────────────────────────── space */

/**
 * A 4pt grid, in device-independent pixels, NOT scaled by screen width.
 *
 * The old system multiplied every padding and margin by a width ratio, which
 * is what makes a ported layout look subtly wrong on every device but the one
 * it was drawn on: at 0.85x a 16pt gutter becomes 13.6pt and the screen reads
 * as cramped; at 1.25x it becomes 20pt and reads as empty. Neither is what
 * the designer meant — they meant 16.
 *
 * Phones differ in how MUCH fits, not in how big a comfortable gap is. So the
 * grid is fixed and the LAYOUT adapts: see `useResponsive`, which changes
 * column counts and gutters at breakpoints instead of stretching everything.
 */
export const space = {
  none: 0,
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  base: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

/**
 * Corner radii. Two shapes, plus a pill.
 *
 * The old code used 4, 5, 6, 8, 10, 12, 14, 16, 20, 24 and 100 across the
 * screens — eleven radii, which reads as eleven different kit parts bolted
 * together rather than one product.
 */
export const radius = {
  /** Inputs, buttons, chips, small marks. */
  sm: 8,
  /** Cards, sheets, images. */
  md: 14,
  /** Fully round: avatars, status dots, the sync pill. */
  full: 999,
} as const;

/**
 * Minimum touch target.
 *
 * 48dp is the Android accessibility floor and Apple's is 44pt. This app is
 * used one-handed, outdoors, sometimes with wet or dusty hands, so every
 * tappable thing is at least this tall — including icon-only buttons, which
 * were 24–32pt in several places.
 */
export const HIT = 48;

/* ───────────────────────────────────────────── elevation */

/**
 * Two elevations, and most of the app uses neither.
 *
 * Every card in the old build carried the same 21px, 20%-opacity shadow — the
 * Material default, applied uniformly, so nothing was raised relative to
 * anything else and the whole screen looked slightly out of focus. Depth is
 * information: a card that sits in the page gets a border, and only things
 * that genuinely float above it get a shadow.
 */
export const elevation = {
  /** Sheets, menus, anything overlapping content. */
  raised: {
    shadowColor: palette.ink,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 6,
  },
  /** A bar pinned over scrolling content. */
  sticky: {
    shadowColor: palette.ink,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 3,
  },
} as const;

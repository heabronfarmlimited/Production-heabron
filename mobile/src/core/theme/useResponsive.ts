/**
 * Layout that responds, rather than layout that was scaled once.
 *
 * WHAT WAS WRONG
 *
 * `responsive.ts` computes every size by multiplying against a cached
 * `Dimensions.get('window')`. Almost every screen captures those numbers
 * inside `StyleSheet.create({...})`, which runs ONCE, when the module is
 * first imported. Its own comment admits the consequence:
 *
 *     "values produced by the scale functions below are usually captured
 *      inside StyleSheet.create({...}) ... Those styles therefore do NOT
 *      recompute when the window changes."
 *
 * So the app is not responsive; it is scaled, once, to whatever the window
 * happened to be at import. That is fine until the window changes, and it
 * changes more often than "rotation-locked phone screens" allows for:
 *
 *   - Android split-screen and freeform windows, which any user can trigger
 *     from the recents button, and which resize the app live.
 *   - Foldables. The Galaxy Z Fold's inner screen is 1812pt wide; unfolding
 *     is a resize, not a relaunch, so the app keeps its 360pt-wide layout.
 *   - Tablets, where the Android launcher may start the app letterboxed and
 *     the user then maximises it.
 *   - iPad Slide Over and Split View.
 *   - Rotation on any device where the OS does not honour the orientation
 *     lock, including Android tablets and iPad.
 *
 * In all of those the old layout keeps the dimensions it woke up with.
 *
 * WHAT THIS DOES INSTEAD
 *
 * Breakpoints and a fixed grid, which is how layout has worked on the web
 * for fifteen years and on both native platforms for ten.
 *
 * Spacing does not stretch. A comfortable gap between a label and its field
 * is 8pt on a 360pt Android and 8pt on a 1194pt iPad — what changes between
 * them is how much fits beside it, not how big the gap should be. The old
 * multiplier turned 16pt gutters into 13.6pt on a small phone (cramped) and
 * 20pt on a large one (empty), neither of which anyone drew.
 *
 * Type takes one bounded step, not a continuous ratio, so a heading is one
 * of three sizes across the whole device range rather than ninety.
 *
 * `useResponsive()` reads `useWindowDimensions()`, so a component using it
 * re-renders and re-measures when the window changes — which is the whole
 * point.
 */
import { useMemo } from 'react';
import { useWindowDimensions, type TextStyle } from 'react-native';

/* ───────────────────────────────────────────── breakpoints */

/**
 * Four classes, chosen from the devices this app actually runs on.
 *
 *   compact   <360   Galaxy A0x / Redmi A series, 320–359pt. Still a large
 *                    share of Nigerian Android. Everything must fit; nothing
 *                    may sit side by side that cannot shrink.
 *   regular   360+   The common Android (360–392) and iPhone SE/13 mini.
 *   wide      412+   iPhone 14/15/16 Pro Max, Pixel Pro, most 2023+ Android.
 *                    Room for a third column of tiles and a wider gutter.
 *   expanded  600+   Tablets, unfolded foldables, split-screen halves of a
 *                    tablet. Content stops stretching and is held to a
 *                    readable measure.
 */
export type Breakpoint = 'compact' | 'regular' | 'wide' | 'expanded';

export const BREAKPOINTS = { compact: 0, regular: 360, wide: 412, expanded: 600 } as const;

export function breakpointFor(width: number): Breakpoint {
  if (width >= BREAKPOINTS.expanded) return 'expanded';
  if (width >= BREAKPOINTS.wide) return 'wide';
  if (width >= BREAKPOINTS.regular) return 'regular';
  return 'compact';
}

/**
 * The widest a column of text or form fields is allowed to get.
 *
 * On a tablet or an unfolded Fold, a form stretched edge to edge puts a
 * 900pt-wide text input on the screen and the agent's eye has to travel the
 * whole way back for the next label. Content is capped and centred instead.
 */
export const MAX_CONTENT_WIDTH = 560;

/* ───────────────────────────────────────────── type scale */

/**
 * One scale, seven steps, defined at the regular breakpoint.
 *
 * The old theme had thirteen text styles whose sizes were 30/26/24/18/16/14/
 * 12 with weights applied inconsistently — `titleLarge` was 14/400 and
 * `bodyMedium` was also 14/400, two names for one style, which is how a
 * codebase ends up with no hierarchy at all.
 *
 * `lineHeight` is explicit on every step. Left to the platform, Android and
 * iOS compute it differently from the same font and a list row ends up two
 * pixels taller on one of them, which is visible when it repeats twenty
 * times down a screen.
 */
export type TypeStep =
  | 'display'
  | 'title'
  | 'heading'
  | 'subheading'
  | 'body'
  | 'label'
  | 'caption';

const TYPE_SCALE: Record<TypeStep, { size: number; lineHeight: number; tracking?: number }> = {
  /** A figure that is the point of the screen: a wallet balance, a score. */
  display: { size: 34, lineHeight: 40, tracking: -0.6 },
  /** Screen title. */
  title: { size: 24, lineHeight: 30, tracking: -0.3 },
  /** Section heading inside a screen. */
  heading: { size: 18, lineHeight: 24, tracking: -0.1 },
  /** Card title, list-row primary line. */
  subheading: { size: 16, lineHeight: 22 },
  /** Running text, field values, most of the app. */
  body: { size: 15, lineHeight: 21 },
  /** Field labels, buttons, tabs. */
  label: { size: 14, lineHeight: 18 },
  /** Secondary line under a row, timestamps, helper text. */
  caption: { size: 13, lineHeight: 17 },
};

/**
 * How much the scale shifts per breakpoint.
 *
 * One point down on the smallest phones so a two-line row stays one line,
 * one point up past 412 where there is room. Nothing beyond that: text that
 * grows with the window is a website, not an app, and a 20pt body on a
 * tablet looks like a reading-mode setting nobody chose.
 */
const TYPE_STEP: Record<Breakpoint, number> = {
  compact: -1,
  regular: 0,
  wide: 1,
  expanded: 1,
};

/* ───────────────────────────────────────────── gutters */

/**
 * The screen's side padding. The one measurement that does change with the
 * window, because it is the measurement that IS the window.
 */
const GUTTER: Record<Breakpoint, number> = {
  compact: 16,
  regular: 16,
  wide: 20,
  expanded: 24,
};

/** How many tiles fit in a row of the dashboard grid. */
const GRID_COLUMNS: Record<Breakpoint, number> = {
  compact: 2,
  regular: 2,
  wide: 2,
  expanded: 3,
};

/* ───────────────────────────────────────────── the hook */

export interface Responsive {
  /** Live window width in points. */
  width: number;
  /** Live window height in points. */
  height: number;
  /** Which class this window falls into. */
  bp: Breakpoint;
  /** True at `expanded` — a tablet, an unfolded foldable, or a wide window. */
  isExpanded: boolean;
  /** True when the window is wider than it is tall. */
  isLandscape: boolean;
  /** Side padding for this window. */
  gutter: number;
  /** Tiles per row in the dashboard grid. */
  columns: number;
  /** Width a centred content column should be held to. */
  contentWidth: number;
  /** A text style for one step of the scale, sized for this window. */
  type: (step: TypeStep) => TextStyle;
}

export function useResponsive(): Responsive {
  const { width, height } = useWindowDimensions();

  return useMemo(() => {
    const bp = breakpointFor(width);
    const shift = TYPE_STEP[bp];
    const gutter = GUTTER[bp];

    return {
      width,
      height,
      bp,
      isExpanded: bp === 'expanded',
      isLandscape: width > height,
      gutter,
      columns: GRID_COLUMNS[bp],
      contentWidth: Math.min(width - gutter * 2, MAX_CONTENT_WIDTH),
      type: (step: TypeStep): TextStyle => {
        const s = TYPE_SCALE[step];
        return {
          fontSize: s.size + shift,
          // Line height shifts with the size so the ratio holds; without
          // this a +1 on a 13pt caption tightens it against its 17pt box.
          lineHeight: s.lineHeight + shift,
          ...(s.tracking !== undefined ? { letterSpacing: s.tracking } : null),
        };
      },
    };
  }, [width, height]);
}

/**
 * The same type step, outside a component.
 *
 * For the handful of places that genuinely cannot use a hook — a
 * `StyleSheet.create` at module scope, a navigation option object. It reads
 * the scale at the `regular` breakpoint and does not respond to anything, so
 * it is the wrong tool for a screen; use `useResponsive` there.
 */
export function staticType(step: TypeStep): TextStyle {
  const s = TYPE_SCALE[step];
  return {
    fontSize: s.size,
    lineHeight: s.lineHeight,
    ...(s.tracking !== undefined ? { letterSpacing: s.tracking } : null),
  };
}

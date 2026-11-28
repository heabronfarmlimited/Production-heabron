/**
 * Sizes, in device-independent pixels.
 *
 * This module used to multiply every size in the app by a ratio derived from
 * the screen, the way `flutter_screenutil` did in the Dart original. It no
 * longer scales anything: `h(20)` is 20, `r(12)` is 12, `spMin(14)` is 14.
 * The call sites are unchanged — 1,502 of them across 103 files — and the
 * sizes they ask for are now the sizes they get.
 *
 * WHY THE SCALING HAD TO GO
 *
 * The honest reason is in the note this file used to carry, a few lines below
 * where `screen` was cached:
 *
 *     "values produced by the scale functions below are usually captured
 *      inside StyleSheet.create({...}), which runs ONCE when the module is
 *      first imported. Those styles therefore do NOT recompute when the
 *      window changes. That is fine for rotation-locked phone screens, which
 *      is every screen here."
 *
 * Two things were wrong with that.
 *
 * It was not true that every screen is rotation-locked in practice. Android
 * split-screen and freeform windows resize a running app, and any user can
 * start them from the recents button. Unfolding a Galaxy Z Fold takes the
 * window from 360pt to 1812pt without relaunching. iPad Split View and Slide
 * Over do the same. On Android tablets and iPad the OS may ignore an app's
 * orientation preference entirely. In all of those the app kept whatever
 * dimensions it woke up with, which is the opposite of responsive — it is
 * scaled once, at import, and then frozen.
 *
 * And more basic: scaling was the wrong operation. A comfortable gap between
 * a label and its field is 8pt on a 360pt Android and 8pt on a 1194pt iPad.
 * What differs between those devices is how MUCH fits beside it, not how big
 * a gap should be. Multiplying turned a 16pt gutter into 13.6pt on a small
 * phone — cramped — and 20pt on a large one — empty — and nobody had drawn
 * either. Worse, it compounded: a 12pt padding inside a 16pt card inside a
 * 20pt gutter all moved together, so the rhythm of a screen changed shape
 * from device to device rather than just fitting differently.
 *
 * WHAT REPLACES IT
 *
 * `useResponsive()` in `./useResponsive`, which does the two things that
 * genuinely depend on the window:
 *
 *   - breakpoints, so the dashboard grid goes from two columns to three and
 *     a form stops stretching past a readable measure on a tablet;
 *   - the side gutter, which is the one measurement that IS the window.
 *
 * It reads `useWindowDimensions()`, so a component re-renders and re-measures
 * when the window changes. Spacing stays on a fixed 4pt grid, and layout
 * flexes the way flexbox already flexes.
 *
 * WHY THESE FUNCTIONS STILL EXIST
 *
 * Deleting them would mean editing 1,502 call sites in one change, with no
 * way to check the result on a device. Keeping them as identity functions
 * fixes every one of those call sites at once — each now renders at the size
 * the designer drew — and the file can be retired gradually as screens move
 * to `useResponsive`.
 *
 * NEW CODE SHOULD NOT IMPORT FROM HERE. Use `space` and `radius` from
 * `./tokens` for sizes and `useResponsive().type()` for text.
 */
import type { ScaledSize } from 'react-native';
import { Dimensions } from 'react-native';

/**
 * The canvas the designs were drawn on — `designSize: Size(383, 852)` in
 * app.dart. Kept for reference; nothing divides by it any more.
 */
export const DESIGN_WIDTH = 383;
export const DESIGN_HEIGHT = 852;

/**
 * The largest OS font-scale multiplier the layouts honour.
 *
 * Both platforms let a user enlarge text system-wide, and React Native
 * applies that multiplier on top of whatever `fontSize` we set. Accessibility
 * settings must be respected, but iOS accessibility sizes reach about 3.1x,
 * which overflows a fixed-height row or button. Clamping keeps large-text
 * users supported while the screen stays usable.
 *
 * Applied globally in `src/app/_layout.tsx`.
 */
export const MAX_FONT_SCALE = 1.3;

/**
 * A size, in dp, unchanged.
 *
 * `PixelRatio.roundToNearestPixel` is gone with the multiplication: there is
 * nothing to round. Passing an integer through it was a no-op, and passing a
 * fraction through it quantised a half-pixel border to either 0 or 1 physical
 * pixel depending on the device's density — which is how hairlines
 * disappeared on some phones. `StyleSheet.hairlineWidth` is the right tool
 * for those and is used directly now.
 */
const asIs = (size: number): number => size;

/** `.w` — a horizontal size. */
export const scaleWidth = asIs;
/** `.h` — a vertical size. */
export const scaleHeight = asIs;
/** `.r` — a radius or padding. */
export const scaleRadius = asIs;
/** `.sp` — a font size. */
export const scaleFont = asIs;
/** `.spMin` — a font size. Was capped at the design size; nothing scales now. */
export const scaleFontMin = asIs;

/** Short aliases, matching the original Dart call sites. */
export const w = scaleWidth;
export const h = scaleHeight;
export const r = scaleRadius;
export const sp = scaleFont;
export const spMin = scaleFontMin;

/**
 * The live window, for the few places that genuinely need a number outside a
 * component and cannot use the hook.
 *
 * Read on every call rather than cached. The cache was the bug: it was
 * populated at import and refreshed by a listener that most styles had
 * already read past.
 */
export const screenWidth = (): number => Dimensions.get('window').width;
export const screenHeight = (): number => Dimensions.get('window').height;

/**
 * Is this a tablet-shaped window?
 *
 * Prefer `useResponsive().isExpanded`, which re-renders when the window
 * changes. This reads the window each call, so it is at least correct at the
 * moment it is called — but a style built from it still will not update.
 */
export const isTablet = (): boolean => Dimensions.get('window').width >= 600;

/**
 * Previously subscribed to dimension changes to refresh the cache above.
 *
 * There is no cache to refresh any more. Kept as a no-op because
 * `src/app/_layout.tsx` calls it on mount and expects a cleanup function
 * back; removing it is a separate change to the app's root.
 */
export function subscribeToDimensions(): () => void {
  return () => {};
}

/**
 * Was a test seam for driving the scale functions from a fake screen.
 *
 * Nothing scales, so there is nothing to drive. Kept so the existing tests
 * compile; they now assert that sizes pass through unchanged.
 */
export function __setScreenForTest(_next: ScaledSize): void {
  // no-op
}

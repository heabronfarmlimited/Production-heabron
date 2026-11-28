/**
 * Sizes pass through unchanged, and nothing reads a stale screen.
 *
 * WHAT THIS FILE USED TO TEST
 *
 * That `h`, `w`, `r`, `sp` and `spMin` multiplied by a screen ratio, and
 * that the ratio stayed inside a clamp. Those assertions all passed, and the
 * thing they were guarding was itself the bug:
 *
 *   - the ratio came from a `screen` variable populated at module import and
 *     refreshed by a `Dimensions` listener. Nearly every call site reads the
 *     result inside `StyleSheet.create`, which runs once, so the refresh
 *     reached almost nothing. The old module said so in a comment and called
 *     it acceptable because "every screen here" is rotation-locked — which
 *     Android split-screen, a Fold unfolding, and iPad Split View all
 *     disprove without rotating anything.
 *
 *   - and multiplying was wrong anyway. A comfortable gap is 8pt on a 360pt
 *     phone and 8pt on a 1194pt tablet; what differs is how much fits beside
 *     it. The clamp the old tests checked only limited how wrong it got.
 *
 * So the functions are identity now, and these tests pin that down —
 * including the part that matters most: that a size does NOT change when the
 * window does, because a layout whose paddings move with the window cannot
 * be designed.
 */
import { Dimensions } from 'react-native';

import {
  DESIGN_HEIGHT,
  DESIGN_WIDTH,
  MAX_FONT_SCALE,
  h,
  isTablet,
  r,
  sp,
  spMin,
  subscribeToDimensions,
  w,
} from '../responsive';

/** The real device range this app ships to. */
const DEVICES = {
  androidSmall: { width: 320, height: 640, scale: 2, fontScale: 1 },
  android: { width: 360, height: 800, scale: 3, fontScale: 1 },
  iphoneSE: { width: 375, height: 667, scale: 2, fontScale: 1 },
  reference: { width: 393, height: 852, scale: 3, fontScale: 1 },
  proMax: { width: 430, height: 932, scale: 3, fontScale: 1 },
  foldOpen: { width: 673, height: 841, scale: 2.6, fontScale: 1 },
  tablet: { width: 834, height: 1112, scale: 2, fontScale: 1 },
} as const;

function withWindow(size: { width: number; height: number }, run: () => void) {
  const spy = jest.spyOn(Dimensions, 'get').mockReturnValue({
    ...size,
    scale: 2,
    fontScale: 1,
  });
  try {
    run();
  } finally {
    spy.mockRestore();
  }
}

describe('sizes', () => {
  it('returns exactly what it is given', () => {
    for (const size of [0, 1, 2, 4, 8, 12, 14, 16, 20, 24, 32, 48, 100, 0.5, 1.5]) {
      expect(w(size)).toBe(size);
      expect(h(size)).toBe(size);
      expect(r(size)).toBe(size);
      expect(sp(size)).toBe(size);
      expect(spMin(size)).toBe(size);
    }
  });

  it('a size does not change when the window does', () => {
    // The whole point. On every device in the range, a 16pt padding is 16pt.
    // Under the old module this produced 13.6 on a 320pt Android and 20 on a
    // tablet, so the rhythm of a screen changed shape device to device.
    const seen = new Set<number>();
    for (const device of Object.values(DEVICES)) {
      withWindow(device, () => {
        seen.add(h(16));
        seen.add(w(16));
        seen.add(r(12));
        seen.add(spMin(14));
      });
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([12, 14, 16]);
  });

  it('text is never shrunk on a short screen', () => {
    // The concrete regression: `spMin` took min(widthRatio, heightRatio),
    // the design height is 852, so on a 667pt iPhone SE every text style
    // rendered at 0.78x — a 14pt body at 11pt — and at 0.75x on a 640pt
    // Android. That is the device class this app is built for, used
    // outdoors.
    for (const device of [DEVICES.iphoneSE, DEVICES.androidSmall, DEVICES.android]) {
      withWindow(device, () => {
        expect(spMin(14)).toBe(14);
        expect(sp(16)).toBe(16);
      });
    }
  });

  it('nothing is quantised to a physical pixel', () => {
    // `PixelRatio.roundToNearestPixel` is gone. On a 2x device it snapped a
    // 0.5pt hairline to 0.5, and on a 2.6x one to 0.38 — which is how
    // dividers vanished on some handsets. StyleSheet.hairlineWidth handles
    // those now.
    withWindow(DEVICES.foldOpen, () => {
      expect(r(0.5)).toBe(0.5);
      expect(h(1.5)).toBe(1.5);
    });
  });
});

describe('the window helpers', () => {
  it('isTablet reads the window at the moment it is called, not at import', () => {
    // The old implementation compared against the cached `screen`, so a
    // window that had grown since launch still reported phone.
    withWindow(DEVICES.android, () => expect(isTablet()).toBe(false));
    withWindow(DEVICES.tablet, () => expect(isTablet()).toBe(true));
    withWindow(DEVICES.foldOpen, () => expect(isTablet()).toBe(true));
    // Exactly on the boundary counts as expanded.
    withWindow({ width: 600, height: 900 }, () => expect(isTablet()).toBe(true));
    withWindow({ width: 599, height: 900 }, () => expect(isTablet()).toBe(false));
  });

  it('subscribeToDimensions is a no-op that still returns a cleanup', () => {
    // There is no cache left to refresh, but the app root calls this on
    // mount and calls what it returns on unmount.
    const stop = subscribeToDimensions();
    expect(typeof stop).toBe('function');
    expect(() => stop()).not.toThrow();
  });
});

describe('constants', () => {
  it('keeps the design canvas recorded', () => {
    // Nothing divides by these any more; they document what the layouts
    // were drawn against, which is the only reason the numbers in the
    // screens are the numbers they are.
    expect(DESIGN_WIDTH).toBe(383);
    expect(DESIGN_HEIGHT).toBe(852);
  });

  it('caps the OS font multiplier without disabling it', () => {
    // iOS accessibility sizes reach about 3.1x, which overflows a
    // fixed-height row. A cap below 1 would be ignoring the setting
    // outright, which is not acceptable either.
    expect(MAX_FONT_SCALE).toBeGreaterThan(1);
    expect(MAX_FONT_SCALE).toBeLessThanOrEqual(1.5);
  });
});

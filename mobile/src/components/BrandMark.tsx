/**
 * The Heabron CoopScore logo.
 *
 * WHY THIS COMPONENT EXISTS
 *
 * The redesign replaced the stretched `app_bar_bg.png` header on the auth
 * screens with a green square holding a generic sprout glyph. That fixed
 * the header — a stock photograph took 180pt of the only screen an agent
 * sees before they can work — but it also removed the brand from the
 * sign-in flow, which was not the intention and is wrong on its own terms:
 * the one place an app must identify itself is the screen where somebody is
 * about to type a password into it.
 *
 * `logo_icon.svg` and `logo_text_icon.svg` were in the project the whole
 * time and nothing imported them. They are the real mark, they are vector,
 * so they are sharp at any size on any density, and they carry the actual
 * brand colours rather than an approximation of them.
 *
 * `mark` is the symbol alone, for a tight space. `full` is the lockup for
 * the top of an auth screen.
 *
 * `full` renders `logo_text_icon.svg` ON ITS OWN, not the symbol with the
 * wordmark under it. The wordmark file already contains the sunburst — six
 * orange petals above the 'b' — so drawing both stacked the symbol twice,
 * once large and once small, which is what the first version of this
 * component did and what a render of it showed.
 */
import { StyleSheet, View } from 'react-native';

import LogoIcon from '../assets/icons/logo_icon.svg';
import LogoText from '../assets/icons/logo_text_icon.svg';

export interface BrandMarkProps {
  /** Rendered height in dp. The width follows the artwork’s aspect ratio. */
  size?: number;
  /** `mark` is the symbol alone; `full` is the symbol-plus-wordmark lockup. */
  variant?: 'mark' | 'full';
}

/** The symbol's own aspect ratio, from its viewBox (43 x 48). */
const MARK_RATIO = 43 / 48;
/** The lockup's, from its viewBox (210 x 100). */
const LOCKUP_RATIO = 210 / 100;

export function BrandMark({ size = 48, variant = 'mark' }: BrandMarkProps) {
  if (variant === 'full') {
    const height = size;
    return (
      <View
        style={styles.root}
        accessible
        accessibilityRole="image"
        accessibilityLabel="Heabron CoopScore"
      >
        <LogoText width={Math.round(height * LOCKUP_RATIO)} height={height} />
      </View>
    );
  }

  return (
    <View
      style={styles.root}
      accessible
      accessibilityRole="image"
      accessibilityLabel="Heabron CoopScore"
    >
      <LogoIcon width={Math.round(size * MARK_RATIO)} height={size} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignItems: 'flex-start' },
});

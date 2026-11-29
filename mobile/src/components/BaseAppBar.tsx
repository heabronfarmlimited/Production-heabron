/**
 * App bar + back buttons — ported from lib/src/shared/base_appbar.dart and the
 * `AppBackButton` / `AuthBackButton` widgets in app_button.dart.
 *
 * `Screen`'s own `title` / `onBack` props are what new code uses. This bar is
 * still on the screens that have not moved, so it is rebuilt on the tokens to
 * match rather than left as the Dart port.
 *
 * WHAT WAS WRONG
 *
 *   The back arrow was drawn with two Views — a 2pt-bordered square rotated
 *   45° with a 2pt bar across it — "so no icon font is needed". The app has
 *   had an icon set since the redesign, and the hand-drawn version has
 *   problems the real glyph does not: the strokes are 2pt regardless of the
 *   size asked for, so at 12pt it is a blob and at 20pt it is thin; the
 *   rotated square's corners overshoot its own box; and the colour is
 *   applied to three separate views that can disagree.
 *
 *   The target was 30×30 with `hitSlop={8}` — 46pt, under the 48 minimum,
 *   and `backPlain` was 30pt wide with no height at all, so the touchable
 *   area was however tall the arrow happened to be.
 *
 *   The title was 20pt semi-bold `headlineMedium`, the same size as the
 *   screen headings underneath it, so every screen said its name twice at
 *   the same weight.
 */
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { HIT, palette, radius, space, theme } from '../core/theme/tokens';
import { fontWeights } from '../core/theme/typography';
import { staticType } from '../core/theme/useResponsive';

import { Icon } from './Icon';

export interface BaseAppBarProps {
  title?: string;
  titleWidget?: ReactNode;
  actions?: ReactNode;
  leading?: ReactNode;
  centerTitle?: boolean;
  /** Hides the default back button. */
  hideBack?: boolean;
}

export function BaseAppBar({
  title,
  titleWidget,
  actions,
  leading,
  centerTitle = false,
  hideBack = false,
}: BaseAppBarProps) {
  return (
    <View style={styles.bar}>
      <View style={styles.leading}>{leading ?? (hideBack ? null : <AppBackButton />)}</View>

      <View style={[styles.titleWrap, centerTitle && styles.titleCentered]}>
        {titleWidget ??
          (title ? (
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
          ) : null)}
      </View>

      <View style={styles.actions}>{actions}</View>
    </View>
  );
}

/**
 * `AppBackButton` — plain arrow, pops if possible.
 * `hasBackground` renders it on a sunken circle.
 */
export function AppBackButton({
  onPress,
  color,
  hasBackground = false,
}: {
  onPress?: () => void;
  color?: string;
  hasBackground?: boolean;
}) {
  const router = useRouter();
  const handle = onPress ?? (() => router.back());

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Go back"
      onPress={handle}
      hitSlop={8}
      style={({ pressed }) => [
        styles.backTarget,
        hasBackground && styles.backCircle,
        pressed && styles.pressed,
      ]}
    >
      <Icon.Back size={24} color={color ?? theme.text} />
    </Pressable>
  );
}

/**
 * `AuthBackButton` — circular translucent button used on the auth screens,
 * where it sits over the brand-green header rather than on white.
 */
export function AuthBackButton({ onPress }: { onPress?: () => void }) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Go back"
      onPress={onPress ?? (() => router.back())}
      hitSlop={8}
      style={({ pressed }) => [styles.backTarget, styles.authBack, pressed && styles.pressed]}
    >
      <Icon.Back size={22} color={theme.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingHorizontal: space.base,
    backgroundColor: theme.surface,
  },
  leading: { minWidth: 32 },
  titleWrap: { flex: 1, paddingHorizontal: space.sm },
  titleCentered: { alignItems: 'center' },
  title: {
    ...staticType('subheading'),
    fontFamily: fontWeights.semiBold,
    color: theme.text,
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.xs },

  // A full 48pt target, pulled left by the bar's own padding so the glyph
  // still lines up with the content below it.
  backTarget: {
    width: HIT,
    height: HIT,
    marginLeft: -space.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backCircle: {
    borderRadius: radius.full,
    backgroundColor: palette.surfaceSunken,
    marginLeft: 0,
  },
  authBack: {
    borderRadius: radius.full,
    backgroundColor: 'rgba(255, 255, 255, 0.82)',
    marginLeft: 0,
  },
  pressed: { opacity: 0.7 },
});

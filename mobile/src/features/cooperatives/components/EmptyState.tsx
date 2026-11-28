/**
 * List empty state — the `Center(child: Text(...))` the Flutter lists used,
 * plus the optional 64px glyph `FarmersView` showed above its message.
 *
 * NOTE — duplicates nothing yet, but it is the shape CONVENTIONS.md's screen
 * pattern references. Move to `src/components` once a second module needs it.
 */
import type { ComponentType } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { IconProps } from '../../../components/Icon';
import { colors } from '../../../core/theme/colors';
import { h, r, spMin } from '../../../core/theme/responsive';
import { palette, radius, theme } from '../../../core/theme/tokens';
import { textTheme } from '../../../core/theme/typography';

export interface EmptyStateProps {
  text: string;
  /**
   * Drawn above the text.
   *
   * Was `glyph?: string`, rendered at 48pt — the call site passed '🏘', a
   * houses emoji at the size of a headline, as the entire illustration for
   * an empty cooperatives list. An icon component instead, so it inherits
   * the app's stroke and colour and a string cannot be passed by mistake.
   */
  icon?: ComponentType<IconProps>;
  /** Fills the remaining space — use inside a flexed list. */
  fill?: boolean;
}

export function EmptyState({ text, icon: IconCmp, fill = true }: EmptyStateProps) {
  return (
    <View style={[styles.container, fill && styles.fill]}>
      {IconCmp ? (
        <>
          <View style={styles.mark}>
            <IconCmp size={22} color={theme.textFaint} />
          </View>
          <View style={{ height: h(12) }} />
        </>
      ) : null}
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: r(40),
    paddingHorizontal: r(16),
  },
  fill: {
    flex: 1,
  },
  mark: {
    width: 48,
    height: 48,
    borderRadius: radius.full,
    backgroundColor: palette.surfaceSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    ...textTheme.bodyMedium,
    fontSize: spMin(14),
    color: colors.secondary400,
    textAlign: 'center',
  },
});

/**
 * The dashboard's two tile types.
 *
 * WHAT CHANGED
 *
 * `ActionCard` took its icon as a `ReactNode` and every call site passed a
 * `<Text>` holding an emoji — 🏢, 🧑‍🌾, 🌾, 🚚, 📤, 🔄. Six quick actions,
 * six emoji, each drawn by a different OEM's font, which is why the home
 * screen of this app looked different on a Samsung and a Tecno. The prop is
 * now an icon component, so a caller cannot pass an emoji by accident.
 *
 * `StatTile` had three tones — neutral, attention, problem — rendered as
 * three background washes. A row of three washed tiles is loud and says
 * nothing: a tile showing 0 failures was washed the same as one showing 12
 * until the count crossed zero, so the colour read as decoration. Here the
 * NUMBER carries the tone and the tile stays white, which leaves the colour
 * meaning something on the one tile that has a problem.
 */
import type { ComponentType } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { IconProps } from '../../../components/Icon';
import { Metric } from '../../../components/ui/Status';
import { palette, radius, space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';

export type TileTone = 'neutral' | 'attention' | 'problem';

/**
 * A count, with what it counts under it.
 *
 * Tapping goes to the list the number came from — a count an agent cannot
 * open is trivia, and "3 failed to sync" is the one number on this screen
 * they need to act on.
 */
export function StatTile({
  label,
  value,
  caption,
  tone = 'neutral',
  onPress,
  testID,
}: {
  label: string;
  value: string;
  caption?: string;
  tone?: TileTone;
  onPress?: () => void;
  testID?: string;
}) {
  const metricTone = tone === 'problem' ? 'bad' : tone === 'attention' ? 'wait' : 'default';

  /*
   * No chevron.
   *
   * It was drawn top-right and cost about 20pt of a tile that is already
   * half a 360pt screen, which clipped the caption — "Held until you have
   * signal" came out as "Held until you have signa". A chevron on a tile is
   * decoration anyway: the pressed state says it is tappable, and the
   * accessibility label says so to a screen reader.
   */
  const body = <Metric value={value} label={label} caption={caption} tone={metricTone} />;

  if (!onPress) {
    return <View style={[styles.tile, styles.tileFlex]} testID={testID}>{body}</View>;
  }

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${value} ${label}${caption ? `. ${caption}` : ''}`}
      style={({ pressed }) => [styles.tile, styles.tileFlex, pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  );
}

/**
 * One of the things an agent can start from here.
 *
 * Icon left, label right, on one line — not a centred icon above centred
 * text. A two-line centred card forces the eye to stop at each one; a left
 * column of icons lets it run down the list, which is how someone looking
 * for "Log delivery" actually reads six options.
 */
export function ActionCard({
  icon: IconCmp,
  title,
  onPress,
  testID,
}: {
  icon: ComponentType<IconProps>;
  title: string;
  onPress: () => void;
  testID?: string;
}) {
  const { type } = useResponsive();

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={({ pressed }) => [styles.action, pressed && styles.pressed]}
    >
      <View style={styles.actionMark}>
        <IconCmp size={20} color={theme.actionPrimary} />
      </View>
      <Text numberOfLines={2} style={[type('label'), styles.actionTitle]}>
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    padding: space.md,
    minHeight: 92,
    justifyContent: 'center',
  },
  tileFlex: { flex: 1 },

  action: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
    minHeight: 64,
  },
  actionMark: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    backgroundColor: palette.forest50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTitle: { flex: 1, color: theme.text, fontFamily: fontWeights.semiBold },

  pressed: { backgroundColor: palette.surfaceSunken },
});

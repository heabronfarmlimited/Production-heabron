/**
 * The containers everything else sits in: Screen, Card, Section, ListRow.
 *
 * WHAT THIS REPLACES
 *
 * Every screen built its own scaffold — its own SafeAreaView usage, its own
 * horizontal padding (16, 18, 20 and 24 all appeared), its own ScrollView
 * props — and every card carried the same 21px/20%-opacity Material shadow,
 * so nothing on a screen was raised relative to anything else and the whole
 * thing read as slightly blurred.
 *
 * Here a card has a border and no shadow. Depth is reserved for things that
 * genuinely float: a sheet, a menu, a bar pinned over scrolling content.
 *
 * `Screen` is also where the app becomes usable on a tablet or an unfolded
 * foldable: content is held to a readable measure and centred, instead of
 * stretching a form field to 900pt and making the agent's eye travel the
 * whole way back for the next label.
 */
import type { ReactNode } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { HIT, palette, radius, space, theme } from '../../core/theme/tokens';
import { fontWeights } from '../../core/theme/typography';
import { useResponsive } from '../../core/theme/useResponsive';
import { Icon } from '../Icon';

/* ───────────────────────────────────────────── Screen */

export interface ScreenProps {
  children: ReactNode;
  /** Scrolls its content. Off for screens that manage their own list. */
  scroll?: boolean;
  /** Pull-to-refresh. Only meaningful with `scroll`. */
  onRefresh?: () => void;
  refreshing?: boolean;
  /** Removes the side gutter, for a full-bleed list or map. */
  bleed?: boolean;
  /** Which safe-area edges to inset. Bottom is off where a tab bar sits. */
  edges?: readonly Edge[];
  /**
   * A title bar above the content.
   *
   * `title` alone draws the bar with no back control, which is right for a
   * tab root. With `onBack` it draws the back control too — and that is the
   * only thing that draws it, so a screen that cannot be left does not show
   * an arrow that does nothing, which is what `BaseAppBar` did on every
   * step of the consent flow.
   */
  title?: string;
  onBack?: () => void;
  /** Controls on the right of the title bar. */
  actions?: ReactNode;
  /** Sits above the scrolling area — a header that should not scroll away. */
  header?: ReactNode;
  /** Pinned to the bottom — the screen's primary action. */
  footer?: ReactNode;
  background?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function Screen({
  children,
  scroll = true,
  onRefresh,
  refreshing = false,
  bleed = false,
  edges = ['top'],
  title,
  onBack,
  actions,
  header,
  footer,
  background = theme.canvas,
  style,
  testID,
}: ScreenProps) {
  const { gutter, contentWidth, isExpanded, type } = useResponsive();

  // On a wide window the content column is centred rather than stretched.
  // On a phone `contentWidth` is just the window minus the gutters, so this
  // costs nothing there.
  const column: ViewStyle = isExpanded
    ? { width: contentWidth, alignSelf: 'center' }
    : { alignSelf: 'stretch' };

  const pad: ViewStyle = bleed ? {} : { paddingHorizontal: gutter };

  const body = (
    <View style={[styles.flex, column, pad]}>{children}</View>
  );

  return (
    <SafeAreaView edges={edges} style={[styles.flex, { backgroundColor: background }, style]} testID={testID}>
      {title || onBack || actions ? (
        <View style={[styles.topBar, column, { paddingHorizontal: gutter }]}>
          {onBack ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={onBack}
              hitSlop={12}
              style={({ pressed }) => [styles.backHit, pressed && styles.dim]}
            >
              <Icon.Back size={24} color={theme.text} />
            </Pressable>
          ) : null}
          <Text style={[type('subheading'), styles.topTitle]} numberOfLines={1}>
            {title ?? ''}
          </Text>
          {actions}
        </View>
      ) : null}
      {header}
      {scroll ? (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollBody}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={theme.actionPrimary}
                colors={[theme.actionPrimary]}
              />
            ) : undefined
          }
        >
          {body}
        </ScrollView>
      ) : (
        body
      )}
      {footer ? (
        <View style={[styles.footer, column, pad]}>{footer}</View>
      ) : null}
    </SafeAreaView>
  );
}

/* ───────────────────────────────────────────── Card */

export interface CardProps {
  children: ReactNode;
  /** Makes the whole card tappable. Gets a pressed state and a role. */
  onPress?: () => void;
  /** Removes the inner padding, for a card whose child is an image or list. */
  flush?: boolean;
  /** Tints the card for a status. Used sparingly — one per screen at most. */
  tone?: 'default' | 'good' | 'wait' | 'bad';
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityLabel?: string;
}

export function Card({
  children,
  onPress,
  flush = false,
  tone = 'default',
  style,
  testID,
  accessibilityLabel,
}: CardProps) {
  const toneStyle = TONE_SURFACE[tone];
  const content = (
    <View style={[styles.card, toneStyle, !flush && styles.cardPad, style]}>{children}</View>
  );

  if (!onPress) return content;

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        styles.card,
        toneStyle,
        !flush && styles.cardPad,
        pressed && styles.cardPressed,
        style,
      ]}
    >
      {children}
    </Pressable>
  );
}

const TONE_SURFACE: Record<string, ViewStyle> = {
  default: { backgroundColor: theme.surface, borderColor: theme.border },
  good: { backgroundColor: theme.goodSoft, borderColor: palette.forest200 },
  wait: { backgroundColor: theme.waitSoft, borderColor: palette.amber100 },
  bad: { backgroundColor: theme.badSoft, borderColor: palette.rust100 },
};

/* ───────────────────────────────────────────── Section */

/**
 * A heading over a group, with an optional action on the right.
 *
 * Replaces the pattern of a small tracked-out label above a larger heading,
 * which appeared on six screens. Two lines of text saying one thing is the
 * commonest way an interface announces that nobody edited it.
 */
export function Section({
  title,
  caption,
  action,
  children,
  style,
}: {
  title: string;
  caption?: string;
  action?: { label: string; onPress: () => void };
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { type } = useResponsive();

  return (
    <View style={[styles.section, style]}>
      <View style={styles.sectionHead}>
        <View style={styles.flexShrink}>
          <Text style={[type('heading'), styles.sectionTitle]}>{title}</Text>
          {caption ? (
            <Text style={[type('caption'), styles.sectionCaption]}>{caption}</Text>
          ) : null}
        </View>
        {action ? (
          <Pressable
            onPress={action.onPress}
            accessibilityRole="button"
            hitSlop={12}
            style={({ pressed }) => pressed && styles.dim}
          >
            <Text style={[type('label'), styles.sectionAction]}>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/* ───────────────────────────────────────────── ListRow */

/**
 * One row of a list: a leading element, two lines of text, a trailing
 * element, and a chevron if it navigates.
 *
 * Five screens each wrote this from scratch, with row heights of 56, 64, 68,
 * 72 and "whatever the content came to". A list that changes rhythm between
 * screens is the clearest sign of a product assembled rather than designed.
 */
export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  onPress,
  last = false,
  testID,
}: {
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  /** Drops the divider under the last row of a group. */
  last?: boolean;
  testID?: string;
}) {
  const { type } = useResponsive();

  const inner = (
    <View style={[styles.row, !last && styles.rowDivider]}>
      {leading ? <View style={styles.rowLeading}>{leading}</View> : null}
      <View style={styles.flexShrink}>
        <Text numberOfLines={1} style={[type('subheading'), styles.rowTitle]}>
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} style={[type('caption'), styles.rowSubtitle]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <View style={styles.rowTrailing}>
        {trailing}
        {onPress ? <Icon.Next size={18} color={theme.textFaint} /> : null}
      </View>
    </View>
  );

  if (!onPress) return inner;

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => pressed && styles.rowPressed}
    >
      {inner}
    </Pressable>
  );
}

/* ───────────────────────────────────────────── EmptyState */

/**
 * What a screen shows when there is nothing on it.
 *
 * The empty states it replaces were a large emoji over the words "No data".
 * An empty list is the most common first experience of a screen and the one
 * chance to say what the screen is for — so this one names the thing that
 * is missing and offers the action that creates it.
 */
export function EmptyState({
  title,
  body,
  action,
  icon: IconCmp = Icon.Info,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
  icon?: (p: { size?: number; color?: string }) => ReactNode;
}) {
  const { type } = useResponsive();

  return (
    <View style={styles.empty}>
      <View style={styles.emptyMark}>
        <IconCmp size={22} color={theme.textFaint} />
      </View>
      <Text style={[type('subheading'), styles.emptyTitle]}>{title}</Text>
      {body ? <Text style={[type('body'), styles.emptyBody]}>{body}</Text> : null}
      {action ? <View style={styles.emptyAction}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexShrink: { flex: 1, minWidth: 0 },
  dim: { opacity: 0.6 },

  scrollBody: { paddingBottom: space.xxxl, flexGrow: 1 },

  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
  },
  // 48pt of target around a 24pt arrow, pulled left by the gutter so the
  // glyph itself still lines up with the content below it.
  backHit: {
    width: HIT,
    height: HIT,
    marginLeft: -space.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: { flex: 1, color: theme.text, fontFamily: fontWeights.semiBold },

  footer: {
    paddingTop: space.md,
    paddingBottom: space.base,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.border,
    backgroundColor: theme.surface,
  },

  card: {
    borderRadius: radius.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cardPad: { padding: space.base },
  cardPressed: { backgroundColor: palette.surfaceSunken },

  section: { marginTop: space.xl },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: space.md,
    marginBottom: space.md,
  },
  sectionTitle: { fontFamily: fontWeights.semiBold, color: theme.text },
  sectionCaption: { color: theme.textMuted, marginTop: space.xxs },
  sectionAction: { fontFamily: fontWeights.semiBold, color: theme.textLink },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    minHeight: 64,
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.border,
  },
  rowPressed: { backgroundColor: palette.surfaceSunken },
  rowLeading: { width: 40, alignItems: 'center' },
  rowTitle: { fontFamily: fontWeights.semiBold, color: theme.text },
  rowSubtitle: { color: theme.textMuted, marginTop: space.xxs },
  rowTrailing: { flexDirection: 'row', alignItems: 'center', gap: space.sm },

  empty: { alignItems: 'center', paddingVertical: space.xxxl, paddingHorizontal: space.lg },
  emptyMark: {
    width: 48,
    height: 48,
    borderRadius: radius.full,
    backgroundColor: palette.surfaceSunken,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.base,
  },
  emptyTitle: { fontFamily: fontWeights.semiBold, color: theme.text, textAlign: 'center' },
  emptyBody: {
    color: theme.textMuted,
    textAlign: 'center',
    marginTop: space.xs,
    maxWidth: 320,
  },
  emptyAction: { marginTop: space.lg, alignSelf: 'stretch', maxWidth: 280 },
});

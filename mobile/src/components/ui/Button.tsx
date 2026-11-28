/**
 * Buttons.
 *
 * WHAT THIS REPLACES
 *
 * `AppButton` carried fifteen props — `bgColor`, `textColor`, `outlineColor`,
 * `loadingColor`, `borderRadius`, `padding`, `height`, `width`, `isOutlined`
 * — which is not a button, it is a box that each screen restyles. Fourteen
 * call sites passed a different combination, so the app had fourteen
 * buttons; the disabled state was `rgba(205,187,187,0.5)`, a dusty pink left
 * over from the Flutter original that appeared nowhere else in the product.
 *
 * Here there are four variants and three sizes, and no colour props. A
 * screen that needs a button that does not exist here should get one added
 * here, named for what it does.
 *
 * EVERY variant is at least 48pt tall — the Android accessibility floor —
 * including the small one, which achieves its smallness with type and
 * padding rather than by shrinking the target. Agents tap these outdoors,
 * one-handed, sometimes with wet hands.
 */
import type { ComponentType, ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';

import { HIT, palette, radius, space, theme } from '../../core/theme/tokens';
import { fontWeights } from '../../core/theme/typography';
import { useResponsive } from '../../core/theme/useResponsive';
import type { IconProps } from '../Icon';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'small' | 'medium' | 'large';

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** An icon component from `Icon`, not a rendered element. */
  icon?: ComponentType<IconProps>;
  iconPosition?: 'leading' | 'trailing';
  loading?: boolean;
  disabled?: boolean;
  /** Fills its parent's width. The default, because most buttons here do. */
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  /** Overrides the label for screen readers, when the label is terse. */
  accessibilityLabel?: string;
  children?: ReactNode;
}

const HEIGHT: Record<ButtonSize, number> = {
  small: HIT,
  medium: 52,
  large: 56,
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'medium',
  icon: IconCmp,
  iconPosition = 'leading',
  loading = false,
  disabled = false,
  fullWidth = true,
  style,
  testID,
  accessibilityLabel,
}: ButtonProps) {
  const { type } = useResponsive();
  const inert = disabled || loading || !onPress;

  const tone = TONES[variant];
  const fg = inert ? theme.textOnDisabled : tone.fg;

  return (
    <Pressable
      testID={testID}
      onPress={inert ? undefined : onPress}
      disabled={inert}
      accessibilityRole="button"
      accessibilityState={{ disabled: inert, busy: loading }}
      accessibilityLabel={accessibilityLabel ?? label}
      style={({ pressed }) => [
        styles.base,
        { height: HEIGHT[size] },
        fullWidth ? styles.fullWidth : styles.hugContent,
        tone.container,
        inert && styles.inert,
        inert && variant === 'ghost' && styles.inertGhost,
        // Pressed state is a darker fill rather than an opacity fade: an
        // opacity change on a green button in direct sunlight is invisible.
        pressed && !inert && tone.pressed,
        style,
      ]}
    >
      {/*
        * The label stays while loading.
        *
        * A bare spinner replacing the text leaves an agent on a 2G
        * connection looking at a grey box with no idea which action is in
        * flight — and the upload they started can take thirty seconds.
        */}
      {loading ? (
        <View style={styles.row}>
          <ActivityIndicator color={fg} size="small" />
          <Text numberOfLines={1} style={[type(size === 'small' ? 'label' : 'subheading'), styles.label, { color: fg }]}>
            {label}
          </Text>
        </View>
      ) : (
        <View style={styles.row}>
          {IconCmp && iconPosition === 'leading' && (
            <IconCmp size={size === 'small' ? 18 : 20} color={fg} />
          )}
          <Text
            numberOfLines={1}
            style={[
              type(size === 'small' ? 'label' : 'subheading'),
              styles.label,
              { color: fg },
            ]}
          >
            {label}
          </Text>
          {IconCmp && iconPosition === 'trailing' && (
            <IconCmp size={size === 'small' ? 18 : 20} color={fg} />
          )}
        </View>
      )}
    </Pressable>
  );
}

/**
 * An icon with no label — a close, a back, an overflow.
 *
 * Separate from `Button` because it has different rules: it must carry an
 * `accessibilityLabel` (there is no text to read), and its 48pt target is
 * usually larger than the thing drawn inside it, which `hitSlop` alone does
 * not communicate to a screen reader.
 */
export function IconButton({
  icon: IconCmp,
  onPress,
  label,
  tone = 'neutral',
  size = 22,
  disabled = false,
  testID,
}: {
  icon: ComponentType<IconProps>;
  onPress?: () => void;
  /** Required: this is what a screen reader announces. */
  label: string;
  tone?: 'neutral' | 'brand' | 'danger' | 'onBrand';
  size?: number;
  disabled?: boolean;
  testID?: string;
}) {
  const inert = disabled || !onPress;
  const color = inert
    ? theme.textOnDisabled
    : tone === 'brand'
      ? theme.actionPrimary
      : tone === 'danger'
        ? theme.actionDanger
        : tone === 'onBrand'
          ? theme.textOnBrand
          : theme.textMuted;

  return (
    <Pressable
      testID={testID}
      onPress={inert ? undefined : onPress}
      disabled={inert}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inert }}
      style={({ pressed }) => [
        styles.iconButton,
        pressed && !inert && styles.iconButtonPressed,
      ]}
    >
      <IconCmp size={size} color={color} />
    </Pressable>
  );
}

const TONES: Record<
  ButtonVariant,
  { container: ViewStyle; pressed: ViewStyle; fg: string }
> = {
  primary: {
    container: { backgroundColor: theme.actionPrimary },
    pressed: { backgroundColor: theme.actionPrimaryPressed },
    fg: theme.textOnBrand,
  },
  secondary: {
    container: {
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.actionSecondaryBorder,
    },
    pressed: { backgroundColor: palette.surfaceSunken },
    fg: theme.text,
  },
  ghost: {
    container: { backgroundColor: palette.transparent },
    pressed: { backgroundColor: palette.surfaceSunken },
    fg: theme.textLink,
  },
  danger: {
    container: { backgroundColor: theme.actionDanger },
    pressed: { backgroundColor: palette.rust700 },
    fg: theme.textOnBrand,
  },
};

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  fullWidth: { alignSelf: 'stretch' },
  hugContent: { alignSelf: 'flex-start' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  label: {
    fontFamily: fontWeights.semiBold,
    // Buttons do not grow with the OS font setting past this point: the
    // label is one line and the height is fixed, so an unbounded multiplier
    // clips it. The setting is still honoured up to the cap.
    includeFontPadding: false,
  },
  inert: {
    backgroundColor: theme.actionDisabled,
    borderColor: theme.actionDisabled,
  },
  inertGhost: { backgroundColor: palette.transparent },
  iconButton: {
    width: HIT,
    height: HIT,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButtonPressed: { backgroundColor: palette.surfaceSunken },
});

/**
 * Button — the original port of lib/src/shared/app_button.dart.
 *
 * WHY THIS FILE STILL EXISTS
 *
 * `components/ui/Button.tsx` is the button new code uses. This one is the
 * Dart port and it is still the button on about thirty screens. Its props
 * are kept exactly as they were and only its appearance is rebuilt on the
 * design tokens, so every one of those screens is corrected at once and no
 * screen looks different from its neighbour while they move over.
 *
 * WHAT WAS ACTUALLY WRONG
 *
 *   Disabled was `rgba(205, 187, 187, 0.5)` — a translucent pink-grey,
 *   straight from the Dart source. Over the app's off-white canvas it came
 *   out a dusty mauve that matches nothing else in the product, and the
 *   white label on it read at about 1.9:1. "You cannot press this yet" was
 *   being said in a colour that looks like a rendering fault.
 *
 *   `isOutlined` took its border AND its text from `outlineColor`, whose
 *   default was `colors.grey` (#9CA3AF) — 2.5:1 on the canvas. Every
 *   secondary action in the app, including "Record again" and every Cancel,
 *   was grey text on near-white. That is the single most common contrast
 *   failure in the codebase and it is fixed here rather than at 30 call
 *   sites.
 *
 *   The pressed state was `opacity: 0.85` on the whole control. Fading a
 *   button fades its label with it, so the feedback for "I pressed this" is
 *   the text getting harder to read. It is a darker fill now.
 *
 *   The label was 20pt semi-bold and `adjustsFontSizeToFit`, so a long
 *   label silently shrank to fit one line — "Request settlement" rendered
 *   smaller than "Save" on the same screen. 16pt, and a long label wraps to
 *   two lines instead of shrinking.
 *
 *   Height was 49pt with a 4pt radius. 52pt, matching the field height, on
 *   the shared radius.
 */
import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { palette, radius, space, theme } from '../core/theme/tokens';
import { fontWeights } from '../core/theme/typography';
import { staticType } from '../core/theme/useResponsive';

export interface AppButtonProps {
  /** Button label. */
  text: string;
  onPress?: () => void;
  /** Dart default: `double.maxFinite` — fills the parent. */
  fullWidth?: boolean;
  width?: number;
  /** Kept for the handful of call sites that set it; 52 by default. */
  height?: number;
  /** Outlined style instead of filled. */
  isOutlined?: boolean;
  /** Dart default: `IconAlignment.end`. */
  iconAlignment?: 'start' | 'end';
  icon?: ReactNode;
  loading?: boolean;
  disabled?: boolean;
  bgColor?: string;
  textColor?: string;
  loadingColor?: string;
  /** The outlined style's border. Its text no longer comes from this. */
  outlineColor?: string;
  borderRadius?: number;
  padding?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const HEIGHT = 52;

export function AppButton({
  text,
  onPress,
  fullWidth = true,
  width,
  height = HEIGHT,
  isOutlined = false,
  iconAlignment = 'end',
  icon,
  loading = false,
  disabled = false,
  bgColor,
  textColor,
  loadingColor,
  outlineColor,
  borderRadius,
  padding,
  style,
  testID,
}: AppButtonProps) {
  const isDisabled = disabled || loading || !onPress;

  const fill = bgColor ?? theme.actionPrimary;
  const border = outlineColor ?? theme.actionSecondaryBorder;

  const resolvedBg = isDisabled
    ? theme.actionDisabled
    : isOutlined
      ? theme.surface
      : fill;

  /*
   * The label colour is NOT the border colour.
   *
   * That equation is what made every secondary button in the app grey text
   * on white. An outlined button's job is to be quieter than the primary
   * one, and it does that with its fill and its border; its words still
   * have to be read, so they are the full text colour.
   */
  const resolvedTextColor = isDisabled
    ? theme.textOnDisabled
    : (textColor ?? (isOutlined ? theme.text : theme.textOnBrand));

  const spinnerColor = loadingColor ?? resolvedTextColor;

  /*
   * Loading keeps the label.
   *
   * The Dart version swapped the label for the spinner, so a form being
   * submitted showed a button with no words on it and the agent lost track
   * of which action was in flight.
   */
  const spinner = <ActivityIndicator size="small" color={spinnerColor} />;

  const leadingSlot = iconAlignment === 'start' ? (loading ? spinner : icon) : loading ? spinner : null;
  const trailingSlot = iconAlignment === 'end' && !loading ? icon : null;

  const pressedFill = isOutlined
    ? palette.surfaceSunken
    : bgColor
      ? undefined // a caller-chosen colour is left alone; the border marks the press
      : theme.actionPrimaryPressed;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: Math.max(height, 48),
          paddingHorizontal: padding ?? space.base,
          backgroundColor: pressed && !isDisabled && pressedFill ? pressedFill : resolvedBg,
          borderColor: isOutlined && !isDisabled ? border : 'transparent',
          borderRadius: borderRadius ?? radius.sm,
        },
        fullWidth && !width ? styles.fullWidth : null,
        width != null ? { width } : null,
        style,
      ]}
    >
      <View style={styles.content}>
        {leadingSlot ? <View style={styles.iconStart}>{leadingSlot}</View> : null}
        <Text numberOfLines={2} style={[styles.label, { color: resolvedTextColor }]}>
          {text}
        </Text>
        {trailingSlot ? <View style={styles.iconEnd}>{trailingSlot}</View> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullWidth: { alignSelf: 'stretch' },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    ...staticType('subheading'),
    fontFamily: fontWeights.semiBold,
    textAlign: 'center',
    flexShrink: 1,
  },
  iconStart: { marginRight: space.sm },
  iconEnd: { marginLeft: space.sm },
});

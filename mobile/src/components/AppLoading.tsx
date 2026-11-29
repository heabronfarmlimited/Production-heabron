/**
 * Spinner — ported from lib/src/shared/app_loading.dart
 *
 * Dart: `CircularProgressIndicator(color: color ?? AppColors.white, strokeWidth: 2)`
 * wrapped in a FittedBox. The `value` parameter supported determinate
 * progress; RN's ActivityIndicator is indeterminate only, so a determinate
 * bar is drawn instead when `value` is supplied.
 */
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { palette, radius, theme } from '../core/theme/tokens';

export interface AppLoadingProps {
  /** 0..1 for determinate progress; omit for a spinner. */
  value?: number;
  /**
   * Defaults to the brand green, not white.
   *
   * Dart defaulted to `AppColors.white`, so any `<AppLoading />` written
   * without a colour was a white spinner on an off-white canvas — present,
   * animating, and invisible. White is right only over a filled brand
   * surface, and those call sites ask for it.
   */
  color?: string;
  size?: 'small' | 'large';
}

export function AppLoading({ value, color = theme.actionPrimary, size = 'small' }: AppLoadingProps) {
  if (value != null) {
    const pct = Math.max(0, Math.min(1, value));
    return (
      <View style={styles.track}>
        <View
          style={[styles.fill, { width: `${pct * 100}%`, backgroundColor: color }]}
        />
      </View>
    );
  }

  return <ActivityIndicator size={size} color={color} />;
}

const styles = StyleSheet.create({
  track: {
    height: 4,
    borderRadius: radius.full,
    backgroundColor: palette.surfaceSunken,
    overflow: 'hidden',
    alignSelf: 'stretch',
  },
  fill: { height: '100%', borderRadius: radius.full },
});

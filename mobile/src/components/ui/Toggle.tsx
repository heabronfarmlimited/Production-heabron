/**
 * A yes/no switch the app draws itself.
 *
 * WHY NOT REACT NATIVE'S `Switch`
 *
 * Because its off state could not be relied on. On the field agents'
 * handsets the irrigation toggle rendered as a dark charcoal track with a
 * white knob — which reads as ON, for a control that was off. `Switch` is a
 * thin wrapper over UISwitch and the Android material switch, and the two
 * honour `trackColor`, `thumbColor` and `ios_backgroundColor` differently
 * and have changed behaviour between OS versions. The platform switch is
 * the right choice when you want the platform's own look; it is the wrong
 * choice when a specific state has to be unmistakable, because you cannot
 * verify what it will draw on a device you do not have.
 *
 * Forty lines of View give a control that is identical on both platforms,
 * uses the app's own tokens, and can be looked at in a render.
 *
 * STATE IS NOT CARRIED BY COLOUR ALONE
 *
 * The knob moves as well as the track changing colour, so the control is
 * readable in sunlight, on a worn screen, and by someone who cannot
 * distinguish the two colours. That is the same rule the status marks
 * follow everywhere else in this app.
 *
 * THE WHOLE ROW IS THE TARGET
 *
 * `Toggle` is the switch alone; `ToggleRow` is the labelled row that a form
 * actually wants, where the question and the control are one 56pt target.
 * A 32pt switch floating next to a label is a miss waiting to happen with
 * gloves on.
 */
import { useEffect, useRef } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

import { HIT, palette, radius, space, theme } from '../../core/theme/tokens';
import { fontWeights } from '../../core/theme/typography';
import { staticType } from '../../core/theme/useResponsive';

const TRACK_WIDTH = 50;
const TRACK_HEIGHT = 30;
const KNOB = 26;
const TRAVEL = TRACK_WIDTH - KNOB - 4;

export interface ToggleProps {
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
  /** Needed when the switch is used without `ToggleRow`. */
  accessibilityLabel?: string;
  testID?: string;
}

export function Toggle({
  value,
  onValueChange,
  disabled = false,
  accessibilityLabel,
  testID,
}: ToggleProps) {
  // `useNativeDriver` is false because `left` is a layout property. The
  // alternative, translateX, is driver-friendly but needs the knob
  // absolutely positioned against a container that then has to be measured;
  // for 24pt of travel on one control the simpler version is right.
  const slide = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(slide, {
      toValue: value ? 1 : 0,
      duration: 140,
      useNativeDriver: false,
    }).start();
  }, [value, slide]);

  const left = slide.interpolate({ inputRange: [0, 1], outputRange: [2, 2 + TRAVEL] });

  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      hitSlop={8}
      style={({ pressed }) => [
        styles.track,
        value ? styles.trackOn : styles.trackOff,
        disabled && styles.trackDisabled,
        pressed && !disabled && styles.pressed,
      ]}
    >
      <Animated.View style={[styles.knob, { left }, disabled && styles.knobDisabled]} />
    </Pressable>
  );
}

export interface ToggleRowProps extends Omit<ToggleProps, 'accessibilityLabel'> {
  label: string;
  /** The rule or consequence, under the question. */
  hint?: string;
  style?: StyleProp<ViewStyle>;
}

/** A question with its switch, where the whole row is pressable. */
export function ToggleRow({
  label,
  hint,
  value,
  onValueChange,
  disabled = false,
  style,
  testID,
}: ToggleRowProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      style={({ pressed }) => [
        styles.row,
        pressed && !disabled && styles.rowPressed,
        disabled && styles.rowDisabled,
        style,
      ]}
    >
      <View style={styles.rowText}>
        <Text style={styles.label}>{label}</Text>
        {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      </View>

      {/* The switch inside the row is decorative for assistive technology:
          the row above already announces itself as the switch, and two
          nested switch roles would be read out twice. */}
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Toggle value={value} onValueChange={onValueChange} disabled={disabled} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    width: TRACK_WIDTH,
    height: TRACK_HEIGHT,
    borderRadius: radius.full,
    borderWidth: 1,
    justifyContent: 'center',
  },
  // Off is the sunken surface with a visible border — an empty slot. It is
  // deliberately NOT a mid-grey fill, which is what made the platform
  // switch read as on.
  trackOff: { backgroundColor: palette.surfaceSunken, borderColor: theme.borderStrong },
  trackOn: { backgroundColor: theme.actionPrimary, borderColor: theme.actionPrimary },
  trackDisabled: { opacity: 0.45 },
  pressed: { opacity: 0.8 },

  knob: {
    position: 'absolute',
    width: KNOB,
    height: KNOB,
    borderRadius: radius.full,
    backgroundColor: palette.white,
    // A hairline ring, so the white knob is still visible against the
    // off-state track, which is also near-white.
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.borderStrong,
  },
  knobDisabled: { backgroundColor: palette.surfaceSunken },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    minHeight: Math.max(HIT, 56),
    paddingHorizontal: space.base,
    paddingVertical: space.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
  },
  rowPressed: { backgroundColor: palette.surfaceSunken },
  rowDisabled: { opacity: 0.6 },
  rowText: { flex: 1, minWidth: 0 },
  label: { ...staticType('body'), color: theme.text, fontFamily: fontWeights.medium },
  hint: { ...staticType('caption'), color: theme.textMuted, marginTop: space.xxs },
});

/**
 * OTP input — ported from lib/src/shared/app_pincode_textfield.dart
 * (which wrapped `pin_code_fields`).
 *
 * Dart config: `length: 6`, digits only, `obscureText: false`, box shape,
 * 48×44 cells, border `#EBEBEB`, and `onCompleted` firing the next step.
 *
 * Implemented as one hidden TextInput behind six display cells. That keeps a
 * single caret, makes OS SMS autofill work, and avoids the focus-juggling bugs
 * of six separate inputs.
 */
import { useEffect, useRef, useState } from 'react';
import type { TextInputInstance, TextInputKeyPressEvent } from 'react-native';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { palette, radius, space, theme } from '../core/theme/tokens';
import { fontWeights } from '../core/theme/typography';
import { staticType } from '../core/theme/useResponsive';

import { Icon } from './Icon';

export interface AppPinCodeFieldProps {
  value: string;
  onChangeText: (value: string) => void;
  /** Fired when the final digit is entered — Dart `onCompleted`. */
  onCompleted?: (value: string) => void;
  /** Dart default: 6. */
  length?: number;
  error?: string;
  enabled?: boolean;
  autoFocus?: boolean;
  testID?: string;
}

export function AppPinCodeField({
  value,
  onChangeText,
  onCompleted,
  length = 6,
  error,
  enabled = true,
  autoFocus = true,
  testID,
}: AppPinCodeFieldProps) {
  const inputRef = useRef<TextInputInstance>(null);
  const [focused, setFocused] = useState(false);
  const completedFor = useRef<string | null>(null);

  // Fire onCompleted once per complete value, not on every re-render.
  useEffect(() => {
    if (value.length === length && completedFor.current !== value) {
      completedFor.current = value;
      onCompleted?.(value);
    }
    if (value.length < length) completedFor.current = null;
  }, [value, length, onCompleted]);

  const handleChange = (text: string) => {
    const digits = text.replace(/\D/g, '').slice(0, length);
    onChangeText(digits);
  };

  // Android sometimes swallows backspace on an empty input.
  const handleKeyPress = (e: TextInputKeyPressEvent) => {
    if (e.nativeEvent.key === 'Backspace' && value.length > 0) {
      onChangeText(value.slice(0, -1));
    }
  };

  const cells = Array.from({ length }, (_, i) => value[i] ?? '');
  const activeIndex = Math.min(value.length, length - 1);

  return (
    <View style={styles.container}>
      <Pressable
        style={styles.row}
        onPress={() => inputRef.current?.focus()}
        accessibilityRole="none"
      >
        {cells.map((digit, i) => {
          const isActive = focused && i === activeIndex;
          return (
            <View
              key={i}
              style={[
                styles.cell,
                isActive && styles.cellActive,
                Boolean(error) && styles.cellError,
              ]}
            >
              <Text style={styles.digit}>{digit}</Text>
            </View>
          );
        })}
      </Pressable>

      <TextInput
        ref={inputRef}
        testID={testID}
        style={styles.hiddenInput}
        value={value}
        onChangeText={handleChange}
        onKeyPress={handleKeyPress}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType="number-pad"
        maxLength={length}
        editable={enabled}
        autoFocus={autoFocus}
        // Lets iOS/Android offer the code straight from the SMS.
        textContentType="oneTimeCode"
        autoComplete={Platform.OS === 'android' ? 'sms-otp' : 'one-time-code'}
        caretHidden
        accessibilityLabel={`${length}-digit verification code`}
      />

      {error ? (
        <View style={styles.errorRow}>
          <Icon.Warning size={14} color={theme.bad} />
          <Text style={styles.error} numberOfLines={2}>
            {error}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignSelf: 'stretch' },
  row: { flexDirection: 'row', gap: space.sm },
  /*
   * The cells were 48x44 — the Dart size, and under the 48pt minimum on the
   * one field in the app where a mis-tap costs a resend and a wait for a new
   * code. They are 56pt tall and share the row evenly now, so six of them
   * fit a 320pt screen without the last one being clipped.
   */
  cell: {
    flex: 1,
    height: 56,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.sm,
    backgroundColor: theme.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The cell being typed into is both outlined and tinted: an outline alone
  // was invisible in sunlight, which is where this code gets entered.
  cellActive: {
    borderColor: theme.borderFocus,
    borderWidth: 1.5,
    backgroundColor: palette.forest50,
  },
  cellError: { borderColor: theme.bad, borderWidth: 1.5 },
  digit: {
    ...staticType('heading'),
    fontFamily: fontWeights.semiBold,
    color: theme.text,
    fontVariant: ['tabular-nums'],
  },
  hiddenInput: { position: 'absolute', opacity: 0, width: '100%', height: 56, top: 0 },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginTop: space.sm,
  },
  error: { ...staticType('caption'), flex: 1, color: theme.bad },
});

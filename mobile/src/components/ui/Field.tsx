/**
 * Form fields.
 *
 * WHAT THIS REPLACES
 *
 * `AppTextField` drew its own eye toggle as 👁 / 🙈 — a monkey covering its
 * face, on the password field of an app used by bank-facing field staff.
 * Its label was a small tracked-out caption, its error state was red text
 * with no change to the field itself, and its height varied with a scaled
 * ratio so a 48pt target became 41pt on a small Android.
 *
 * WHAT MATTERS HERE
 *
 * This app's whole purpose is data capture. An agent fills thirty fields to
 * register one farmer, standing up, outdoors. So:
 *
 *   The label sits ABOVE the field and stays there. Floating labels save a
 *   line and cost the agent the question while they are answering it.
 *
 *   An error changes the BORDER as well as adding text. Red words under a
 *   field that still looks fine are easy to scroll past, and this form is
 *   long enough to scroll.
 *
 *   The field is 52pt tall and does not shrink. Below ~44pt the miss rate
 *   on a moving bus is its own bug report.
 *
 *   `hint` is for the rule, and it is shown BEFORE the mistake, not after.
 *   "11 digits" under the BVN field prevents the error that "must be 11
 *   digits" reports.
 */
import { forwardRef, useState } from 'react';
import type { ComponentRef } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { StyleProp, TextInputProps, ViewStyle } from 'react-native';

import { HIT, palette, radius, space, theme } from '../../core/theme/tokens';
import { fontWeights } from '../../core/theme/typography';
import { useResponsive } from '../../core/theme/useResponsive';
import { Icon, type IconProps } from '../Icon';

const FIELD_HEIGHT = 52;

/* ───────────────────────────────────────────── label + wrapper */

export function Field({
  label,
  hint,
  error,
  required = false,
  children,
  style,
}: {
  label?: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { type } = useResponsive();

  return (
    <View style={[styles.field, style]}>
      {label ? (
        <Text style={[type('label'), styles.label]}>
          {label}
          {required ? <Text style={styles.required}> *</Text> : null}
        </Text>
      ) : null}
      {/* The rule, before the mistake. */}
      {hint && !error ? <Text style={[type('caption'), styles.hint]}>{hint}</Text> : null}
      {children}
      {error ? (
        <View style={styles.errorRow}>
          <Icon.Warning size={14} color={theme.bad} />
          <Text style={[type('caption'), styles.error]}>{error}</Text>
        </View>
      ) : null}
    </View>
  );
}

/* ───────────────────────────────────────────── text input */

/**
 * React Native 0.88 replaced TextInput's instance type, so a ref typed as
 * `TextInput` no longer matches what the component hands back. `ComponentRef`
 * reads the real one, and keeps reading it through the next rename.
 */
export type TextFieldRef = ComponentRef<typeof TextInput>;

export interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  label?: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  /** Icon inside the field, on the left. */
  icon?: ComponentType<IconProps>;
  /** Anything on the right — a unit, a button. */
  adornment?: ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
}

export const TextField = forwardRef<TextFieldRef, TextFieldProps>(function TextField(
  { label, hint, error, required, icon: IconCmp, adornment, containerStyle, multiline, ...rest },
  ref,
) {
  const { type } = useResponsive();
  const [focused, setFocused] = useState(false);

  return (
    <Field label={label} hint={hint} error={error} required={required} style={containerStyle}>
      <View
        style={[
          styles.control,
          multiline && styles.controlMultiline,
          focused && styles.controlFocused,
          error ? styles.controlError : null,
        ]}
      >
        {IconCmp ? (
          <IconCmp size={18} color={focused ? theme.actionPrimary : theme.textFaint} />
        ) : null}
        <TextInput
          ref={ref}
          style={[type('body'), styles.input, multiline && styles.inputMultiline]}
          placeholderTextColor={theme.textFaint}
          selectionColor={theme.actionPrimary}
          multiline={multiline}
          onFocus={(e) => {
            setFocused(true);
            rest.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            rest.onBlur?.(e);
          }}
          accessibilityLabel={rest.accessibilityLabel ?? label}
          {...rest}
        />
        {adornment}
      </View>
    </Field>
  );
});

/* ───────────────────────────────────────────── password */

export const PasswordField = forwardRef<TextFieldRef, TextFieldProps>(function PasswordField(
  props,
  ref,
) {
  const [shown, setShown] = useState(false);
  const Reveal = shown ? Icon.Hide : Icon.Reveal;

  return (
    <TextField
      ref={ref}
      icon={Icon.Password}
      secureTextEntry={!shown}
      autoCapitalize="none"
      autoCorrect={false}
      textContentType="password"
      adornment={
        <Pressable
          onPress={() => setShown((s) => !s)}
          accessibilityRole="button"
          // Named for what happens next, not for what is drawn: a screen
          // reader saying "eye" tells nobody anything.
          accessibilityLabel={shown ? 'Hide password' : 'Show password'}
          hitSlop={12}
          style={({ pressed }) => pressed && styles.dim}
        >
          <Reveal size={18} color={theme.textMuted} />
        </Pressable>
      }
      {...props}
    />
  );
});

/* ───────────────────────────────────────────── select */

/**
 * A field that opens a picker.
 *
 * It is a Pressable that looks exactly like a TextField, because to the
 * agent it is the same thing — a box where an answer goes. The old dropdown
 * was a different height, a different radius and a different border colour
 * from the inputs above and below it.
 */
export function SelectField({
  label,
  hint,
  error,
  required,
  value,
  placeholder = 'Choose',
  onPress,
  icon: IconCmp,
  disabled = false,
  containerStyle,
  testID,
}: {
  label?: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  value?: string | null;
  placeholder?: string;
  onPress?: () => void;
  icon?: ComponentType<IconProps>;
  disabled?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { type } = useResponsive();

  return (
    <Field label={label} hint={hint} error={error} required={required} style={containerStyle}>
      <Pressable
        testID={testID}
        onPress={disabled ? undefined : onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={label ? `${label}. ${value ?? placeholder}` : (value ?? placeholder)}
        accessibilityState={{ disabled }}
        style={({ pressed }) => [
          styles.control,
          error ? styles.controlError : null,
          disabled && styles.controlDisabled,
          pressed && !disabled && styles.controlPressed,
        ]}
      >
        {IconCmp ? <IconCmp size={18} color={theme.textFaint} /> : null}
        <Text
          numberOfLines={1}
          style={[type('body'), styles.input, !value && styles.placeholder]}
        >
          {value || placeholder}
        </Text>
        <Icon.Expand size={18} color={theme.textMuted} />
      </Pressable>
    </Field>
  );
}

/* ───────────────────────────────────────────── choice */

/**
 * Two to four mutually exclusive options, shown as a row.
 *
 * Replaces the radio lists for short choices. A radio column of three items
 * costs three rows and three taps' worth of travel; this costs one row and
 * shows all the options at once, which on a long form matters.
 */
export function ChoiceField<T extends string>({
  label,
  hint,
  error,
  required,
  value,
  options,
  onChange,
}: {
  label?: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  value: T | null;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const { type } = useResponsive();

  return (
    <Field label={label} hint={hint} error={error} required={required}>
      <View style={styles.choiceRow} accessibilityRole="radiogroup">
        {options.map((o) => {
          const active = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(o.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [
                styles.choice,
                active && styles.choiceActive,
                pressed && !active && styles.controlPressed,
              ]}
            >
              <Text
                numberOfLines={1}
                style={[
                  type('label'),
                  styles.choiceText,
                  active && styles.choiceTextActive,
                ]}
              >
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </Field>
  );
}

const styles = StyleSheet.create({
  field: { marginBottom: space.base },
  label: { color: theme.text, fontFamily: fontWeights.semiBold, marginBottom: space.xs },
  required: { color: theme.bad },
  hint: { color: theme.textMuted, marginBottom: space.sm, marginTop: -space.xxs },

  control: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: FIELD_HEIGHT,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
  },
  controlMultiline: { minHeight: 104, alignItems: 'flex-start', paddingVertical: space.md },
  // Focus is a 2pt brand border, not a glow: a shadow-based focus ring is
  // invisible on a cheap LCD in daylight.
  controlFocused: { borderColor: theme.borderFocus, borderWidth: 2 },
  controlError: { borderColor: theme.bad, backgroundColor: theme.badSoft },
  controlDisabled: { backgroundColor: palette.surfaceSunken },
  controlPressed: { backgroundColor: palette.surfaceSunken },

  input: {
    flex: 1,
    color: theme.text,
    fontFamily: fontWeights.regular,
    paddingVertical: space.md,
    // Android adds its own vertical padding to TextInput on top of ours,
    // which made the 52pt field 58pt there and nowhere else.
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  inputMultiline: { textAlignVertical: 'top', paddingTop: 0 },
  placeholder: { color: theme.textFaint },

  errorRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.xs },
  error: { color: theme.bad, flex: 1 },

  choiceRow: { flexDirection: 'row', gap: space.sm },
  choice: {
    flex: 1,
    minHeight: HIT,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceActive: { borderColor: theme.actionPrimary, backgroundColor: theme.goodSoft, borderWidth: 2 },
  choiceText: { color: theme.textMuted, fontFamily: fontWeights.medium },
  choiceTextActive: { color: theme.actionPrimary, fontFamily: fontWeights.semiBold },

  dim: { opacity: 0.6 },
});

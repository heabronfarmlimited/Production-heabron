/**
 * Text input — the original port of lib/src/shared/app_textfield.dart.
 *
 * WHY THIS FILE STILL EXISTS
 *
 * `components/ui/Field.tsx` is the field new code uses. This one is the Dart
 * port, and it is still the field on about thirty screens — every form in
 * the app: register an agent, register a farmer, a farm, a yield, a
 * delivery, a repayment, a cooperative. Replacing it screen by screen is a
 * long change with no way to see the result until the end of it.
 *
 * So its props are untouched and its appearance is rebuilt on the design
 * tokens instead. Every one of those forms is corrected in one change, and
 * screens can move to `TextField` one at a time afterwards without this
 * looking different from that while they do.
 *
 * WHAT WAS ACTUALLY WRONG
 *
 *   The error border was `colors.primary` — the same green as focus. A
 *   rejected field looked exactly like the field the agent was typing in.
 *   The error is the one state that must not share a colour with another;
 *   it is `theme.bad` now, and the border thickens.
 *
 *   The resting border and the placeholder were both `colors.grey`
 *   (#9CA3AF): 2.5:1 on white. The border now reads as a border and the
 *   placeholder as text that is not an answer, and both pass AA.
 *
 *   The label was 14pt regular in the body colour, so it was the same
 *   weight as the value inside the field. On a form of thirty fields the
 *   question has to be distinguishable from the answer at a glance.
 *
 *   There was nowhere to put the rule. "11 digits" belongs under the BVN
 *   label BEFORE the agent types, not in red after they get it wrong, so
 *   `hint` is added — optional, so no existing call site changes.
 *
 * The emoji-blocking input filter is carried over verbatim from Dart: these
 * values go to a bank.
 */
import type { ReactNode } from 'react';
import { useState } from 'react';
import type {
  KeyboardTypeOptions,
  ReturnKeyTypeOptions,
  StyleProp,
  TextInputFocusEvent,
  TextStyle,
  ViewStyle,
} from 'react-native';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { palette, radius, space, theme } from '../core/theme/tokens';
import { fontWeights } from '../core/theme/typography';
import { staticType } from '../core/theme/useResponsive';

import { Icon } from './Icon';

/**
 * Emoji ranges denied by the Dart `FilteringTextInputFormatter.deny`.
 * Emoticons, pictographs, transport, flags, misc symbols and dingbats.
 */
const EMOJI_REGEX =
  /[\u{1F600}-\u{1F64F}]|[\u{1F300}-\u{1F5FF}]|[\u{1F680}-\u{1F6FF}]|[\u{1F1E6}-\u{1F1FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]/gu;

export const stripEmoji = (value: string): string => value.replace(EMOJI_REGEX, '');

/** Matches `FIELD_HEIGHT` in components/ui/Field.tsx — the two sit on one form. */
const FIELD_HEIGHT = 52;

export interface AppTextFieldProps {
  /** Label rendered above the field (`title` in Dart). */
  title?: string;
  /** Placeholder (`hintText`). */
  hintText?: string;
  /**
   * The rule for this field, shown under the label before anything is
   * typed — "11 digits", "as written on the ID". Replaced by `error` when
   * there is one, because two lines of guidance under one field is noise.
   */
  hint?: string;
  value?: string;
  onChangeText?: (text: string) => void;
  onBlur?: (e: TextInputFocusEvent) => void;
  /** Validation message; renders below the field and reddens the border. */
  error?: string;
  enabled?: boolean;
  readOnly?: boolean;
  /** Password field — adds the visibility toggle. */
  isPassword?: boolean;
  keyboardType?: KeyboardTypeOptions;
  returnKeyType?: ReturnKeyTypeOptions;
  maxLength?: number;
  /** Dart default: 1. */
  minLines?: number;
  maxLines?: number;
  prefix?: ReactNode;
  suffix?: ReactNode;
  /** When set, the field becomes read-only and the press opens a picker. */
  onPress?: () => void;
  /** Dart default: true, fill white. */
  filled?: boolean;
  filledColor?: string;
  textColor?: string;
  counterText?: string;
  /** Marks the field as required beside the title. */
  hasRequired?: boolean;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoComplete?: 'off' | 'email' | 'password' | 'tel' | 'name';
  style?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  testID?: string;
}

export function AppTextField({
  title,
  hintText,
  hint,
  value,
  onChangeText,
  onBlur,
  error,
  enabled = true,
  readOnly = false,
  isPassword = false,
  keyboardType,
  returnKeyType = 'next',
  maxLength,
  minLines = 1,
  maxLines,
  prefix,
  suffix,
  onPress,
  filled = true,
  filledColor,
  textColor,
  counterText,
  hasRequired = false,
  // Dart used TextCapitalization.sentences.
  autoCapitalize = 'sentences',
  autoComplete = 'off',
  style,
  inputStyle,
  testID,
}: AppTextFieldProps) {
  const [focused, setFocused] = useState(false);
  const [obscured, setObscured] = useState(true);

  // `readOnly: widget.onTap != null || widget.readOnly`
  const isReadOnly = readOnly || onPress != null;
  const multiline = (maxLines ?? 1) > 1 || minLines > 1;

  /*
   * Precedence: error, then focus, then rest.
   *
   * Error outranks focus deliberately. The agent fixing a rejected field is
   * focused on it, and if focus won the field would stop looking wrong the
   * moment they tapped it — which is the moment they most need to see which
   * field is the problem.
   */
  const borderColor = !enabled
    ? theme.border
    : error
      ? theme.bad
      : focused
        ? theme.borderFocus
        : theme.border;

  const field = (
    <View
      style={[
        styles.inputWrap,
        {
          borderColor,
          borderWidth: error || focused ? 1.5 : 1,
          backgroundColor: !enabled
            ? palette.surfaceSunken
            : filled
              ? (filledColor ?? theme.surface)
              : 'transparent',
        },
        multiline && styles.inputWrapMultiline,
      ]}
    >
      {prefix ? <View style={styles.prefix}>{prefix}</View> : null}

      <TextInput
        testID={testID}
        style={[
          styles.input,
          { color: textColor ?? (enabled ? theme.text : theme.textMuted) },
          multiline ? styles.inputMultiline : null,
          inputStyle,
        ]}
        value={value}
        onChangeText={(text) => onChangeText?.(stripEmoji(text))}
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        placeholder={hintText}
        placeholderTextColor={theme.textFaint}
        editable={enabled && !isReadOnly}
        secureTextEntry={isPassword && obscured}
        keyboardType={keyboardType}
        returnKeyType={returnKeyType}
        maxLength={maxLength}
        multiline={multiline}
        numberOfLines={multiline ? (maxLines ?? minLines) : 1}
        autoCapitalize={isPassword ? 'none' : autoCapitalize}
        autoComplete={autoComplete}
        autoCorrect={false}
        // Dart: enableSuggestions: false
        spellCheck={false}
        cursorColor={theme.actionPrimary}
        selectionColor={palette.forest200}
        pointerEvents={onPress ? 'none' : 'auto'}
        accessibilityLabel={title}
        // So a screen reader reaching a rejected field says what is wrong
        // rather than only that the field is invalid.
        accessibilityHint={error ?? hint}
      />

      {suffix ? (
        <View style={styles.suffix}>{suffix}</View>
      ) : isPassword ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={obscured ? 'Show password' : 'Hide password'}
          onPress={() => setObscured((v) => !v)}
          hitSlop={12}
          style={styles.suffix}
        >
          <EyeIcon off={obscured} />
        </Pressable>
      ) : onPress ? (
        // A field that opens a picker looked identical to one you type in.
        <View style={styles.suffix}>
          <Icon.Expand size={20} color={theme.textMuted} />
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={[styles.container, style]}>
      {title ? (
        <View style={styles.titleRow}>
          <Text style={styles.title}>{title}</Text>
          {/*
            "Required" in words, not a red asterisk. The asterisk is a
            convention a farmer-facing agent has no reason to know, and it
            was `colors.failure` red, which made every required field look
            like it had already failed validation.
          */}
          {hasRequired ? <Text style={styles.required}>Required</Text> : null}
        </View>
      ) : null}

      {onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          onPress={enabled ? onPress : undefined}
        >
          {field}
        </Pressable>
      ) : (
        field
      )}

      {error ? (
        <View style={styles.errorRow}>
          <Icon.Warning size={14} color={theme.bad} />
          <Text style={styles.error} numberOfLines={2}>
            {error}
          </Text>
        </View>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : counterText ? (
        <Text style={styles.counter}>{counterText}</Text>
      ) : null}
    </View>
  );
}

/**
 * The show/hide control on a password field.
 *
 * This was 🙈 and 👁 — a see-no-evil monkey on the control that reveals a
 * password, in an app whose users are onboarding farmers for bank credit.
 * It also ignored the `#334155` it was handed, because a colour emoji
 * carries its own palette.
 */
function EyeIcon({ off }: { off: boolean }) {
  const Glyph = off ? Icon.Hide : Icon.Reveal;
  return <Glyph size={20} color={theme.textMuted} />;
}

const styles = StyleSheet.create({
  container: { alignSelf: 'stretch' },

  titleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: space.sm,
    marginBottom: space.sm,
  },
  title: {
    ...staticType('label'),
    fontFamily: fontWeights.medium,
    color: theme.text,
  },
  required: {
    ...staticType('caption'),
    fontFamily: fontWeights.regular,
    color: theme.textMuted,
  },

  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.sm,
    minHeight: FIELD_HEIGHT,
  },
  inputWrapMultiline: { alignItems: 'flex-start', minHeight: 96 },
  input: {
    ...staticType('body'),
    flex: 1,
    fontFamily: fontWeights.regular,
    paddingHorizontal: space.md,
    // Height comes from `minHeight` so the box is the same on both
    // platforms; vertical padding only matters once the text wraps.
    paddingVertical: space.md,
  },
  inputMultiline: { textAlignVertical: 'top' },

  prefix: { paddingLeft: space.md },
  suffix: { paddingHorizontal: space.md, alignSelf: 'center' },

  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginTop: space.xs,
  },
  error: { ...staticType('caption'), flex: 1, color: theme.bad },
  hint: { ...staticType('caption'), color: theme.textMuted, marginTop: space.xs },
  counter: {
    ...staticType('caption'),
    color: theme.textMuted,
    marginTop: space.xs,
    textAlign: 'right',
  },
});

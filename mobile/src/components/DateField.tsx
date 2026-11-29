/**
 * Date picker field — replaces the `AppTextField(readOnly: true, onTap: showDatePicker)`
 * pattern repeated across the Flutter forms (date of birth, planting/harvest
 * dates, payment date, event date).
 *
 * Renders as an AppTextField-styled control that opens the platform picker.
 * The displayed value and the stored value are separate: the UI shows a
 * readable format while the form holds `YYYY-MM-DD`, which is what the API
 * takes (`Joi.date().iso()`).
 */
import DateTimePicker, {
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import { format, parseISO } from 'date-fns';
import { useState } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { palette, radius, space, theme } from '../core/theme/tokens';
import { fontWeights } from '../core/theme/typography';
import { staticType } from '../core/theme/useResponsive';

import { Icon } from './Icon';

export interface DateFieldProps {
  title?: string;
  /** Placeholder when empty, e.g. 'Select date of birth'. */
  hintText?: string;
  /** `YYYY-MM-DD`, or empty. */
  value?: string;
  onChange: (value: string) => void;
  error?: string;
  minimumDate?: Date;
  maximumDate?: Date;
  /** Where the picker opens when the field is empty. */
  initialDate?: Date;
  /** Shows a clear button once a date is set. */
  clearable?: boolean;
  enabled?: boolean;
  hasRequired?: boolean;
  /** Display format. Dart used `yyyy-MM-dd` or `MMM dd, yyyy`. */
  displayFormat?: string;
  suffix?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function DateField({
  title,
  hintText = 'Select date',
  value,
  onChange,
  error,
  minimumDate,
  maximumDate,
  initialDate,
  clearable = false,
  enabled = true,
  hasRequired = false,
  displayFormat = 'yyyy-MM-dd',
  suffix,
  style,
  testID,
}: DateFieldProps) {
  const [open, setOpen] = useState(false);

  const parsed = parseValue(value);
  const display = parsed ? format(parsed, displayFormat) : '';

  const handleChange = (event: DateTimePickerEvent, date?: Date) => {
    // Android fires 'dismissed' on cancel; iOS keeps the spinner inline.
    if (Platform.OS === 'android') setOpen(false);

    if (event.type === 'dismissed' || !date) return;
    onChange(format(date, 'yyyy-MM-dd'));
    if (Platform.OS === 'ios') setOpen(false);
  };

  return (
    <View style={[styles.container, style]}>
      {title ? (
        <View style={styles.titleRow}>
          <Text style={styles.title}>{title}</Text>
          {hasRequired ? <Text style={styles.required}>Required</Text> : null}
        </View>
      ) : null}

      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={title ?? hintText}
        accessibilityValue={{ text: display || 'not set' }}
        disabled={!enabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.field,
          Boolean(error) && styles.fieldError,
          !enabled && styles.fieldDisabled,
          pressed && enabled && styles.fieldPressed,
        ]}
      >
        <Text style={[styles.value, !display && styles.placeholder]} numberOfLines={1}>
          {display || hintText}
        </Text>

        {clearable && display ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear date"
            hitSlop={8}
            onPress={() => onChange('')}
            style={styles.clear}
          >
            <Icon.Close size={16} color={theme.textMuted} />
          </Pressable>
        ) : (
          (suffix ?? <Icon.Date size={18} color={theme.textMuted} />)
        )}
      </Pressable>

      {error ? (
        <View style={styles.errorRow}>
          <Icon.Warning size={14} color={theme.bad} />
          <Text style={styles.error} numberOfLines={2}>
            {error}
          </Text>
        </View>
      ) : null}

      {open ? (
        <DateTimePicker
          value={parsed ?? initialDate ?? new Date()}
          mode="date"
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          minimumDate={minimumDate}
          maximumDate={maximumDate}
          onChange={handleChange}
        />
      ) : null}
    </View>
  );
}

function parseValue(value?: string): Date | null {
  if (!value) return null;
  try {
    const d = parseISO(value);
    return Number.isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
}

const styles = StyleSheet.create({
  container: { alignSelf: 'stretch' },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: space.sm,
    marginBottom: space.sm,
  },
  title: { ...staticType('label'), fontFamily: fontWeights.medium, color: theme.text },
  // "Required" in words rather than a red asterisk, which made every
  // required field look like it had already failed validation.
  required: { ...staticType('caption'), fontFamily: fontWeights.regular, color: theme.textMuted },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.sm,
    backgroundColor: theme.surface,
    paddingHorizontal: space.md,
    minHeight: 52,
  },
  // The error reddens AND thickens the border: the old version only changed
  // the colour, and a 1pt colour shift is easy to scroll past on a long form.
  fieldError: { borderColor: theme.bad, borderWidth: 1.5 },
  fieldDisabled: { backgroundColor: palette.surfaceSunken },
  fieldPressed: { backgroundColor: palette.surfaceSunken },
  value: { ...staticType('body'), flex: 1, color: theme.text },
  placeholder: { color: theme.textFaint },
  clear: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.xs },
  error: { ...staticType('caption'), flex: 1, color: theme.bad },
});

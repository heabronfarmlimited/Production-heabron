/**
 * Dropdown — the original port of lib/src/shared/app_dropdown.dart.
 *
 * Dart used `DropdownButtonFormField<String>`. React Native has no native
 * picker that matches, so this renders a field that opens a bottom-sheet
 * list — which also works better on small screens with the long LGA lists.
 *
 * Takes `Option[]` (label + API value) rather than the Dart `List<String>`,
 * so screens never send a display label to the API. See domainConstants.ts.
 *
 * WHY THIS FILE STILL EXISTS
 *
 * `SelectField` in components/ui/Field.tsx is what new code uses. This is
 * the third primitive on every form in the app — state, LGA, crop, gender,
 * marital status, purpose, every enum the platform has — so its props are
 * kept and its appearance is rebuilt on the tokens, the same way
 * `AppTextField` and `AppButton` were.
 *
 * A BUG FIXED HERE, NOT STYLING
 *
 *   `maxHeight: screenHeight() * 0.6` was evaluated inside
 *   `StyleSheet.create`, which runs once at import. The sheet kept the
 *   height of whatever window the app launched in — so after an Android
 *   split-screen resize, or on a Fold, the list was measured against a
 *   window that no longer existed. It is measured per render now.
 *
 * AND THE APPEARANCE
 *
 *   The caret was a hand-rolled CSS triangle — three transparent borders
 *   and a `colors.grey` top edge — approximating Material's
 *   `arrow_drop_down`. It is the app's own chevron now, which is the same
 *   glyph the rest of the app uses to mean "this opens".
 *
 *   The border was `#D6DDEB`, a blue-grey from the Dart theme that appears
 *   nowhere else in this design, and it never changed: a dropdown with a
 *   validation error looked exactly like one without.
 */
import { useMemo, useState } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';

import type { Option } from '../core/api/domainConstants';
import { HIT, palette, radius, space, theme } from '../core/theme/tokens';
import { fontWeights } from '../core/theme/typography';
import { staticType } from '../core/theme/useResponsive';

import { Icon } from './Icon';

/** Matches the field height of `AppTextField` and `TextField`. */
const FIELD_HEIGHT = 52;

export interface AppDropdownProps<T extends string = string> {
  /** Placeholder shown when nothing is selected (Dart `label`). */
  label: string;
  /** Field title above the control (Dart `title`). */
  title?: string;
  options: readonly Option<T>[];
  value?: T | null;
  onChange: (value: T) => void;
  error?: string;
  enabled?: boolean;
  hasRequired?: boolean;
  /** The rule for this field, shown under the label before a mistake. */
  hint?: string;
  /** Adds a search box in the sheet. Auto-enabled past 12 options. */
  searchable?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function AppDropdown<T extends string = string>({
  label,
  title,
  options,
  value,
  onChange,
  error,
  enabled = true,
  hasRequired = false,
  hint,
  searchable,
  style,
  testID,
}: AppDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { height: windowHeight } = useWindowDimensions();

  const selected = useMemo(() => options.find((o) => o.value === value), [options, value]);

  const showSearch = searchable ?? options.length > 12;

  const filtered = useMemo(() => {
    if (!showSearch || !query.trim()) return options;
    const q = query.trim().toLowerCase();
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, query, showSearch]);

  const close = () => {
    setOpen(false);
    setQuery('');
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
        accessibilityLabel={title ?? label}
        accessibilityHint={error ?? hint}
        accessibilityState={{ expanded: open, disabled: !enabled }}
        disabled={!enabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.field,
          error ? styles.fieldError : open ? styles.fieldOpen : null,
          !enabled && styles.fieldDisabled,
          pressed && enabled && styles.fieldPressed,
        ]}
      >
        <Text style={[styles.value, !selected && styles.placeholder]} numberOfLines={1}>
          {selected?.label ?? label}
        </Text>
        <Icon.Expand size={20} color={enabled ? theme.textMuted : theme.textFaint} />
      </Pressable>

      {error ? (
        <View style={styles.errorRow}>
          <Icon.Warning size={14} color={theme.bad} />
          <Text style={styles.error} numberOfLines={2}>
            {error}
          </Text>
        </View>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}

      <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
        {/* Now actually fills the screen, so a tap outside closes the sheet. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={styles.backdrop}
          onPress={close}
        />
        <View style={[styles.sheet, { maxHeight: windowHeight * 0.7 }]}>
          <View style={styles.handle} />

          <View style={styles.sheetHead}>
            <Text style={styles.sheetTitle} numberOfLines={1}>
              {title ?? label}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={close}
              hitSlop={12}
              style={styles.sheetClose}
            >
              <Icon.Close size={20} color={theme.textMuted} />
            </Pressable>
          </View>

          {showSearch ? (
            <View style={styles.searchWrap}>
              <Icon.Search size={18} color={theme.textMuted} />
              <TextInput
                style={styles.search}
                placeholder="Search"
                placeholderTextColor={theme.textFaint}
                value={query}
                onChangeText={setQuery}
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="search"
              />
            </View>
          ) : null}

          <FlatList
            data={filtered}
            keyExtractor={(item) => item.value}
            keyboardShouldPersistTaps="handled"
            style={styles.list}
            ListEmptyComponent={<Text style={styles.empty}>No matches found</Text>}
            renderItem={({ item }) => {
              const isSelected = item.value === value;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  style={({ pressed }) => [
                    styles.row,
                    isSelected && styles.rowSelected,
                    pressed && !isSelected && styles.rowPressed,
                  ]}
                  onPress={() => {
                    onChange(item.value);
                    close();
                  }}
                >
                  <Text style={[styles.rowText, isSelected && styles.rowTextSelected]}>
                    {item.label}
                  </Text>
                  {isSelected ? <Icon.Check size={18} color={theme.good} /> : null}
                </Pressable>
              );
            }}
          />
        </View>
      </Modal>
    </View>
  );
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
  required: { ...staticType('caption'), color: theme.textMuted },

  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.sm,
    backgroundColor: theme.surface,
    paddingHorizontal: space.md,
    minHeight: FIELD_HEIGHT,
  },
  fieldOpen: { borderColor: theme.borderFocus, borderWidth: 1.5 },
  fieldError: { borderColor: theme.bad, borderWidth: 1.5 },
  fieldDisabled: { backgroundColor: palette.surfaceSunken },
  fieldPressed: { backgroundColor: palette.surfaceSunken },

  value: { ...staticType('body'), flex: 1, color: theme.text },
  placeholder: { color: theme.textFaint },

  errorRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.xs },
  error: { ...staticType('caption'), flex: 1, color: theme.bad },
  hint: { ...staticType('caption'), color: theme.textMuted, marginTop: space.xs },

  // In RN 0.88 `absoluteFill` is the frozen style object itself;
  // `absoluteFillObject` was removed, so spreading this one is correct.
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(19, 33, 26, 0.45)' },

  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: theme.surface,
    borderTopLeftRadius: radius.md,
    borderTopRightRadius: radius.md,
    paddingTop: space.sm,
    paddingBottom: space.xl,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: radius.full,
    backgroundColor: theme.borderStrong,
    marginBottom: space.md,
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingLeft: space.base,
    paddingRight: space.sm,
    marginBottom: space.sm,
  },
  sheetTitle: {
    ...staticType('subheading'),
    flex: 1,
    fontFamily: fontWeights.semiBold,
    color: theme.text,
  },
  sheetClose: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },

  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.base,
    marginBottom: space.sm,
    paddingHorizontal: space.md,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.sm,
    minHeight: HIT,
  },
  search: {
    ...staticType('body'),
    flex: 1,
    fontFamily: fontWeights.regular,
    color: theme.text,
    paddingVertical: space.sm,
  },

  list: { flexGrow: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.base,
    minHeight: 52,
  },
  rowSelected: { backgroundColor: theme.goodSoft },
  rowPressed: { backgroundColor: palette.surfaceSunken },
  rowText: { ...staticType('body'), flex: 1, color: theme.text },
  rowTextSelected: { fontFamily: fontWeights.semiBold, color: palette.forest700 },

  empty: {
    ...staticType('body'),
    color: theme.textMuted,
    textAlign: 'center',
    paddingVertical: space.xxl,
  },
});

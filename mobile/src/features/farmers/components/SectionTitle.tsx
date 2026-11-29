/**
 * The headings inside a long form.
 *
 * WHAT CHANGED
 *
 * `SectionTitle` was 16pt bold in the brand green — `AppColors.primary`,
 * straight from Dart. On the add-farmer form that put "Personal
 * Information", "Farm Details" and "Uploads" in the same green as every
 * link and every primary button on the screen, so the headings read as
 * things to tap. Green is the action colour in this interface; a heading is
 * not an action.
 *
 * They are the text colour now, and they sit a step below the screen's own
 * title rather than level with it. The separation between sections comes
 * from the space above them, which is what separates sections everywhere
 * else in the app.
 *
 * `FormSectionHeading` was 20pt — the same size as the screen heading it
 * appears under, repeated down the form.
 */
import { StyleSheet, Text, View } from 'react-native';

import { space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { staticType } from '../../../core/theme/useResponsive';

export function SectionTitle({ title }: { title: string }) {
  return (
    <Text accessibilityRole="header" style={styles.title}>
      {title}
    </Text>
  );
}

/**
 * `_buildSectionHeader` from production_yield_details_view.dart —
 * `bodyMedium.copyWith(w600, 16.spMin, color: AppColors.black)` with 12 below.
 */
export function DetailSectionHeader({ title }: { title: string }) {
  return (
    <Text accessibilityRole="header" style={styles.detailHeader}>
      {title}
    </Text>
  );
}

/** `titleMedium.copyWith(w600)` — the Record Yields sub-section headings. */
export function FormSectionHeading({ title }: { title: string }) {
  return (
    <Text accessibilityRole="header" style={styles.formHeading}>
      {title}
    </Text>
  );
}

/** Dart `const Divider()`. */
export function Divider() {
  return <View style={styles.divider} />;
}

const styles = StyleSheet.create({
  title: {
    ...staticType('subheading'),
    fontFamily: fontWeights.semiBold,
    color: theme.text,
  },
  detailHeader: {
    ...staticType('subheading'),
    fontFamily: fontWeights.semiBold,
    color: theme.text,
    marginBottom: space.md,
  },
  formHeading: {
    ...staticType('subheading'),
    fontFamily: fontWeights.semiBold,
    color: theme.text,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: theme.border,
    alignSelf: 'stretch',
  },
});

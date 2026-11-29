/**
 * Registration progress.
 *
 * WHAT CHANGED
 *
 * The incomplete steps were `colors.grey` (#9CA3AF) and the complete ones
 * the brand green — two mid-tone colours of similar lightness, so the
 * progress read as "some bars are green" rather than as a position in a
 * sequence. Incomplete is the sunken surface now: an empty track, which is
 * what an unfinished step is.
 *
 * The gap between the pills was 22pt, from `Row(spacing: 22.r)`. With three
 * pills that is 44pt of gap on a 328pt-wide content column — a third of the
 * bar was the space between its segments. 6pt.
 *
 * "Step 2 of 3" was 16pt medium in the brand green, which made the caption
 * under the bar louder than the bar and the same colour as every link on the
 * screen. It is a muted label, and it names the step rather than only
 * counting it, because "Step 2 of 3" tells an agent nothing about what is
 * being asked of them.
 */
import { StyleSheet, Text, View } from 'react-native';

import { palette, radius, space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';

/** The name of each step, in order. */
const STEP_NAMES = ['Your email', 'Verify', 'Your details'] as const;

export interface StepIndicatorProps {
  /** Zero-based. */
  currentStep: number;
  totalSteps: number;
}

export function StepIndicator({ currentStep, totalSteps }: StepIndicatorProps) {
  const { type } = useResponsive();
  const name = STEP_NAMES[currentStep];

  return (
    <View style={styles.container}>
      <View
        style={styles.row}
        accessibilityRole="progressbar"
        accessibilityLabel={`Step ${currentStep + 1} of ${totalSteps}`}
        accessibilityValue={{ min: 1, max: totalSteps, now: currentStep + 1 }}
      >
        {Array.from({ length: totalSteps }, (_, index) => (
          <View key={index} style={[styles.pill, index <= currentStep && styles.pillDone]} />
        ))}
      </View>

      <Text style={[type('label'), styles.label]}>
        Step {currentStep + 1} of {totalSteps}
        {name ? ` · ${name}` : ''}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignSelf: 'stretch', alignItems: 'flex-start' },
  row: { flexDirection: 'row', alignSelf: 'stretch', gap: space.xs + 2 },
  pill: {
    flex: 1,
    height: 6,
    borderRadius: radius.full,
    backgroundColor: palette.surfaceSunken,
  },
  pillDone: { backgroundColor: theme.actionPrimary },
  label: { color: theme.textMuted, fontFamily: fontWeights.medium, marginTop: space.sm },
});

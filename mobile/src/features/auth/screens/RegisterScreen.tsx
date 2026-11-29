/**
 * Registration — the agent's own application to join.
 *
 * Three steps: email and password, the emailed code, then the personal
 * details and selfie. Each step is its own form so a validation failure on
 * step 3 cannot be confused with step 1's fields — the Dart version shared
 * one `formKey` across all three, so `formKey.currentState.validate()`
 * validated whichever widgets happened to be mounted.
 *
 * WHAT CHANGED
 *
 * The layout was a transcription of the Flutter one, spacers and all: a
 * stretched `app_bar_bg.png` header, then `SizedBox(height: 200)`, then the
 * title, then 12, 26, 46, 68 and 32pt of hard-coded vertical space. Measured
 * against one 383×852 canvas and multiplied by a screen ratio everywhere
 * else, that 200pt gap pushed the first field of a three-step form under the
 * keyboard on the 667pt handsets this app is used on — on the screen where a
 * new agent decides whether this software works.
 *
 * It is structural now: a header, the step indicator, the step. Same change
 * as Sign in, so the two screens an agent sees before they have an account
 * match each other.
 *
 * "Create an account" over "Become a CoopScore Field Agent" was a heading
 * and a tagline where one line will do; the second said the product's name
 * to someone who has just tapped its icon. The subtitle now says what the
 * step actually wants, which changes as they move through it.
 */
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../../components/Icon';
import { Screen } from '../../../components/ui/Surface';
import { routes } from '../../../core/navigation/routes';
import { radius, space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';
import { CredentialsStep } from '../components/CredentialsStep';
import { OtpStep } from '../components/OtpStep';
import { PersonalInfoStep } from '../components/PersonalInfoStep';
import { StepIndicator } from '../components/StepIndicator';
import { REGISTRATION_STEPS, useRegistrationStore } from '../model/registrationStore';

/** What each step is asking for, so the subtitle is never generic. */
const STEP_SUBTITLE = [
  'Start with the email Heabron should contact you on.',
  'Enter the 6-digit code sent to your email.',
  'Last step — your details and a photo of yourself.',
] as const;

export function RegisterScreen() {
  const router = useRouter();
  const { type } = useResponsive();
  const step = useRegistrationStore((s) => s.step);
  const back = useRegistrationStore((s) => s.back);
  const reset = useRegistrationStore((s) => s.reset);

  // Back steps within the wizard before leaving it, so an agent on step 3
  // doesn't lose the whole flow with one tap.
  const handleBack = () => {
    if (step > 0) {
      back();
      return;
    }
    reset();
    router.back();
  };

  return (
    <Screen edges={['top', 'bottom']} background={theme.surface} onBack={handleBack}>
      <View style={styles.head}>
        <View style={styles.mark}>
          <Icon.AddFarmer size={26} color={theme.textOnBrand} />
        </View>
        <Text style={[type('title'), styles.title]}>Become a field agent</Text>
        <Text style={[type('body'), styles.subtitle]}>
          {STEP_SUBTITLE[step] ?? STEP_SUBTITLE[0]}
        </Text>
      </View>

      <StepIndicator currentStep={step} totalSteps={REGISTRATION_STEPS} />

      <View style={styles.step}>
        {step === 0 ? <CredentialsStep /> : null}
        {step === 1 ? <OtpStep /> : null}
        {step === 2 ? <PersonalInfoStep /> : null}
      </View>

      {step === 0 ? (
        <View style={styles.loginRow}>
          <Text style={[type('body'), styles.muted]}>Already registered?</Text>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Sign in instead"
            onPress={() => {
              reset();
              router.replace(routes.login);
            }}
            hitSlop={10}
          >
            <Text style={[type('body'), styles.link]}>Sign in</Text>
          </Pressable>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { paddingTop: space.lg, paddingBottom: space.xl },
  mark: {
    width: 52,
    height: 52,
    borderRadius: radius.md,
    backgroundColor: theme.surfaceBrand,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.lg,
  },
  title: { fontFamily: fontWeights.bold, color: theme.text },
  subtitle: { color: theme.textMuted, marginTop: space.xs, maxWidth: 340 },

  step: { marginTop: space.xl },

  loginRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: space.xs,
    marginTop: space.xl,
  },
  muted: { color: theme.textMuted },
  link: { color: theme.textLink, fontFamily: fontWeights.semiBold },
});

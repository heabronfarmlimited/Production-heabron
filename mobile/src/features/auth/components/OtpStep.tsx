/**
 * Registration step 2 — the emailed code.
 *
 * Entering the sixth digit submits, as the Dart `onCompleted` did.
 *
 * On success this also logs in, because `signup/complete` and the selfie
 * upload both need a bearer token — the same sequence the Dart controller
 * used.
 *
 * WHAT CHANGED
 *
 * The "Next" button was outlined, filled `#F9FAFB`, outlined `#D1D5DB` and
 * labelled in `colors.greyDeep`: the primary action of the step, drawn as
 * the quietest control on the screen. On a step whose only job is to accept
 * six digits and continue, the thing to press was the thing least likely to
 * be pressed. It is the primary button now.
 *
 * The prompt carried `\n` and a trailing space from the Dart string — a
 * hard line break that fell in the wrong place on every width other than
 * the one it was written for.
 *
 * "Didn't get code?" was right-aligned under the cells in two mid-greys.
 * Resend is a real action with a real cost (a new email, a new wait), so it
 * is a button, and it says what will happen.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppPinCodeField } from '../../../components/AppPinCodeField';
import { Icon } from '../../../components/Icon';
import { Button } from '../../../components/ui/Button';
import { space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';
import { maskEmail } from '../../../core/utils/format';
import { useResendSignupOtp, useVerifySignupOtp } from '../hooks/useAuth';
import { useRegistrationStore } from '../model/registrationStore';
import { otpSchema, type OtpForm } from '../model/validation';

export function OtpStep() {
  const { type } = useResponsive();
  const email = useRegistrationStore((s) => s.email);
  const password = useRegistrationStore((s) => s.password);
  const next = useRegistrationStore((s) => s.next);

  const { mutate: verify, isPending } = useVerifySignupOtp();
  const { mutate: resend, isPending: resending } = useResendSignupOtp();

  const {
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<OtpForm>({
    resolver: zodResolver(otpSchema),
    mode: 'onTouched',
    defaultValues: { code: '' },
  });

  const submit = (values: OtpForm) => {
    verify(
      { email, code: values.code, password },
      {
        onSuccess: () => next(),
        onError: () => setError('code', { message: 'That code is incorrect or has expired.' }),
      },
    );
  };

  return (
    <View style={styles.container}>
      <Text style={[type('body'), styles.prompt]}>
        We sent a 6-digit code to{' '}
        <Text style={styles.address}>{maskEmail(email)}</Text>
      </Text>

      <View style={styles.cells}>
        <Controller
          control={control}
          name="code"
          render={({ field }) => (
            <AppPinCodeField
              value={field.value}
              onChangeText={field.onChange}
              // Dart auto-advanced on the sixth digit.
              onCompleted={() => handleSubmit(submit)()}
              error={errors.code?.message}
              enabled={!isPending}
              testID="register-otp"
            />
          )}
        />
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Send a new code"
        disabled={resending}
        onPress={() => resend(email)}
        hitSlop={10}
        style={styles.resend}
      >
        <Icon.Sync size={16} color={resending ? theme.textFaint : theme.textLink} />
        <Text style={[type('label'), styles.link, resending && styles.linkDisabled]}>
          {resending ? 'Sending a new code…' : 'Send a new code'}
        </Text>
      </Pressable>

      <Button
        label="Continue"
        size="large"
        loading={isPending}
        onPress={handleSubmit(submit)}
        style={styles.action}
        testID="register-otp-next"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignSelf: 'stretch' },
  prompt: { color: theme.textMuted },
  address: { color: theme.text, fontFamily: fontWeights.semiBold },

  cells: { marginTop: space.xl },

  resend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    alignSelf: 'flex-start',
    marginTop: space.lg,
    paddingVertical: space.sm,
  },
  link: { color: theme.textLink, fontFamily: fontWeights.semiBold },
  linkDisabled: { color: theme.textFaint },

  action: { marginTop: space.xl },
});

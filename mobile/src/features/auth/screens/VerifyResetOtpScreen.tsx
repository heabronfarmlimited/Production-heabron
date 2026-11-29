/**
 * Verify password-reset code — ported from
 * .../view/forgotPassword/verify_forgotpassword_otp_view.dart
 *
 * Copy: 'Enter the 6 digit code ' / 'Enter the 6-digit code sent to
 * {maskEmail(email)}.' One 6-cell code input, a 'Resend' link, button 'Next'.
 *
 * NOTE — like the Dart screen, this performs no network call. The code is
 * verified server-side by `POST /auth/reset-password`, so it is carried
 * forward as a route param and a wrong code surfaces on the next screen.
 * That is the backend's design: there is no verify-only endpoint for the
 * `reset` purpose.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppPinCodeField } from '../../../components/AppPinCodeField';
import { BrandMark } from '../../../components/BrandMark';
import { Icon } from '../../../components/Icon';
import { Button } from '../../../components/ui/Button';
import { Screen } from '../../../components/ui/Surface';
import { routes } from '../../../core/navigation/routes';
import { space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';
import { maskEmail } from '../../../core/utils/format';
import { useForgotPassword } from '../hooks/useAuth';
import { otpSchema, type OtpForm } from '../model/validation';

export function VerifyResetOtpScreen() {
  const { type } = useResponsive();
  const router = useRouter();
  const { email = '' } = useLocalSearchParams<{ email?: string }>();
  const { mutate: resend, isPending: resending } = useForgotPassword();

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<OtpForm>({
    resolver: zodResolver(otpSchema),
    mode: 'onTouched',
    defaultValues: { code: '' },
  });

  const proceed = (values: OtpForm) => {
    router.replace({
      pathname: routes.forgotPasswordReset,
      params: { email, otp: values.code },
    });
  };

  return (
    <Screen
      edges={['top', 'bottom']}
      background={theme.surface}
      onBack={() => router.back()}
      footer={
        <Button
          label="Continue"
          size="large"
          onPress={handleSubmit(proceed)}
          testID="reset-otp-next"
        />
      }
    >
      <View style={styles.head}>
        <BrandMark size={52} variant="full" />
        <View>
          <Text style={[type('title'), styles.title]}>Enter your code</Text>
          <Text style={[type('body'), styles.subtitle]}>
            We sent a 6-digit code to <Text style={styles.address}>{maskEmail(email)}</Text>
          </Text>
        </View>
      </View>

      <Controller
        control={control}
        name="code"
        render={({ field }) => (
          <AppPinCodeField
            value={field.value}
            onChangeText={field.onChange}
            onCompleted={() => handleSubmit(proceed)()}
            error={errors.code?.message}
            testID="reset-otp"
          />
        )}
      />

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Send a new code"
        disabled={resending || !email}
        onPress={() => resend(email)}
        hitSlop={10}
        style={styles.resend}
      >
        <Icon.Sync size={16} color={resending ? theme.textFaint : theme.textLink} />
        <Text style={[type('label'), styles.link, resending && styles.linkDisabled]}>
          {resending ? 'Sending a new code…' : 'Send a new code'}
        </Text>
      </Pressable>
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { paddingTop: space.xxl, paddingBottom: space.xl, gap: space.lg },
  title: { fontFamily: fontWeights.bold, color: theme.text },
  subtitle: { color: theme.textMuted, marginTop: space.xs, maxWidth: 340 },
  address: { color: theme.text, fontFamily: fontWeights.semiBold },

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
});

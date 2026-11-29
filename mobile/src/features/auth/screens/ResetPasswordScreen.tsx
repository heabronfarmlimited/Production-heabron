/**
 * Set a new password — ported from
 * .../view/forgotPassword/reset_password_view.dart
 *
 * Copy: 'Create new password' / 'Set a new password to secure your\naccount
 * and regain access.' Fields 'New Password' ('Enter new password') and
 * 'Confirm Password' ('Confirm new password'); button 'Create new password'.
 *
 * FIXED — two defects in the Dart screen:
 *  1. Neither field set `isPassword`, so both rendered as **plain visible
 *     text** while the user typed a new password.
 *  2. It enforced only `minLength(8)` here while registration enforced five
 *     complexity rules, letting a user reset to a password they could not have
 *     registered with. Both now share `resetPasswordSchema`, and the
 *     match check is in the schema rather than a post-submit toast.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import { StyleSheet, Text, View } from 'react-native';

import { BrandMark } from '../../../components/BrandMark';
import { Button } from '../../../components/ui/Button';
import { PasswordField } from '../../../components/ui/Field';
import { Screen } from '../../../components/ui/Surface';
import { space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';
import { showError } from '../../../core/utils/toast';
import { useResetPassword } from '../hooks/useAuth';
import { resetPasswordSchema, type ResetPasswordForm } from '../model/validation';

export function ResetPasswordScreen() {
  const router = useRouter();
  const { type } = useResponsive();
  const { email = '', otp = '' } = useLocalSearchParams<{
    email?: string;
    otp?: string;
  }>();

  const { mutate: reset, isPending } = useResetPassword();

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<ResetPasswordForm>({
    resolver: zodResolver(resetPasswordSchema),
    mode: 'onTouched',
    defaultValues: { password: '', confirmPassword: '' },
  });

  const onSubmit = (values: ResetPasswordForm) => {
    if (!email || !otp) {
      showError('Your reset link has expired. Please request a new code.');
      return;
    }
    reset({ email, code: otp, newPassword: values.password });
  };

  return (
    <Screen
      edges={['top', 'bottom']}
      background={theme.surface}
      onBack={() => router.back()}
      footer={
        <Button
          label="Save new password"
          size="large"
          loading={isPending}
          onPress={handleSubmit(onSubmit)}
          testID="reset-submit"
        />
      }
    >
      <View style={styles.head}>
        <BrandMark size={52} variant="full" />
        <View>
          <Text style={[type('title'), styles.title]}>Create a new password</Text>
          <Text style={[type('body'), styles.subtitle]}>
            Set a new password to secure your account and regain access.
          </Text>
        </View>
      </View>

      <Controller
        control={control}
        name="password"
        render={({ field }) => (
          <PasswordField
            label="New password"
            placeholder="Enter new password"
            hint="At least 8 characters, with an upper and lower case letter, a number and a symbol."
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            error={errors.password?.message}
            testID="reset-password"
          />
        )}
      />

      <Controller
        control={control}
        name="confirmPassword"
        render={({ field }) => (
          <PasswordField
            label="Confirm password"
            placeholder="Enter it again"
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            error={errors.confirmPassword?.message}
            testID="reset-confirm-password"
          />
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { paddingTop: space.xxl, paddingBottom: space.xl, gap: space.lg },
  title: { fontFamily: fontWeights.bold, color: theme.text },
  subtitle: { color: theme.textMuted, marginTop: space.xs, maxWidth: 340 },
});

/**
 * Forgot password.
 *
 * WHAT CHANGED
 *
 * The same three problems the other auth screens had. A stretched
 * `app_bar_bg.png` across the top with no brand on it. `SizedBox(height:
 * 200)` before the title, measured against one 383x852 canvas and
 * multiplied by a screen ratio everywhere else, so on a 667pt handset the
 * email field sat under the keyboard. And the title centred over a
 * left-aligned field, which is two alignments on a screen with four
 * elements.
 *
 * It now matches Sign in: the logo, a heading that says what to do, the
 * field, and the action pinned at the foot.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import { StyleSheet, Text, View } from 'react-native';

import { BrandMark } from '../../../components/BrandMark';
import { Icon } from '../../../components/Icon';
import { Button } from '../../../components/ui/Button';
import { TextField } from '../../../components/ui/Field';
import { Screen } from '../../../components/ui/Surface';
import { space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';
import { useForgotPassword } from '../hooks/useAuth';
import { forgotPasswordSchema, type ForgotPasswordForm } from '../model/validation';

export function ForgotPasswordScreen() {
  const router = useRouter();
  const { type } = useResponsive();
  const { mutate: sendCode, isPending } = useForgotPassword();

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<ForgotPasswordForm>({
    resolver: zodResolver(forgotPasswordSchema),
    mode: 'onTouched',
    defaultValues: { email: '' },
  });

  const submit = handleSubmit((v) => sendCode(v.email.trim().toLowerCase()));

  return (
    <Screen
      edges={['top', 'bottom']}
      background={theme.surface}
      onBack={() => router.back()}
      footer={
        <Button
          label="Send code"
          size="large"
          loading={isPending}
          onPress={submit}
          testID="forgot-submit"
        />
      }
    >
      <View style={styles.head}>
        <BrandMark size={52} variant="full" />
        <View>
          <Text style={[type('title'), styles.title]}>Reset your password</Text>
          <Text style={[type('body'), styles.subtitle]}>
            Enter your email and Heabron will send you a 6-digit code.
          </Text>
        </View>
      </View>

      <Controller
        control={control}
        name="email"
        render={({ field }) => (
          <TextField
            label="Email"
            placeholder="you@example.com"
            icon={Icon.Email}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            returnKeyType="send"
            onSubmitEditing={() => void submit()}
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            error={errors.email?.message}
            testID="forgot-email"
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

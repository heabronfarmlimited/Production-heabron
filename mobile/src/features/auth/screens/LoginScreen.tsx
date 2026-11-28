/**
 * Sign in.
 *
 * WHAT CHANGED
 *
 * The screen was a direct transcription of the Flutter layout, spacers and
 * all: a header photograph, then `SizedBox(height: 200)`, then the title,
 * then 20, 32, 16, 17 and 71pt of hard-coded vertical space before the
 * button. Those numbers were measured against one 383x852 canvas and scaled
 * by a ratio everywhere else, so on a 667pt-tall iPhone SE the 200pt gap
 * pushed the password field under the keyboard, and on a tall Android the
 * 71pt gap left the button floating in the middle of nothing.
 *
 * The space is now structural — a header, the form, the actions — and the
 * form sits at the top of the scroll area where the keyboard cannot bury
 * it.
 *
 * "Welcome Back" over "Sign in to CoopScore Field Agent" was two headings
 * saying one thing, the second of which was the app's own name read back to
 * someone who has just opened it. One line now, and it says what to do.
 *
 * FIXED, kept: the Dart screen rendered `AuthBackButton` twice.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../../components/Icon';
import { Button } from '../../../components/ui/Button';
import { PasswordField, TextField } from '../../../components/ui/Field';
import { Screen } from '../../../components/ui/Surface';
import { routes } from '../../../core/navigation/routes';
import { space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';
import { useLogin } from '../hooks/useAuth';
import { loginSchema, type LoginForm } from '../model/validation';

export function LoginScreen() {
  const router = useRouter();
  const { type } = useResponsive();
  const { mutate: login, isPending } = useLogin();

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = (values: LoginForm) => {
    login(values);
  };

  return (
    <Screen edges={['top', 'bottom']} background={theme.surface}>
      <View style={styles.head}>
        {/*
          The brand mark, drawn rather than photographed.
          The header was a stock field photograph stretched across the top,
          which on a 360pt screen took 180pt of the only screen an agent
          sees before they can work.
        */}
        <View style={styles.mark}>
          <Icon.Farmer size={26} color={theme.textOnBrand} />
        </View>
        <Text style={[type('title'), styles.title]}>Sign in</Text>
        <Text style={[type('body'), styles.subtitle]}>
          CoopScore field agent. Use the email Heabron registered for you.
        </Text>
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
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            error={errors.email?.message}
            testID="login-email"
          />
        )}
      />

      <Controller
        control={control}
        name="password"
        render={({ field }) => (
          <PasswordField
            label="Password"
            placeholder="Your password"
            autoComplete="password"
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            error={errors.password?.message}
            testID="login-password"
          />
        )}
      />

      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Forgot your password"
        style={styles.forgot}
        onPress={() => router.push(routes.forgotPassword)}
        hitSlop={10}
      >
        <Text style={[type('label'), styles.link]}>Forgot your password?</Text>
      </Pressable>

      <Button
        label="Sign in"
        size="large"
        loading={isPending}
        onPress={handleSubmit(onSubmit)}
        testID="login-submit"
      />

      <View style={styles.signupRow}>
        <Text style={[type('body'), styles.muted]}>New agent?</Text>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Apply to become a field agent"
          onPress={() => router.push(routes.register)}
          hitSlop={10}
        >
          <Text style={[type('body'), styles.link]}>Apply to join</Text>
        </Pressable>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { paddingTop: space.xxl, paddingBottom: space.xl },
  mark: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: theme.surfaceBrand,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.lg,
  },
  title: { fontFamily: fontWeights.bold, color: theme.text },
  subtitle: { color: theme.textMuted, marginTop: space.xs, maxWidth: 320 },

  forgot: { alignSelf: 'flex-start', marginTop: -space.xs, marginBottom: space.xl },
  link: { color: theme.textLink, fontFamily: fontWeights.semiBold },

  signupRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: space.xs,
    marginTop: space.xl,
  },
  muted: { color: theme.textMuted },
});

/**
 * Form-field icons.
 *
 * These were emoji rendered as text — ✉, 🔒, 👤, 📞, 🪪, 📅, 🔍, 🏦, 📷 — each drawn by whatever
 * emoji font the handset shipped, ignoring the `color` prop they were
 * passed, and announced by a screen reader as their Unicode name rather
 * than their meaning.
 *
 * They are now the app's real icons. The file is kept so the ~18 call
 * sites that import from it keep working, and each export forwards to the
 * named icon in `components/Icon`.
 *
 * NEW CODE SHOULD IMPORT `Icon` DIRECTLY. These aliases exist to retire the
 * glyphs without touching every screen in one commit, not as a second icon
 * API.
 */
import { StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../../components/Icon';
import { palette, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';

export interface IconProps {
  color?: string;
  size?: number;
}

export const EmailIcon = Icon.Email;
export const PasswordIcon = Icon.Password;
export const PersonIcon = Icon.Agent;
export const PhoneIcon = Icon.Phone;
export const BadgeIcon = Icon.Identity;
export const CalendarIcon = Icon.Date;
export const SearchIcon = Icon.Search;
export const BankIcon = Icon.Bank;
export const CameraIcon = Icon.Camera;

/**
 * The naira sign, for a currency field's prefix.
 *
 * Not an icon — it is a character in the running type, and it has to match
 * the field's font and size or an amount reads as "₦ 40,000" in two
 * typefaces. Lucide has no naira glyph and drawing one as SVG would be
 * worse: it would not follow the OS font-size setting with the number
 * beside it.
 */
export function NairaPrefix({ color = theme.textMuted }: IconProps) {
  return <Text style={[styles.naira, { color }]}>₦</Text>;
}

/**
 * A farmer's photograph has not loaded, or there is none.
 *
 * The 👤 this replaces was a colour emoji inside a grey circle: on iOS a
 * blue-shirted bust, on Android a grey one, and it ignored the colour it
 * was given.
 */
export function PersonAvatarPlaceholder({ size = 48 }: { size?: number }) {
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
      <Icon.Agent size={Math.round(size * 0.45)} color={theme.textFaint} />
    </View>
  );
}

const styles = StyleSheet.create({
  naira: {
    fontSize: 16,
    fontFamily: fontWeights.semiBold,
    includeFontPadding: false,
  },
  avatar: {
    backgroundColor: palette.surfaceSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

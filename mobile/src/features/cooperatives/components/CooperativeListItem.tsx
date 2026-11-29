/**
 * One cooperative in the list.
 *
 * WHAT CHANGED
 *
 * The ID. `CP-OY-0007` sits under the name, which is the line the review
 * found missing: "no cooperative ID appears in any screen". It goes above
 * the location for the same reason it does on the farmer tile — somebody
 * scanning this list for a specific cooperative is matching the ID, and the
 * location is context.
 *
 * The rest is the port being brought onto the tokens: `colors.grey` for the
 * location (2.5:1 on white), a divider at a hard-coded `rgba(107,114,128,
 * 0.2)` that came out darker than every other divider in the app, and
 * `opacity: 0.6` as the pressed state, which fades the name being pressed.
 *
 * FIXED, kept from the previous version: this rendered `null` with no logo
 * and had no failure fallback either, so a cooperative without one was an
 * empty coloured circle and a list of them was a column of identical
 * blanks. `RemoteImage` shows the initials underneath and caches to disk.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../../components/Icon';
import { RemoteImage } from '../../../components/RemoteImage';
import { RecordId } from '../../../components/ui/Status';
import { palette, radius, space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';
import { initials } from '../../../core/utils/format';

export interface CooperativeListItemProps {
  name: string;
  location: string;
  /** `CP-OY-0007`. Null for a record this device has not synced yet. */
  publicId?: string | null;
  logoUrl?: string | null;
  onPress?: () => void;
  testID?: string;
}

export function CooperativeListItem({
  name,
  location,
  publicId,
  logoUrl,
  onPress,
  testID,
}: CooperativeListItemProps) {
  const { type } = useResponsive();

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${name}${publicId ? `, ${publicId}` : ''}${
        location ? `, ${location}` : ''
      }`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <RemoteImage
        uri={logoUrl}
        fallback={initials(name)}
        radius={44}
        style={styles.logo}
        transition={150}
      />

      <View style={styles.text}>
        <Text style={[type('subheading'), styles.name]} numberOfLines={1}>
          {name}
        </Text>
        <View style={styles.idLine}>
          <RecordId id={publicId} size="small" />
        </View>
        {location ? (
          <Text style={[type('caption'), styles.location]} numberOfLines={1}>
            {location}
          </Text>
        ) : null}
      </View>

      <Icon.Next size={18} color={theme.textFaint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    minHeight: 84,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.border,
  },
  pressed: { backgroundColor: palette.surfaceSunken },
  logo: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    backgroundColor: palette.surfaceSunken,
    overflow: 'hidden',
  },
  text: { flex: 1, minWidth: 0 },
  name: { fontFamily: fontWeights.semiBold, color: theme.text },
  idLine: { marginTop: space.xxs },
  location: { color: theme.textMuted, marginTop: space.xxs },
});

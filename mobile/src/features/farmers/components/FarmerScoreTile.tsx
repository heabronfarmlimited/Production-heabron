/**
 * One farmer in the list.
 *
 * WHAT CHANGED
 *
 * The first line was `"<Name> • <Cooperative>"` — the farmer's name and
 * their cooperative, joined by a bullet, in one 14pt run at the same weight.
 * The name is what an agent is scanning for and it had no more prominence
 * than the cooperative every row shares. Name on top, cooperative and crop
 * underneath.
 *
 * The score was the words "CoopScore: 78" in a colour from
 * `resolveCoopScoreColor` — which returns Material's `Colors.green`,
 * `Colors.orange` and `Colors.red`. Three problems in one element: the label
 * repeated on every row, the number told an agent nothing actionable on its
 * own, and the colour was the only thing distinguishing a good farmer from a
 * failing one, in a palette that is invisible in sunlight.
 *
 * It is the A–D grade mark now, the same object the admin portal shows, with
 * the score beneath it. A grade is what the farmer is told and what the
 * lender reads; the raw score is the supporting detail.
 *
 * FIXED, kept from the previous version: the Dart tile read the crop line
 * from `farmProfiles.first` only, so the list endpoint's camelCase `farm`
 * object produced a blank second line; and it fed `NetworkImage('')` to
 * `AppImage` when there was no photo.
 */
import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../../components/Icon';
import { GradeMark, RecordId } from '../../../components/ui/Status';
import { palette, radius, space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';
import { titleCase } from '../../../core/utils/format';
import { resolveFarm, type Farmer } from '../model/farmer';

export interface FarmerScoreTileProps {
  farmer: Farmer;
  onPress?: () => void;
  testID?: string;
}

/**
 * The grade for a score, using the bands the platform settled on.
 *
 * A≥95, B≥85, C≥75, below that D. A farmer with no score at all gets null —
 * never D. Nobody has judged them, and showing the lowest grade to someone
 * who has simply not been assessed is both wrong and the kind of thing a
 * farmer remembers being told.
 */
export function gradeForScore(score: number | null | undefined): 'A' | 'B' | 'C' | 'D' | null {
  if (score == null || Number.isNaN(Number(score))) return null;
  const n = Number(score);
  if (n >= 95) return 'A';
  if (n >= 85) return 'B';
  if (n >= 75) return 'C';
  return 'D';
}

export function FarmerScoreTile({ farmer, onPress, testID }: FarmerScoreTileProps) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const { type } = useResponsive();

  const farm = resolveFarm(farmer);
  const score = farmer.creditScore;
  const grade = gradeForScore(score);

  const name = farmer.fullName ? titleCase(farmer.fullName) : 'Name not recorded';
  const cooperative = farmer.cooperative?.name ? titleCase(farmer.cooperative.name) : null;

  // Each part only appears when it is there. The Dart version printed
  // '<crop> • <size> acres' with an empty crop and a literal '' size.
  const detail = [
    cooperative,
    farm?.cropType ? titleCase(farm.cropType) : null,
    farm?.farmSizeAcres != null ? `${farm.farmSizeAcres} acres` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const showPhoto = Boolean(farmer.farmerPhotoUrl) && !photoFailed;

  const body = (
    <View style={styles.row}>
      <View style={styles.avatar}>
        {showPhoto ? (
          <Image
            source={{ uri: farmer.farmerPhotoUrl ?? '' }}
            style={styles.avatarImage}
            contentFit="cover"
            // This tile renders per farmer in a list; without a disk cache
            // scrolling back up re-downloaded every face.
            cachePolicy="memory-disk"
            transition={180}
            onError={() => setPhotoFailed(true)}
            accessible={false}
          />
        ) : (
          <Icon.Agent size={20} color={theme.textFaint} />
        )}
      </View>

      <View style={styles.text}>
        <Text style={[type('subheading'), styles.name]} numberOfLines={1}>
          {name}
        </Text>
        {/*
          The ID, directly under the name.

          This is the line the review said was missing from the lists. It
          goes above the crop detail rather than below it because an agent
          looking for a specific farmer in a list of three hundred is
          matching the ID, not the acreage.
        */}
        <View style={styles.idLine}>
          <RecordId id={farmer.publicId} size="small" />
        </View>
        {detail.length > 0 ? (
          <Text style={[type('caption'), styles.detail]} numberOfLines={1}>
            {detail}
          </Text>
        ) : (
          <Text style={[type('caption'), styles.missing]} numberOfLines={1}>
            No farm recorded
          </Text>
        )}
      </View>

      <View style={styles.scoreCol}>
        <GradeMark grade={grade} size={34} />
        {score != null ? (
          <Text style={[type('caption'), styles.score]}>{score}</Text>
        ) : null}
      </View>

      {onPress ? <Icon.Next size={18} color={theme.textFaint} /> : null}
    </View>
  );

  if (!onPress) return body;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={
        grade ? `${name}, grade ${grade}, score ${score}` : `${name}, not yet scored`
      }
      onPress={onPress}
      style={({ pressed }) => [styles.pressable, pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressable: { marginHorizontal: -space.sm, paddingHorizontal: space.sm, borderRadius: radius.sm },
  pressed: { backgroundColor: palette.surfaceSunken },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    minHeight: 84,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.border,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: radius.full,
    backgroundColor: palette.surfaceSunken,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: { width: '100%', height: '100%' },

  text: { flex: 1, minWidth: 0 },
  name: { fontFamily: fontWeights.semiBold, color: theme.text },
  idLine: { marginTop: space.xxs },
  detail: { color: theme.textMuted, marginTop: space.xxs },
  missing: { color: theme.wait, marginTop: space.xxs },

  scoreCol: { alignItems: 'center', gap: space.xxs },
  score: {
    color: theme.textMuted,
    fontVariant: ['tabular-nums'],
    fontFamily: fontWeights.medium,
  },
});

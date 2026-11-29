/**
 * `_UploadCard` / `_MultiUploadCard` / `_buildUploadRow` — one implementation
 * of each instead of the copies that lived privately in add_farmer_view.dart,
 * edit_farmer_view.dart and record_yields_view.dart.
 *
 * Copy is preserved verbatim:
 *   single  — 'File attached' / 'Tap to upload'
 *   multi   — '<n> photos added' / 'Tap to add photos'
 *   yield   — '<n> files selected' / 'File selected'
 *
 * The edit variants took an `existingUrl` and rendered `Image.network` with an
 * `errorBuilder` falling back to a broken-image icon; `previewUri` covers both
 * a freshly picked local file and a stored remote URL.
 */
import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppLoading } from '../../../components/AppLoading';
import { Icon } from '../../../components/Icon';
import { colors } from '../../../core/theme/colors';
import { h, r, spMin } from '../../../core/theme/responsive';
import { palette, radius, space, theme } from '../../../core/theme/tokens';
import { fontWeights, textTheme } from '../../../core/theme/typography';
import { staticType } from '../../../core/theme/useResponsive';

/** The Record Yields upload rows, which keep their own slightly bluer border. */
const YIELD_BORDER = '#D6DDEB';

export interface UploadCardProps {
  title: string;
  subtitle?: string;
  /** Local file URI or stored remote URL. */
  previewUri?: string | null;
  hasValue: boolean;
  uploading?: boolean;
  onPress: () => void;
  onClear?: () => void;
  error?: string;
  testID?: string;
}

export function UploadCard({
  title,
  subtitle,
  previewUri,
  hasValue,
  uploading = false,
  onPress,
  onClear,
  error,
  testID,
}: UploadCardProps) {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>{title}</Text>

      {subtitle ? (
        <>
          <View style={{ height: h(4) }} />
          <Text style={styles.subtitle}>{subtitle}</Text>
        </>
      ) : null}

      <View style={{ height: h(8) }} />

      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityHint={hasValue ? 'File attached' : 'Tap to upload'}
        onPress={onPress}
        style={[styles.card, hasValue ? styles.cardFilled : styles.cardIdle]}
      >
        {/* A tick once a file is attached, a camera before. The ☁ this
            replaces meant "cloud", which is where the file is NOT yet. */}
        {hasValue ? (
          <Icon.Ok size={20} color={theme.good} />
        ) : (
          <Icon.Upload size={20} color={theme.textMuted} />
        )}

        <Text
          style={[styles.cardLabel, hasValue ? styles.filledText : styles.idleText]}
          numberOfLines={1}
        >
          {hasValue ? 'File attached' : 'Tap to upload'}
        </Text>

        {uploading ? (
          <AppLoading color={theme.actionPrimary} />
        ) : previewUri ? (
          <Thumbnail uri={previewUri} size={40} />
        ) : null}

        {hasValue && onClear && !uploading ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove ${title}`}
            hitSlop={8}
            onPress={onClear}
            style={styles.clear}
          >
            <Icon.Close size={16} color={theme.textMuted} />
          </Pressable>
        ) : null}
      </Pressable>

      {error ? (
        <Text style={styles.error} numberOfLines={2}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export interface MultiUploadCardProps {
  title: string;
  /** Uploaded remote URLs. */
  urls: string[];
  /**
   * How many the flow asks for, and the hard ceiling.
   *
   * `recommended` is a target, not a gate: the card says how many more are
   * wanted but the form still saves below it. An agent on a weak connection
   * who gets six photos up must not be blocked from recording the farmer at
   * all — the flow's own exception list treats a stalled upload as something
   * to recover from, not a reason to lose the record.
   *
   * `max` IS enforced, because the server rejects more than it allows and a
   * 422 after ten uploads is a bad way to learn that.
   */
  recommended?: number;
  max?: number;
  /** Local previews still uploading. */
  pendingUris?: string[];
  uploading?: boolean;
  onPress: () => void;
  onRemove?: (index: number) => void;
  testID?: string;
}

export function MultiUploadCard({
  title,
  urls,
  pendingUris = [],
  uploading = false,
  recommended,
  max,
  onPress,
  onRemove,
  testID,
}: MultiUploadCardProps) {
  const previews = [...urls, ...pendingUris];
  const count = previews.length;
  const hasValue = count > 0;
  const atMax = max != null && count >= max;
  const shortBy = recommended != null ? Math.max(0, recommended - count) : 0;

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{title}</Text>

      {recommended != null && shortBy > 0 ? (
        <Text style={styles.guidance}>
          {`${recommended} recommended — ${shortBy} more to go. You can still save with fewer.`}
        </Text>
      ) : null}

      <View style={{ height: h(8) }} />

      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={title}
        onPress={atMax ? undefined : onPress}
        style={[styles.card, styles.cardColumn, hasValue ? styles.cardFilled : styles.cardIdle]}
      >
        <View style={styles.cardRow}>
          {hasValue ? (
            <Icon.Ok size={20} color={theme.good} />
          ) : (
            <Icon.Camera size={20} color={theme.textMuted} />
          )}
          <Text style={[styles.cardLabel, hasValue ? styles.filledText : styles.idleText]}>
            {hasValue
              ? `${count} photo${count === 1 ? '' : 's'} added${atMax ? ' (maximum)' : ''}`
              : 'Tap to add photos'}
          </Text>
          {uploading ? <AppLoading color={theme.actionPrimary} /> : null}
        </View>

        {hasValue ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.strip}
            contentContainerStyle={styles.stripContent}
          >
            {previews.map((uri, index) => (
              <View key={`${uri}-${index}`} style={styles.stripItem}>
                <Thumbnail uri={uri} size={60} />
                {onRemove && index < urls.length ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove photo ${index + 1}`}
                    hitSlop={6}
                    onPress={() => onRemove(index)}
                    style={styles.stripRemove}
                  >
                    <Icon.Close size={12} color={palette.white} />
                  </Pressable>
                ) : null}
              </View>
            ))}
          </ScrollView>
        ) : null}
      </Pressable>
    </View>
  );
}

export interface UploadRowProps {
  title: string;
  hasFile: boolean;
  /** When set, renders '<n> files selected' instead of 'File selected'. */
  fileCount?: number;
  uploading?: boolean;
  onPress: () => void;
  testID?: string;
}

/** `_buildUploadRow` from record_yields_view.dart. */
export function UploadRow({
  title,
  hasFile,
  fileCount,
  uploading = false,
  onPress,
  testID,
}: UploadRowProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={styles.uploadRow}
    >
      {hasFile ? (
        <Icon.Ok size={20} color={theme.good} />
      ) : (
        <Icon.Upload size={20} color={theme.textMuted} />
      )}

      <View style={styles.uploadRowText}>
        <Text style={styles.uploadRowTitle}>{title}</Text>
        {hasFile ? (
          <Text style={styles.uploadRowSubtitle}>
            {fileCount != null ? `${fileCount} files selected` : 'File selected'}
          </Text>
        ) : null}
      </View>

      {uploading ? (
        <AppLoading color={theme.actionPrimary} />
      ) : (
        <Text accessible={false} style={styles.chevron}>
          ›
        </Text>
      )}
    </Pressable>
  );
}

/** Falls back to a photo icon when the file will not decode. */
function Thumbnail({ uri, size }: { uri: string; size: number }) {
  const [failed, setFailed] = useState(false);
  const box = { width: r(size), height: r(size), borderRadius: r(4) };

  if (failed) {
    return (
      <View style={[styles.thumbFallback, box]}>
        <Icon.Photo size={Math.round(size * 0.4)} color={theme.textFaint} />
      </View>
    );
  }

  return (
    <Image
      source={{ uri }}
      style={box}
      contentFit="cover"
      // Thumbnails are re-rendered on every keystroke in the form around
      // them; caching stops each one re-decoding.
      cachePolicy="memory-disk"
      transition={150}
      onError={() => setFailed(true)}
      accessible={false}
    />
  );
}

const styles = StyleSheet.create({
  /** The target, stated without making it a requirement. */
  guidance: {
    ...textTheme.bodySmall,
    fontSize: spMin(11),
    color: colors.secondaryTextColor,
    lineHeight: spMin(15),
    marginTop: h(2),
  },
  container: {
    alignSelf: 'stretch',
  },
  title: {
    ...staticType('label'),
    fontFamily: fontWeights.medium,
    color: theme.text,
  },
  subtitle: {
    ...staticType('caption'),
    color: theme.textMuted,
  },
  /*
   * The tile.
   *
   * `gap` is the fix: this was a row with no gap at all, so the upload icon
   * sat flush against "Tap to upload" with the two glyphs touching. The
   * spacing used to come from `styles.glyph`'s marginRight, which belonged
   * to the text character this icon replaced and was never applied to the
   * icon — so the redesign silently removed the only thing separating them.
   *
   * 56pt minimum, so an empty tile is a comfortable target rather than a
   * thin strip, and the radius and border come from the tokens like every
   * other surface on the form.
   */
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.base,
    paddingVertical: space.md,
    backgroundColor: theme.surface,
    borderRadius: radius.sm,
    borderWidth: 1,
  },
  cardColumn: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cardIdle: {
    borderColor: theme.border,
  },
  // An attached file reads as done: the brand border and a tinted fill, so
  // a form of six uploads shows at a glance which are still outstanding.
  cardFilled: {
    borderColor: palette.forest200,
    backgroundColor: theme.goodSoft,
  },
  cardLabel: {
    ...staticType('body'),
    flex: 1,
  },
  // Was `colors.grey` (#9CA3AF) — 2.5:1 on white, and this is the only
  // text on the control.
  idleText: {
    color: theme.textMuted,
  },
  filledText: {
    color: palette.forest700,
    fontFamily: fontWeights.medium,
  },
  successText: {
    color: colors.success,
  },
  clear: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearText: {
    color: colors.failure,
    fontSize: spMin(14),
  },
  strip: {
    marginTop: r(12),
    flexGrow: 0,
  },
  stripContent: {
    gap: r(8),
  },
  stripItem: {
    position: 'relative',
  },
  stripRemove: {
    position: 'absolute',
    top: -r(4),
    right: -r(4),
    width: r(18),
    height: r(18),
    borderRadius: r(18),
    backgroundColor: colors.failure,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripRemoveText: {
    color: colors.white,
    fontSize: spMin(10),
    lineHeight: spMin(12),
  },
  uploadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: r(16),
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: YIELD_BORDER,
    borderRadius: r(8),
  },
  uploadRowText: {
    flex: 1,
  },
  uploadRowTitle: {
    ...textTheme.bodyMedium,
    fontSize: spMin(14),
    fontFamily: fontWeights.semiBold,
    fontWeight: '600',
  },
  uploadRowSubtitle: {
    ...textTheme.bodySmall,
    fontSize: spMin(12),
    color: colors.success,
  },
  chevron: {
    fontSize: spMin(22),
    color: colors.grey,
  },
  thumbFallback: {
    backgroundColor: colors.secondary100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbFallbackText: {
    fontSize: spMin(16),
  },
  error: {
    ...textTheme.bodySmall,
    fontSize: spMin(12),
    color: colors.failure,
    marginTop: r(4),
  },
});

/**
 * The marks that say what state something is in: status, credit grade, sync.
 *
 * WHAT THIS REPLACES
 *
 * Status was rendered differently on every screen — a coloured dot here, a
 * pill there, bare coloured text elsewhere — drawn from a `helper.dart`
 * resolver that returned Material's `Colors.green`, `Colors.orange`,
 * `Colors.yellow` and `Colors.red`. #FFEB3B yellow on white is 1.3:1; in
 * direct sunlight, which is where this app is used, it is not there at all.
 *
 * THE RULE HERE: colour never carries a meaning on its own.
 *
 * Every state mark has an icon or a shape as well as a colour. That covers
 * the ~8% of men with a colour-vision deficiency, and it covers everyone
 * else at midday in Makurdi, which is the harder case. A field agent
 * deciding whether a farmer's record synced cannot be made to squint.
 */
import { StyleSheet, Text, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';

import { radius, space, theme } from '../../core/theme/tokens';
import { fontWeights } from '../../core/theme/typography';
import { useResponsive } from '../../core/theme/useResponsive';
import { Icon } from '../Icon';

/* ───────────────────────────────────────────── status pill */

export type Tone = 'good' | 'wait' | 'bad' | 'idle';

const TONE: Record<Tone, { fg: string; bg: string; Glyph: typeof Icon.Ok }> = {
  good: { fg: theme.good, bg: theme.goodSoft, Glyph: Icon.Ok },
  wait: { fg: theme.wait, bg: theme.waitSoft, Glyph: Icon.Pending },
  bad: { fg: theme.bad, bg: theme.badSoft, Glyph: Icon.Warning },
  idle: { fg: theme.idle, bg: theme.idleSoft, Glyph: Icon.Info },
};

/**
 * Maps a backend status string to a tone.
 *
 * One table, so "approved" is the same green everywhere. The screens used to
 * decide this inline and disagreed: a verified production was `Colors.green`
 * on one screen and `AppColors.success` on another, which are different
 * greens.
 */
const STATUS_TONE: Record<string, Tone> = {
  // good
  active: 'good', approved: 'good', verified: 'good', completed: 'good',
  paid: 'good', settled: 'good', synced: 'good', disbursed: 'good',
  // waiting
  pending: 'wait', pending_verification: 'wait', processing: 'wait',
  submitted: 'wait', under_review: 'wait', queued: 'wait', in_review: 'wait',
  // bad
  rejected: 'bad', failed: 'bad', cancelled: 'bad', suspended: 'bad',
  expired: 'bad', withdrawn: 'bad',
  // neutral
  draft: 'idle', inactive: 'idle', unknown: 'idle', superseded: 'idle',
};

export function toneForStatus(status?: string | null): Tone {
  if (!status) return 'idle';
  return STATUS_TONE[String(status).toLowerCase()] ?? 'idle';
}

/** Turns `pending_verification` into `Pending verification`. */
export function readableStatus(status?: string | null): string {
  if (!status) return 'Unknown';
  const words = String(status).replace(/[._]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function StatusPill({
  status,
  label,
  tone,
  style,
}: {
  status?: string | null;
  /** Overrides the words. The tone still comes from `status` unless given. */
  label?: string;
  tone?: Tone;
  style?: StyleProp<ViewStyle>;
}) {
  const { type } = useResponsive();
  const t = tone ?? toneForStatus(status);
  const { fg, bg, Glyph } = TONE[t];
  const text = label ?? readableStatus(status);

  return (
    <View
      style={[styles.pill, { backgroundColor: bg }, style]}
      accessible
      accessibilityLabel={`Status: ${text}`}
    >
      <Glyph size={14} color={fg} />
      <Text numberOfLines={1} style={[type('caption'), styles.pillText, { color: fg }]}>
        {text}
      </Text>
    </View>
  );
}

/* ───────────────────────────────────────────── credit grade */

export type Grade = 'A' | 'B' | 'C' | 'D' | null | undefined;

const GRADE: Record<string, { fg: string; bg: string }> = {
  A: { fg: theme.gradeA, bg: theme.gradeASoft },
  B: { fg: theme.gradeB, bg: theme.gradeBSoft },
  C: { fg: theme.gradeC, bg: theme.gradeCSoft },
  D: { fg: theme.gradeD, bg: theme.gradeDSoft },
};

/**
 * The A–D mark.
 *
 * A square, not a circle, and the same size wherever it appears, so it reads
 * as one recurring object rather than a decoration that changes per screen.
 *
 * An unscored farmer gets a dash and the words "Not yet scored" — never a D.
 * A farmer nobody has scored has not failed anything, and showing them the
 * lowest grade is both wrong and the kind of thing a farmer remembers.
 */
export function GradeMark({
  grade,
  size = 32,
  showLabel = false,
}: {
  grade: Grade;
  size?: number;
  showLabel?: boolean;
}) {
  const { type } = useResponsive();
  const key = grade ? String(grade).toUpperCase() : '';
  // Narrowed once, here: `GRADE[key]` is `| undefined` to TypeScript, and
  // the three reads below each needed their own guard without this.
  const g = GRADE[key] ?? { fg: theme.gradeNone, bg: theme.gradeNoneSoft };
  const scored = key in GRADE;

  const mark = (
    <View
      style={[
        styles.grade,
        {
          width: size,
          height: size,
          backgroundColor: g.bg,
          borderColor: scored ? g.fg : theme.border,
        },
      ]}
    >
      <Text
        allowFontScaling={false}
        style={[
          styles.gradeText,
          { fontSize: size * 0.45, color: g.fg },
        ]}
      >
        {scored ? key : '–'}
      </Text>
    </View>
  );

  if (!showLabel) {
    return (
      <View accessible accessibilityLabel={scored ? `Grade ${key}` : 'Not yet scored'}>
        {mark}
      </View>
    );
  }

  return (
    <View style={styles.gradeRow} accessible accessibilityLabel={scored ? `Grade ${key}` : 'Not yet scored'}>
      {mark}
      <Text style={[type('caption'), styles.gradeLabel]}>
        {scored ? `Grade ${key}` : 'Not yet scored'}
      </Text>
    </View>
  );
}

/* ───────────────────────────────────────────── sync */

export type SyncState = 'online' | 'offline' | 'syncing' | 'failed';

/**
 * Whether the agent's work has left the phone.
 *
 * The most important three words on the screen and they used to be a ☁ in
 * the corner. An agent who has spent an afternoon registering eleven farmers
 * on a phone with no signal needs to know, without tapping anything, that
 * the work is still only on the phone — and needs to know the moment it is
 * not.
 *
 * The count is part of the label rather than a separate badge: "3 waiting"
 * is the fact; a red dot over a cloud is a puzzle.
 */
export function SyncBadge({
  state,
  pending = 0,
  onPress,
}: {
  state: SyncState;
  pending?: number;
  onPress?: () => void;
}) {
  const { type } = useResponsive();

  const config = {
    online:
      pending > 0
        ? { Glyph: Icon.Sync, fg: theme.wait, bg: theme.waitSoft, text: `${pending} to upload` }
        : { Glyph: Icon.Ok, fg: theme.good, bg: theme.goodSoft, text: 'All saved' },
    syncing: { Glyph: Icon.Sync, fg: theme.wait, bg: theme.waitSoft, text: 'Uploading…' },
    offline: {
      Glyph: Icon.Offline,
      fg: theme.idle,
      bg: theme.idleSoft,
      text: pending > 0 ? `${pending} held offline` : 'Offline',
    },
    failed: { Glyph: Icon.Warning, fg: theme.bad, bg: theme.badSoft, text: `${pending} failed` },
  }[state];

  return (
    <View
      style={[styles.pill, { backgroundColor: config.bg }]}
      accessible
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={config.text}
    >
      <config.Glyph size={14} color={config.fg} />
      <Text style={[type('caption'), styles.pillText, { color: config.fg }]}>{config.text}</Text>
    </View>
  );
}

/* ───────────────────────────────────────────── metric */

/**
 * A number that is the point of a tile.
 *
 * The figure leads and the label sits under it, because the agent is
 * scanning for the number. The old tiles put a small-caps label on top and
 * the number below, which reads the other way round.
 *
 * Figures are tabular so a column of them lines up on the decimal — without
 * it, 1,248 and 37 sit at different widths and a grid of counts looks
 * ragged.
 */
export function Metric({
  value,
  label,
  caption,
  tone = 'default',
}: {
  value: string | number;
  label: string;
  caption?: string;
  tone?: 'default' | 'good' | 'wait' | 'bad';
}) {
  const { type } = useResponsive();
  const color =
    tone === 'good' ? theme.good : tone === 'wait' ? theme.wait : tone === 'bad' ? theme.bad : theme.text;

  return (
    <View>
      <Text style={[type('title'), styles.metricValue, { color }]} numberOfLines={1}>
        {value}
      </Text>
      <Text style={[type('label'), styles.metricLabel]} numberOfLines={2}>
        {label}
      </Text>
      {caption ? (
        <Text style={[type('caption'), styles.metricCaption]} numberOfLines={2}>
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * A record's public ID — `CP-OY-0007`, `FM-OY-000317-4`.
 *
 * WHY THIS IS A COMPONENT AND NOT A `<Text>`
 *
 * Three things have to be right every time it appears, and they were not
 * going to be if each of the nine screens that show an ID formatted its own.
 *
 * It is set in tabular figures at a fixed character width, because the one
 * thing anybody does with this string is compare it to another one — on a
 * screen, on a printed consent form, or read down a phone line. Proportional
 * digits make two IDs that differ in one place look the same length.
 *
 * It is selectable, so an agent can copy it into a message rather than
 * transcribe it.
 *
 * And when it is missing, it says why. A record created offline has no ID
 * until it syncs — the server allocates it — so a blank here would read as
 * "this farmer has no ID", which is a data problem, rather than "not yet",
 * which is a queue. The pending state carries the offline icon, the same
 * one the sync badge uses, so the two are recognisably the same condition.
 */
export function RecordId({
  id,
  size = 'normal',
  prefix,
}: {
  id?: string | null;
  /** `small` for a list row, `normal` for a detail header. */
  size?: 'small' | 'normal';
  /** A word before the ID, e.g. "Cooperative". Omitted in lists. */
  prefix?: string;
}) {
  const { type } = useResponsive();
  const step = size === 'small' ? 'caption' : 'label';

  if (!id) {
    return (
      <View style={styles.idRow}>
        <Icon.Offline size={size === 'small' ? 12 : 14} color={theme.wait} />
        <Text style={[type(step), styles.idPending]}>ID pending sync</Text>
      </View>
    );
  }

  return (
    <View style={styles.idRow}>
      <Text
        selectable
        style={[type(step), styles.idText]}
        numberOfLines={1}
        accessibilityLabel={`${prefix ? `${prefix} ` : ''}I D ${id.split('').join(' ')}`}
      >
        {prefix ? `${prefix} ` : ''}
        {id}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  idRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  idText: {
    color: theme.textMuted,
    fontFamily: fontWeights.medium,
    // The IDs are compared character by character far more often than they
    // are read as words.
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.2,
  },
  idPending: { color: theme.wait, fontFamily: fontWeights.medium },

  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    alignSelf: 'flex-start',
    paddingHorizontal: space.sm,
    paddingVertical: space.xs + 1,
    borderRadius: radius.full,
  },
  pillText: { fontFamily: fontWeights.semiBold },

  grade: {
    borderRadius: radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gradeText: { fontFamily: fontWeights.bold, includeFontPadding: false },
  gradeRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  gradeLabel: { color: theme.textMuted, fontFamily: fontWeights.medium },

  metricValue: {
    fontFamily: fontWeights.bold,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  metricLabel: { color: theme.text, fontFamily: fontWeights.medium, marginTop: space.xs },
  metricCaption: { color: theme.textMuted, marginTop: space.xxs },

});

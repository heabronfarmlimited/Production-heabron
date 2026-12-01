/**
 * Messages to carry.
 *
 * A supplier or an aggregator needs to reach a farmer. The farmer has no
 * account on Heabron, and their phone number is masked from partners —
 * so the message comes here, to the agent who holds that farmer's
 * record, and the agent delivers it on their next visit.
 *
 * The screen is built around that one job: who is asking, which farmer,
 * what to say, and a way to report back what the farmer said. The note
 * is the part a partner actually waits for — "phone off, will try at the
 * market" answers more than a delivery tick does — so it is asked for
 * rather than offered.
 */
import { FlashList } from '@shopify/flash-list';
import { useState } from 'react';
import {
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { AppLoading } from '../../../components/AppLoading';
import { AppSkeleton } from '../../../components/AppSkeleton';
import { AuthBackButton } from '../../../components/BaseAppBar';
import { colors } from '../../../core/theme/colors';
import { h, r, spMin, w } from '../../../core/theme/responsive';
import { fontWeights, textTheme } from '../../../core/theme/typography';
import { formatRelativeTime } from '../../../core/utils/format';
import { useMarkDelivered } from '../hooks/useMarkDelivered';
import { useMessages } from '../hooks/useMessages';
import type { PartnerMessage } from '../model/partnerMessage';

export function MessagesScreen() {
  const {
    items,
    isLoading,
    isRefetching,
    isFetchingNextPage,
    hasNextPage,
    loadMore,
    refresh,
    showAll,
    setShowAll,
  } = useMessages();

  const { markAsDelivered, isPending } = useMarkDelivered();
  // Which card has its note box open, and what is in it.
  const [openId, setOpenId] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const waiting = items.filter((m) => m.status === 'routed').length;

  return (
    <AppSkeleton bodyPadding={styles.bodyPadding}>
      <View style={{ height: h(20) }} />
      <View style={styles.gutter}>
        <View style={styles.backRow}>
          <AuthBackButton />
        </View>
        <View style={{ height: h(12) }} />
        <View style={styles.headerRow}>
          <Text style={styles.heading}>Messages to carry</Text>
          {waiting > 0 ? (
            <View style={styles.pill}>
              <Text style={styles.pillText}>{waiting}</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.sub}>
          Partners cannot reach farmers directly. Pass these on when you next see them.
        </Text>
        <Pressable onPress={() => setShowAll(!showAll)} hitSlop={8}>
          <Text style={styles.toggle}>
            {showAll ? 'Show only what is waiting' : 'Show delivered too'}
          </Text>
        </Pressable>
      </View>

      <View style={{ height: h(12) }} />

      <FlashList
        data={items}
        keyExtractor={(m: PartnerMessage) => m.id}
        contentContainerStyle={{ paddingHorizontal: r(16) }}
        renderItem={({ item }) => {
          const done = item.status === 'delivered';
          const isOpen = openId === item.id;
          return (
            <View style={[styles.card, done && styles.cardDone]}>
              {/* Two lines, not "partner > farmer" on one: an arrow
                  glyph is drawn by whatever font the handset has and is
                  read aloud as its Unicode name, and the app's own icon
                  test refuses them. Words say it better anyway. */}
              <Text style={styles.from}>{item.partnerName || 'A partner'}</Text>
              <Text style={styles.code}>
                for {item.subjectName || 'a farmer'}
                {item.subjectPublicId ? ` · ${item.subjectPublicId}` : ''}
              </Text>

              <Text style={styles.body}>{item.body}</Text>

              <Text style={styles.meta}>
                {done
                  ? `Delivered ${item.deliveredAt ? formatRelativeTime(item.deliveredAt) : ''}`
                  : `Asked ${formatRelativeTime(item.createdAt)}`}
              </Text>

              {item.deliveryNote ? (
                <Text style={styles.note}>You reported: {item.deliveryNote}</Text>
              ) : null}

              {!done ? (
                isOpen ? (
                  <View>
                    <TextInput
                      style={styles.input}
                      value={note}
                      onChangeText={setNote}
                      placeholder="What did the farmer say?"
                      placeholderTextColor={colors.secondary400}
                      multiline
                      maxLength={1000}
                    />
                    <View style={styles.actionRow}>
                      <Pressable
                        hitSlop={8}
                        onPress={() => {
                          setOpenId(null);
                          setNote('');
                        }}
                      >
                        <Text style={styles.cancel}>Cancel</Text>
                      </Pressable>
                      <Pressable
                        hitSlop={8}
                        disabled={isPending}
                        onPress={() => {
                          markAsDelivered(item.id, note.trim() || undefined);
                          setOpenId(null);
                          setNote('');
                        }}
                      >
                        <Text style={styles.confirm}>
                          {isPending ? 'Saving…' : 'Mark delivered'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <Pressable
                    hitSlop={8}
                    onPress={() => {
                      setOpenId(item.id);
                      setNote('');
                    }}
                  >
                    <Text style={styles.confirm}>I passed this on</Text>
                  </Pressable>
                )
              ) : null}
            </View>
          );
        }}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={refresh}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
        ListEmptyComponent={
          isLoading ? null : (
            <View style={styles.empty}>
              <Text style={styles.emptyText}>
                {showAll
                  ? 'No partner has asked you to pass on a message.'
                  : 'Nothing waiting. Every message has been passed on.'}
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          hasNextPage || isFetchingNextPage ? (
            <View style={styles.footer}>
              <AppLoading color={colors.primary} />
            </View>
          ) : (
            <View style={{ height: h(24) }} />
          )
        }
      />
    </AppSkeleton>
  );
}

const styles = StyleSheet.create({
  bodyPadding: { paddingHorizontal: 0 },
  gutter: { paddingHorizontal: r(16) },
  backRow: { alignSelf: 'flex-start' },
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  heading: {
    ...textTheme.headlineMedium,
    fontSize: spMin(24),
    fontFamily: fontWeights.bold,
    fontWeight: '700',
  },
  pill: {
    marginLeft: r(8),
    paddingHorizontal: w(10),
    paddingVertical: h(4),
    borderRadius: r(20),
    backgroundColor: colors.primary,
  },
  pillText: {
    ...textTheme.bodySmall,
    fontSize: spMin(12),
    fontFamily: fontWeights.bold,
    fontWeight: '700',
    color: colors.white,
  },
  sub: {
    ...textTheme.bodySmall,
    fontSize: spMin(14),
    color: colors.secondary400,
    marginTop: h(6),
  },
  toggle: {
    ...textTheme.bodySmall,
    fontSize: spMin(14),
    fontFamily: fontWeights.semiBold,
    fontWeight: '600',
    color: colors.primary,
    marginTop: h(10),
  },
  card: {
    borderRadius: r(12),
    borderWidth: 1,
    borderColor: colors.secondary100 ?? '#E4E7E5',
    backgroundColor: colors.white,
    padding: r(14),
    marginBottom: h(12),
  },
  cardDone: { opacity: 0.7 },
  from: {
    ...textTheme.bodyMedium,
    fontSize: spMin(14),
    fontFamily: fontWeights.semiBold,
    fontWeight: '600',
  },
  code: {
    ...textTheme.bodySmall,
    fontSize: spMin(12),
    color: colors.secondary400,
    marginTop: h(2),
  },
  body: {
    ...textTheme.bodyMedium,
    fontSize: spMin(15),
    marginTop: h(8),
  },
  meta: {
    ...textTheme.bodySmall,
    fontSize: spMin(12),
    color: colors.secondary400,
    marginTop: h(8),
  },
  note: {
    ...textTheme.bodySmall,
    fontSize: spMin(13),
    color: colors.primary,
    marginTop: h(6),
  },
  input: {
    ...textTheme.bodyMedium,
    fontSize: spMin(14),
    borderWidth: 1,
    borderColor: colors.secondary100 ?? '#E4E7E5',
    borderRadius: r(8),
    paddingHorizontal: r(10),
    paddingVertical: h(8),
    marginTop: h(10),
    minHeight: h(64),
    textAlignVertical: 'top',
  },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: w(16),
    marginTop: h(10),
  },
  cancel: {
    ...textTheme.bodySmall,
    fontSize: spMin(14),
    fontFamily: fontWeights.semiBold,
    fontWeight: '600',
    color: colors.secondary400,
  },
  confirm: {
    ...textTheme.bodySmall,
    fontSize: spMin(14),
    fontFamily: fontWeights.semiBold,
    fontWeight: '600',
    color: colors.primary,
    marginTop: h(10),
  },
  empty: { paddingVertical: h(48), alignItems: 'center' },
  emptyText: {
    ...textTheme.bodySmall,
    fontSize: spMin(14),
    color: colors.secondary400,
    textAlign: 'center',
  },
  footer: { paddingVertical: h(16), alignItems: 'center' },
});

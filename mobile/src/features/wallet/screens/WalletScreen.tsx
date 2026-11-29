/**
 * Wallet.
 *
 * WHAT THIS SCREEN IS FOR
 *
 * An agent is paid per record and buys inputs on Heabron's behalf, so this
 * is their earnings and their float. The question they open it with is "how
 * much do I have, and has the settlement I asked for been paid".
 *
 * WHAT CHANGED
 *
 * The balance was a number under a 14pt grey "Balance" label, with the two
 * actions 42pt below it as a pair of equal buttons — "Request Settlement"
 * and "Transaction History", both styled as primary-weight decisions. Only
 * one of those is a decision; the other is a link to a list.
 *
 * The balance now leads the screen at display size, the one real action sits
 * under it, and the history is reached by the section heading's own link,
 * where "View all" belongs. That also removes the second full-width button
 * competing with the first on a 360pt screen, where the two labels wrapped.
 *
 * Pending settlements get their own line. An agent who requested ₦40,000
 * yesterday needs to see that it is in flight before they conclude the
 * balance is wrong.
 *
 * The visibility toggle is kept — these phones are shared and used in
 * public — but it is now a labelled control rather than an eye glyph, and
 * the icon is the app's, not 👁 / 🙈.
 */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../../components/Icon';
import { Button } from '../../../components/ui/Button';
import { Card, EmptyState, Screen, Section } from '../../../components/ui/Surface';
import { routes } from '../../../core/navigation/routes';
import { palette, space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';
import { formatNaira } from '../../../core/utils/format';
import { TransactionRow } from '../components/TransactionRow';
import { useSettlements } from '../hooks/useSettlements';
import { useWallet, useWalletTransactions } from '../hooks/useWallet';
import type { WalletTransaction } from '../model/walletTransaction';

/** Shown in place of the figure when the agent hides it. */
const MASKED_BALANCE = '₦ ••••••';

/** How many transactions the wallet itself shows before "View all". */
const RECENT_COUNT = 5;

export function WalletScreen() {
  const router = useRouter();
  const { type } = useResponsive();
  const [showBalance, setShowBalance] = useState(true);

  const { wallet, isLoading: walletLoading, refresh: refreshWallet } = useWallet();
  const {
    items,
    isLoading: txLoading,
    isRefetching,
    refresh: refreshTransactions,
  } = useWalletTransactions();
  const { items: settlements } = useSettlements();

  const recent = items.slice(0, RECENT_COUNT);
  const balanceText = showBalance ? formatNaira(wallet?.balance) : MASKED_BALANCE;

  /*
   * Money already asked for.
   *
   * Summed from the settlement list rather than read off the wallet: the
   * wallet payload has no such field, and inventing one would have shown
   * ₦0 forever while looking like it worked.
   */
  const pending = settlements
    .filter((s) => String(s.status ?? '').toLowerCase() === 'pending')
    .reduce((total, s) => total + (Number(s.amount) || 0), 0);

  const openTransaction = (transaction: WalletTransaction) => {
    if (transaction.id) router.push(routes.transactionDetails(transaction.id));
  };

  const refreshAll = () => {
    refreshWallet();
    refreshTransactions();
  };

  const loadingFirstTime = (walletLoading || txLoading) && !wallet && items.length === 0;

  return (
    <Screen onRefresh={refreshAll} refreshing={isRefetching}>
      <Text style={[type('title'), styles.heading]}>Wallet</Text>

      {/* The figure, and the one action on it. */}
      <Card style={styles.balanceCard}>
        <View style={styles.balanceHead}>
          <Text style={[type('label'), styles.balanceLabel]}>Available balance</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={showBalance ? 'Hide balance' : 'Show balance'}
            onPress={() => setShowBalance((v) => !v)}
            hitSlop={12}
            style={({ pressed }) => pressed && styles.dim}
          >
            {showBalance ? (
              <Icon.Hide size={20} color={theme.textMuted} />
            ) : (
              <Icon.Reveal size={20} color={theme.textMuted} />
            )}
          </Pressable>
        </View>

        <Text
          style={[type('display'), styles.balance]}
          numberOfLines={1}
          adjustsFontSizeToFit
          accessibilityLabel={showBalance ? `Balance ${balanceText}` : 'Balance hidden'}
        >
          {loadingFirstTime ? '—' : balanceText}
        </Text>

        {/*
          Money already asked for.
          Without this line the balance looks wrong to an agent who
          requested a settlement yesterday and is counting on it.
        */}
        {pending > 0 ? (
          <View style={styles.pendingRow}>
            <Icon.Pending size={14} color={theme.wait} />
            <Text style={[type('caption'), styles.pendingText]}>
              {formatNaira(pending)} requested, waiting on Heabron
            </Text>
          </View>
        ) : null}

        <Button
          label="Request settlement"
          icon={Icon.MoneyOut}
          onPress={() => router.push(routes.settlementRequest)}
          style={styles.action}
          testID="wallet-request-settlement"
        />
      </Card>

      <Section
        title="Recent transactions"
        action={
          items.length > 0
            ? { label: 'View all', onPress: () => router.push(routes.transactionHistory) }
            : undefined
        }
      >
        <Card flush>
          {recent.length === 0 ? (
            <EmptyState
              icon={Icon.Wallet}
              title={loadingFirstTime ? 'Loading' : 'Nothing yet'}
              body={
                loadingFirstTime
                  ? undefined
                  : 'Payments for records you file, and the inputs you buy, appear here.'
              }
            />
          ) : (
            <View style={styles.rows}>
              {recent.map((item, index) => (
                <TransactionRow
                  key={item.id ?? `${item.reference ?? 'tx'}-${index}`}
                  transaction={item}
                  variant="wallet"
                  onPress={openTransaction}
                  isLast={index === recent.length - 1}
                />
              ))}
            </View>
          )}
        </Card>
      </Section>

      <Section title="Settlements">
        <Card flush>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Settlement history"
            onPress={() => router.push(routes.settlementHistory)}
            style={({ pressed }) => [styles.link, pressed && styles.linkPressed]}
          >
            <Icon.Document size={20} color={theme.textMuted} />
            <Text style={[type('subheading'), styles.linkText]}>Settlement history</Text>
            <Icon.Next size={18} color={theme.textFaint} />
          </Pressable>
        </Card>
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { fontFamily: fontWeights.bold, color: theme.text, marginTop: space.md },

  balanceCard: { marginTop: space.base },
  balanceHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  balanceLabel: { color: theme.textMuted, fontFamily: fontWeights.medium },
  balance: {
    fontFamily: fontWeights.bold,
    color: theme.text,
    fontVariant: ['tabular-nums'],
    marginTop: space.xs,
  },

  pendingRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.sm },
  pendingText: { color: theme.wait, flex: 1 },

  action: { marginTop: space.lg },

  rows: { paddingHorizontal: space.base },

  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.base,
    minHeight: 60,
  },
  linkPressed: { backgroundColor: palette.surfaceSunken },
  linkText: { flex: 1, color: theme.text, fontFamily: fontWeights.semiBold },

  dim: { opacity: 0.6 },
});

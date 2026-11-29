/**
 * Profile — ported from
 * modules/profile/presentation/view/profile_view.dart
 *
 * Dart layout: a pinned SliverAppBar (back + overflow menu), 'Profile Settings'
 * (20sp w600), a 91r avatar, a 'Personal Information' card, an 'Edit profile'
 * row, the bank-account tile, and a 'Logout' button (radius 28, h56).
 *
 * FIXED — the Dart `_ProfileItem` list passed `isLast: true` on 'Role' while
 * 'L.G.A' came after it, so the divider under Role went missing and the order
 * read oddly. Order here is Fullname, Phone number, NIN, State, L.G.A, Role,
 * with the separator logic derived from position.
 */
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppSkeleton } from '../../../components/AppSkeleton';
import { AuthBackButton } from '../../../components/BaseAppBar';
import { ConfirmSheet } from '../../../components/ConfirmSheet';
import { Icon } from '../../../components/Icon';
import { SkeletonCard } from '../../../components/Skeleton';
import { Button } from '../../../components/ui/Button';
import { routes } from '../../../core/navigation/routes';
import { colors } from '../../../core/theme/colors';
import { r, spMin } from '../../../core/theme/responsive';
import { space } from '../../../core/theme/tokens';
import { theme } from '../../../core/theme/tokens';
import { fontWeights, textTheme } from '../../../core/theme/typography';
import { staticType } from '../../../core/theme/useResponsive';
import { titleCase } from '../../../core/utils/format';
import { PersonIcon } from '../../auth/components/FieldIcons';
import { useLogout, useMe } from '../../auth/hooks/useAuth';
import { useUser } from '../../auth/model/authStore';
import { isBankAccountPopulated } from '../api/profileApi';
import { useBankAccount, useDeleteAccount } from '../hooks/useProfile';

export function ProfileScreen() {
  const router = useRouter();
  const user = useUser();
  const { isLoading } = useMe();
  const { data: bankAccount, isLoading: bankLoading } = useBankAccount();
  const { mutate: logout, isPending: loggingOut } = useLogout();
  const { mutate: deleteAccount, isPending: deleting } = useDeleteAccount();

  const [showLogout, setShowLogout] = useState(false);
  const [showDelete, setShowDelete] = useState(false);

  const hasBank = isBankAccountPopulated(bankAccount);
  const last4 = bankAccount?.accountNumber?.slice(-4) ?? '';

  const items: Array<{ label: string; value: string }> = [
    { label: 'Fullname', value: user?.fullName ?? '' },
    { label: 'Phone number', value: user?.phone ?? '' },
    { label: 'NIN', value: user?.nin?.nin ?? '' },
    { label: 'State', value: user?.state ?? '' },
    { label: 'L.G.A', value: user?.lga ?? '' },
    { label: 'Role', value: titleCase(user?.role) },
  ];

  return (
    <AppSkeleton
      firstLoad={isLoading && !user ? <SkeletonCard rows={5} /> : null}
      appBarLeading={<AuthBackButton />}
      /*
        The overflow menu is gone.
        It was a '⋮' character whose ONLY item was "Delete my account" —
        the single most destructive action in the app, behind an unlabelled
        glyph, one tap from the back button. It is now a named row at the
        foot of the screen, under a heading that says what it does.
      */
      appBarActions={null}
      scrollable
    >
      <Text style={styles.sectionHeading}>Your profile</Text>

      <View style={{ height: space.lg }} />

      <View style={styles.avatarWrap}>
        {user?.avatarUrl ? (
          <Image
            source={{ uri: user.avatarUrl }}
            style={styles.avatar}
            contentFit="cover"
            // Cached, so the avatar does not re-download on every visit to
            // the profile tab.
            cachePolicy="memory-disk"
            transition={180}
          />
        ) : (
          <View style={[styles.avatar, styles.avatarPlaceholder]}>
            <PersonIcon size={48} />
          </View>
        )}
      </View>

      {/* The agent's own ID — every record they file carries it, and
          support asks for it before anything else. */}
      {user?.publicId ? (
        <Text style={styles.publicId}>{user.publicId}</Text>
      ) : null}

      <View style={{ height: space.xl }} />

      <Text style={styles.label}>Your details</Text>

      <View style={{ height: space.md }} />

      <View style={styles.card}>
        {items.map((item, index) => (
          <ProfileItem
            key={item.label}
            label={item.label}
            value={item.value}
            isLast={index === items.length - 1}
          />
        ))}
      </View>

      <View style={{ height: space.base }} />

      <Button
        label="Edit profile"
        variant="secondary"
        icon={Icon.Edit}
        onPress={() => router.push(routes.profileEdit)}
      />

      <View style={{ height: space.lg }} />

      {bankLoading ? (
        <View style={styles.bankCardNeutral}>
          <Text style={styles.bankTitle}>Loading your bank account…</Text>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(routes.bankAccount)}
          style={hasBank ? styles.bankCardNeutral : styles.bankCardWarning}
        >
          {hasBank ? (
            <Icon.Bank size={20} color={theme.good} />
          ) : (
            <Icon.Warning size={20} color={theme.wait} />
          )}
          <View style={styles.bankText}>
            <Text style={[styles.bankTitle, !hasBank && styles.bankTitleWarning]}>
              {hasBank ? 'Bank account' : 'Add your bank account'}
            </Text>
            <Text
              style={[styles.bankSubtitle, !hasBank && styles.bankSubtitleWarning]}
            >
              {hasBank
                ? `${bankAccount?.bankName} ending ${last4}`
                : 'Heabron cannot pay you until this is set'}
            </Text>
          </View>
        </Pressable>
      )}

      <View style={{ height: space.xxl }} />

      <Button
        label="Sign out"
        variant="secondary"
        icon={Icon.SignOut}
        loading={loggingOut}
        onPress={() => setShowLogout(true)}
        testID="profile-logout"
      />

      <View style={{ height: space.xxl }} />

      {/*
        Named, and last.
        This used to be the only item in a '⋮' menu at the top of the
        screen. A permanent deletion of every farmer and cooperative the
        agent has recorded should not be reachable by tapping an
        unlabelled glyph; it should be somewhere you have to scroll to and
        read a heading over.
      */}
      <Text style={styles.dangerHeading}>Close this account</Text>
      <Text style={styles.dangerBody}>
        Deletes every cooperative and farmer record you have entered, permanently. Heabron
        cannot undo it.
      </Text>
      <View style={{ height: space.md }} />
      <Button
        label="Delete my account"
        variant="danger"
        icon={Icon.Delete}
        onPress={() => setShowDelete(true)}
        testID="profile-delete-account"
      />

      <View style={{ height: space.xl }} />

      <ConfirmSheet
        visible={showLogout}
        title="Sign out?"
        message={
          'You will need your email and password to sign back in. Anything still waiting to upload stays on this phone.'
        }
        cancelText="Cancel"
        confirmText="Sign out"
        onCancel={() => setShowLogout(false)}
        onConfirm={() => {
          setShowLogout(false);
          logout();
        }}
      />

      <ConfirmSheet
        visible={showDelete}
        destructive
        title="Delete my account"
        message="Every cooperative, farmer and record you have entered is deleted permanently. This cannot be undone."
        /**
         * Typing the agent's own full name is required to confirm — the Dart
         * sheet asked for it ('Enter Agent’s Fullname to continue') but
         * validated nothing and its confirm button only popped, leaving
         * `// TODO(heabron): wire delete account action`.
         */
        confirmationPrompt="Enter Agent’s Fullname to continue"
        confirmationPlaceholder="Enter agent’s full name"
        expectedConfirmation={user?.fullName ?? ''}
        cancelText="Cancel"
        confirmText="Delete permanently"
        loading={deleting}
        onCancel={() => setShowDelete(false)}
        onConfirm={() => {
          setShowDelete(false);
          deleteAccount(undefined);
        }}
      />
    </AppSkeleton>
  );
}

function ProfileItem({
  label,
  value,
  isLast,
}: {
  label: string;
  value: string;
  isLast: boolean;
}) {
  return (
    <View style={[styles.item, !isLast && styles.itemDivider]}>
      <Text style={styles.itemLabel}>{label}</Text>
      <Text style={styles.itemValue} numberOfLines={1}>
        {value || '—'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  publicId: {
    ...staticType('caption'),
    color: theme.textMuted,
    textAlign: 'center',
    marginTop: space.sm,
    fontVariant: ['tabular-nums'],
  },
  dangerHeading: {
    ...staticType('subheading'),
    fontFamily: fontWeights.semiBold,
    color: theme.text,
  },
  dangerBody: {
    ...staticType('caption'),
    color: theme.textMuted,
    marginTop: space.xxs,
  },
  sectionHeading: {
    ...textTheme.titleMedium,
    fontSize: spMin(20),
    fontFamily: fontWeights.semiBold,
    fontWeight: '600',
  },
  avatarWrap: {
    alignSelf: 'center',
  },
  avatar: {
    width: r(91),
    height: r(91),
    borderRadius: r(91),
  },
  avatarPlaceholder: {
    backgroundColor: colors.secondary100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    ...textTheme.bodySmall,
    fontSize: spMin(12),
    color: colors.grey,
  },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: r(8),
    paddingHorizontal: r(12),
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: r(14),
    gap: r(12),
  },
  itemDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  itemLabel: {
    ...textTheme.bodySmall,
    fontSize: spMin(13),
    color: colors.grey,
  },
  itemValue: {
    ...textTheme.bodyMedium,
    fontSize: spMin(13),
    fontFamily: fontWeights.medium,
    fontWeight: '500',
    flexShrink: 1,
    textAlign: 'right',
  },
  editGlyph: {
    fontSize: spMin(14),
  },
  bankCardNeutral: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: r(12),
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: r(8),
    padding: r(14),
  },
  /** Dart: bg #FFF7ED, border #FED7AA, icon #EA580C, subtitle #C2410C. */
  bankCardWarning: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: r(12),
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FED7AA',
    borderRadius: r(8),
    padding: r(14),
  },
  bankText: {
    flex: 1,
  },
  bankTitle: {
    ...textTheme.bodyMedium,
    fontSize: spMin(14),
    fontFamily: fontWeights.semiBold,
    fontWeight: '600',
  },
  bankTitleWarning: {
    color: '#C2410C',
  },
  bankSubtitle: {
    ...textTheme.bodySmall,
    fontSize: spMin(12),
    color: colors.grey,
  },
  bankSubtitleWarning: {
    color: '#C2410C',
  },
});

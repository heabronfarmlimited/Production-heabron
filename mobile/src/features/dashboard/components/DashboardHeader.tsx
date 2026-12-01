/**
 * The band at the top of the home screen.
 *
 * WHAT CHANGED
 *
 * The bell was 🔔 and the profile button was 👤 — two emoji, in two OEM
 * styles, carrying an unread badge. Connectivity was a 6pt coloured dot
 * beside the words "Online" / "Offline", which is the hardest thing on the
 * screen to see and the most important: an agent about to spend ten minutes
 * on a farmer needs to know, before they start, whether the record will
 * reach the server or sit on the phone.
 *
 * So the status is now a labelled badge carrying its own icon and the
 * pending count, and it is the second thing on the screen after the name.
 * `SyncBadge` draws it, which means the home screen and the sync queue say
 * the same thing in the same words.
 *
 * FIXED, and kept from the previous version:
 *  1. `user.fullName.split(" ")[0]` on a possibly-null user threw on an
 *     empty name.
 *  2. The unread `Badge` rendered with no label, so the count never showed.
 */
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../../components/Icon';
import { SyncBadge } from '../../../components/ui/Status';
import { routes } from '../../../core/navigation/routes';
import { HIT, palette, radius, space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';
import { useUser } from '../../auth/model/authStore';
import {
  useNetworkStatus,
  useOfflineFarmerQueue,
} from '../../farmers/hooks/useOfflineFarmerQueue';
import { useUnreadCount } from '../../notifications/hooks/useUnreadCount';

export function DashboardHeader() {
  const router = useRouter();
  const user = useUser();
  const { type } = useResponsive();
  const { count: unread } = useUnreadCount();
  const { isConnected } = useNetworkStatus();
  const { waiting, failed } = useOfflineFarmerQueue();

  // Guarded: an empty or missing name must not throw.
  const firstName = (user?.fullName ?? '').trim().split(/\s+/)[0] ?? '';

  const syncState = failed.length > 0 ? 'failed' : !isConnected ? 'offline' : 'online';
  const pending = failed.length > 0 ? failed.length : waiting.length;

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <View style={styles.text}>
          <Text style={[type('title'), styles.greeting]} numberOfLines={1}>
            {firstName ? `Hello, ${firstName}` : 'Hello'}
          </Text>
          {/* The agent's own ID, because every record they file carries it
              and support will ask for it before anything else. */}
          {user?.publicId ? (
            <Text style={[type('caption'), styles.publicId]} numberOfLines={1}>
              {user.publicId}
            </Text>
          ) : null}
        </View>

        <View style={styles.actions}>
          {/* Messages a partner asked this agent to carry to a farmer.
              Beside the bell rather than buried in a menu: a supplier
              waiting on an answer has no other way through. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Messages to carry to farmers"
            onPress={() => router.push(routes.messages)}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <Icon.Email size={22} color={theme.text} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
            onPress={() => router.push(routes.notifications)}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <Icon.Bell size={22} color={theme.text} />
            {unread > 0 ? (
              <View style={styles.badge}>
                <Text allowFontScaling={false} style={styles.badgeText}>
                  {unread > 99 ? '99+' : String(unread)}
                </Text>
              </View>
            ) : null}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Your profile"
            onPress={() => router.push(routes.profile)}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <Icon.Agent size={22} color={theme.text} />
          </Pressable>
        </View>
      </View>

      <SyncBadge
        state={syncState}
        pending={pending}
        onPress={() => router.push(routes.syncQueue)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.md, paddingTop: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  text: { flex: 1, minWidth: 0 },
  greeting: { fontFamily: fontWeights.bold, color: theme.text },
  publicId: {
    color: theme.textMuted,
    marginTop: space.xxs,
    fontVariant: ['tabular-nums'],
  },

  actions: { flexDirection: 'row', alignItems: 'center' },
  iconButton: {
    width: HIT,
    height: HIT,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { backgroundColor: palette.surfaceSunken },

  badge: {
    position: 'absolute',
    top: 6,
    right: 6,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: radius.full,
    backgroundColor: theme.bad,
    alignItems: 'center',
    justifyContent: 'center',
    // A ring in the surface colour, so the badge reads as sitting on top of
    // the bell rather than merging with it against a busy background.
    borderWidth: 2,
    borderColor: theme.canvas,
  },
  badgeText: {
    color: palette.white,
    fontSize: 10,
    lineHeight: 13,
    fontFamily: fontWeights.bold,
  },
});

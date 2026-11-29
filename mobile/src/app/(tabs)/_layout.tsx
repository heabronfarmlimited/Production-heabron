/**
 * Tab shell — replaces modules/home/views/home_view.dart and its
 * `CustomBottomBar`.
 *
 * Dart: `IndexedStack` over five screens (so all tabs stayed mounted) with a
 * hand-rolled bar — height 80, white, 1px `#DEE2E6` top border, padding
 * left 12 / right 16, 24 icon size, 10sp labels, `primary` when selected and
 * `grey` otherwise. `PopScope(canPop: false)` disabled the system back button.
 *
 * Tab order matches Dart exactly: Home, Cooperatives, Farmers, Activities,
 * Wallet. Several screens navigate by index, so the order is load-bearing.
 */
import { Tabs } from 'expo-router';
import { StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TabBarIcon } from '../../components/TabBarIcon';
import { space, theme } from '../../core/theme/tokens';
import { fontWeights } from '../../core/theme/typography';

/** The bar's own content: a 48pt target plus an 11pt label under it. */
const BAR_CONTENT_HEIGHT = 64;

export default function TabsLayout() {
  /*
   * The home-indicator inset, added to the bar ourselves.
   *
   * THE BUG THIS FIXES
   *
   * The comment that used to sit on `styles.bar` said the navigator adds
   * the safe-area inset itself. That is true only while the bar has no
   * explicit height. Setting `height: 64` tells React Navigation the bar is
   * 64pt TOTAL, inset included — so on any iPhone with a home indicator the
   * last 34pt of the bar sat underneath it, and the labels were clipped by
   * the gesture area. Android phones with gesture navigation have the same
   * inset and the same problem; three-button Android has an inset of 0,
   * which is why it looked fine there.
   *
   * So the height is the content height PLUS whatever the device reserves,
   * and the padding keeps the icons and labels above it.
   */
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: [
          styles.bar,
          {
            height: BAR_CONTENT_HEIGHT + insets.bottom,
            paddingBottom: insets.bottom + space.sm,
          },
        ],
        tabBarItemStyle: styles.item,
        tabBarLabelStyle: styles.label,
        tabBarActiveTintColor: theme.actionPrimary,
        tabBarInactiveTintColor: theme.textMuted,
        // Dart `InkSparkle` with a yellow splash; RN has no splash colour here.
        tabBarHideOnKeyboard: true,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ focused }) => <TabBarIcon name="home" focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="cooperatives"
        options={{
          // 'Cooperatives' does not fit a fifth of a 360pt screen at 11pt:
          // it rendered as "Cooperativ…". The screen keeps its full name.
          title: 'Co-ops',
          tabBarIcon: ({ focused }) => (
            <TabBarIcon name="cooperatives" focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="farmers"
        options={{
          title: 'Farmers',
          tabBarIcon: ({ focused }) => (
            <TabBarIcon name="farmers" focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="activities"
        options={{
          title: 'Activity',
          tabBarIcon: ({ focused }) => (
            <TabBarIcon name="activities" focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="wallet"
        options={{
          title: 'Wallet',
          tabBarIcon: ({ focused }) => <TabBarIcon name="wallet" focused={focused} />,
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  /*
   * The bar.
   *
   * Height is NOT scaled by a screen ratio. The old `h(80)` made the bar
   * 68pt on a short Android and 92pt on a tall one, which is the wrong axis
   * entirely: the bar's job is to hold a 48pt touch target and a label, and
   * that is the same job on every phone.
   *
   * What DOES vary is the home-indicator inset underneath it, and that is
   * added in the component above — `height` and `paddingBottom` are set
   * there, not here.
   */
  bar: {
    paddingTop: space.sm,
    paddingHorizontal: space.sm,
    backgroundColor: theme.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.border,
    elevation: 0,
    shadowOpacity: 0,
  },
  item: { paddingVertical: space.xs },
  label: {
    fontSize: 11,
    lineHeight: 14,
    fontFamily: fontWeights.medium,
    marginTop: space.xs,
    // The label is a fixed one-line anchor under a fixed-height bar; an OS
    // font multiplier on top of it wraps it to two lines and clips both.
    // The setting is honoured everywhere it can be.
    includeFontPadding: false,
  },
});

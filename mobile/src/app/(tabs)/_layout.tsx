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

import { TabBarIcon } from '../../components/TabBarIcon';
import { space, theme } from '../../core/theme/tokens';
import { fontWeights } from '../../core/theme/typography';



export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: styles.bar,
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
   * Height is NOT scaled by a screen ratio any more. The old `h(80)` made
   * the bar 68pt on a short Android and 92pt on a tall one, which is the
   * wrong axis entirely: the bar's job is to hold a 48pt touch target and a
   * label, and that is the same job on every phone. The safe-area inset
   * underneath it is what varies, and the navigator adds that itself.
   */
  bar: {
    height: 64,
    paddingTop: space.sm,
    paddingBottom: space.sm,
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

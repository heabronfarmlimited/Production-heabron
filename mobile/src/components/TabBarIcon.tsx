/**
 * Bottom-tab icons.
 *
 * WHAT CHANGED
 *
 * These were five hand-drawn SVGs in `assets/icons/nav/`, filled rather than
 * stroked, from the Flutter build. They were not emoji — so they were not
 * wrong in the way the rest of the app's icons were — but they were a sixth
 * icon style in a product that now has one, and the tab bar is the part of
 * the interface that is on screen all the time. A stroked Lucide icon beside
 * a filled custom one reads as two apps.
 *
 * The selected tab is drawn at a heavier stroke rather than switching to a
 * filled variant. The weight difference is visible at a glance, it survives
 * being looked at in sunlight, and it does not depend on the colour change
 * alone — which matters on a bar where the only other signal is a 10pt
 * label.
 */
import type { ComponentType } from 'react';

import { theme } from '../core/theme/tokens';

import { Icon, type IconProps } from './Icon';

export type TabIconName = 'home' | 'cooperatives' | 'farmers' | 'activities' | 'wallet';

const ICONS: Record<TabIconName, ComponentType<IconProps>> = {
  home: Icon.Dashboard,
  cooperatives: Icon.Cooperative,
  farmers: Icon.Farmer,
  activities: Icon.Activity,
  wallet: Icon.Wallet,
};

export interface TabBarIconProps {
  name: TabIconName;
  focused: boolean;
  size?: number;
}

export function TabBarIcon({ name, focused, size = 24 }: TabBarIconProps) {
  const Glyph = ICONS[name];

  return (
    <Glyph
      size={size}
      color={focused ? theme.actionPrimary : theme.textMuted}
      strokeWidth={focused ? 2.25 : 1.75}
    />
  );
}

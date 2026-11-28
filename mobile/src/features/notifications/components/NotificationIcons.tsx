/**
 * Notification icons.
 *
 * These were emoji rendered as text — 🔔 and ✕ — each drawn by whatever
 * emoji font the handset shipped, ignoring the `color` prop they were
 * passed, and announced by a screen reader as their Unicode name rather
 * than their meaning.
 *
 * They are now the app's real icons. The file is kept so the ~4 call
 * sites that import from it keep working, and each export forwards to the
 * named icon in `components/Icon`.
 *
 * NEW CODE SHOULD IMPORT `Icon` DIRECTLY. These aliases exist to retire the
 * glyphs without touching every screen in one commit, not as a second icon
 * API.
 */
import { Icon } from '../../../components/Icon';

export interface NotificationIconProps {
  color?: string;
  size?: number;
}

export const BellIcon = Icon.Bell;
export const CloseIcon = Icon.Close;

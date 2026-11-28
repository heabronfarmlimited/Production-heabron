/**
 * Activity-feed icons.
 *
 * These were emoji rendered as text — 👛, ⬆, ✓, ⊘, ⚠, 🚚, 📋, 🔎 — each drawn by whatever
 * emoji font the handset shipped, ignoring the `color` prop they were
 * passed, and announced by a screen reader as their Unicode name rather
 * than their meaning.
 *
 * They are now the app's real icons. The file is kept so the ~6 call
 * sites that import from it keep working, and each export forwards to the
 * named icon in `components/Icon`.
 *
 * NEW CODE SHOULD IMPORT `Icon` DIRECTLY. These aliases exist to retire the
 * glyphs without touching every screen in one commit, not as a second icon
 * API.
 */
import { Icon } from '../../../components/Icon';

export interface ActivityIconProps {
  color?: string;
  size?: number;
}

export const WalletIcon = Icon.Wallet;
export const UploadIcon = Icon.Upload;
export const CheckCircleIcon = Icon.Ok;
export const ErrorIcon = Icon.Warning;
export const WarningIcon = Icon.Warning;
export const TruckIcon = Icon.Delivery;
export const AssignmentIcon = Icon.Activity;
export const SearchOffIcon = Icon.Search;
export const BackChevronIcon = Icon.Prev;

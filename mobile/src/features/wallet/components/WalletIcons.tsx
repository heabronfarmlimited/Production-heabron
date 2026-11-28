/**
 * Wallet icons.
 *
 * These were emoji rendered as text — 👛 for the wallet, 🕘 for history, ⏳
 * for a pending settlement, 🧾 for a receipt, 👁 / 🙈 for the balance
 * toggle. A monkey covering its face, on the control that hides an agent's
 * earnings, in an app whose records go to banks.
 *
 * They are now the app's real icons. The file is kept so the wallet screens
 * keep importing from one place, and each export forwards to the named icon
 * in `components/Icon`.
 *
 * NEW CODE SHOULD IMPORT `Icon` DIRECTLY. These aliases exist to retire the
 * glyphs without rewriting every wallet screen at once.
 */
import { Icon } from '../../../components/Icon';

export interface WalletIconProps {
  color?: string;
  size?: number;
}

/** Money into the agent's wallet. */
export const ArrowDownIcon = Icon.MoneyIn;
/** Money out — a settlement, a purchase. */
export const ArrowUpIcon = Icon.MoneyOut;

export const EyeIcon = Icon.Reveal;
export const EyeOffIcon = Icon.Hide;
export const WalletIcon = Icon.Wallet;
export const HistoryIcon = Icon.Activity;
export const WarningIcon = Icon.Warning;
export const CheckCircleIcon = Icon.Ok;
export const CancelIcon = Icon.Close;
/** A settlement Heabron has not answered yet. */
export const HourglassIcon = Icon.Pending;
export const ReceiptIcon = Icon.Document;
export const CloseIcon = Icon.Close;
/** A photograph that would not load. */
export const BrokenImageIcon = Icon.Photo;

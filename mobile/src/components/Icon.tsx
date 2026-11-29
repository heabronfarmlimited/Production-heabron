/**
 * The app's icons.
 *
 * WHAT THIS REPLACES
 *
 * Forty-three files drew their icons as text. `WalletIcons.tsx` rendered the
 * wallet as 👛, history as 🕘, a pending settlement as ⏳ and a receipt as
 * 🧾; `FieldIcons.tsx` rendered a person as 👤 and a bank as 🏦;
 * `ActivityIcons.tsx` used 🌾 and 🚚. Its own header explained the reasoning
 * — "drawn with text so no icon font or SVG asset is needed" — which was a
 * sound shortcut during a port and a bad place to stop.
 *
 * Emoji are the wrong material for an interface, and especially this one:
 *
 *   They are not one set. 👛 is drawn by Apple, by Google, by Samsung and by
 *   each OEM that ships its own font, in different styles, weights and
 *   palettes. A screen of them has no visual consistency on ANY device, and
 *   looks like a different app on each.
 *
 *   They ignore the colour you pass. `<Glyph color={colors.grey}>` had no
 *   effect on a colour emoji — the font supplies its own. So a "disabled"
 *   icon was full-colour, and an icon on the green header was full-colour
 *   against green.
 *
 *   They are read aloud. A screen reader announces 👛 as "purse" and 🕘 as
 *   "nine o'clock", not as "wallet" and "history".
 *
 *   They carry a tone. This app collects the records that decide whether a
 *   smallholder is lent ₦400,000, and the institutions reading those records
 *   are banks. 🧾 on a settlement screen is the wrong register, and the
 *   client said so.
 *
 * WHAT THIS IS
 *
 * Lucide, drawn as SVG on a 24pt grid with a consistent 1.75pt stroke, which
 * is also the icon set the admin and partner web portals use — so the three
 * faces of the product share one icon language rather than three.
 *
 * Every icon is re-exported through this file under a NAME FROM THIS DOMAIN,
 * not from Lucide's catalogue. A screen asks for `<Icon.Farmer/>`, not
 * `<Sprout/>`: if the drawing for "farmer" is ever reconsidered, it changes
 * here once instead of in ninety files, and a reader of a screen does not
 * have to know that cooperatives are drawn with the "users" glyph.
 */
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Banknote,
  Bell,
  Building2,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  ClipboardList,
  CloudOff,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  FileText,
  Filter,
  Fingerprint,
  Image as ImageGlyph,
  Info,
  Landmark,
  LayoutGrid,
  LineChart,
  ListChecks,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Menu,
  Mic,
  Pencil,
  PenLine,
  Phone,
  Play,
  Plus,
  RefreshCw,
  Ruler,
  Search,
  Settings,
  Share2,
  Sprout,
  Square,
  Trash2,
  Truck,
  Upload,
  User,
  UserPlus,
  Users,
  Wallet,
  Wheat,
  X,
} from 'lucide-react-native';
import type { ComponentType } from 'react';

import { palette } from '../core/theme/tokens';

export interface IconProps {
  /** Point size of the 24pt box. Defaults to 20, the in-line size. */
  size?: number;
  /** Stroke colour. Unlike the emoji this replaces, this is honoured. */
  color?: string;
  /** Stroke width, in the icon's own 24pt units. */
  strokeWidth?: number;
}

type LucideLike = ComponentType<{
  size?: number;
  color?: string;
  strokeWidth?: number;
  absoluteStrokeWidth?: boolean;
}>;

/**
 * Wraps one Lucide icon with this app's defaults.
 *
 * `absoluteStrokeWidth` keeps the stroke 1.75pt whatever the icon's size, so
 * a 32pt icon in an empty state does not render with a 2.3pt stroke beside a
 * 16pt icon's 1.2pt one. Without it, a screen with icons at three sizes has
 * three different line weights on it.
 */
function make(Glyph: LucideLike) {
  return function AppIcon({ size = 20, color = palette.ink500, strokeWidth = 1.75 }: IconProps) {
    return <Glyph size={size} color={color} strokeWidth={strokeWidth} absoluteStrokeWidth />;
  };
}

/**
 * Named for what they mean here.
 *
 * Where two domain things share a drawing it is deliberate and noted, so the
 * next person does not "fix" it into two.
 */
export const Icon = {
  /* people and organisations */
  Farmer: make(Sprout),
  Farmers: make(Sprout),
  Cooperative: make(Users),
  Cooperatives: make(Users),
  Agent: make(User),
  AddFarmer: make(UserPlus),
  Partner: make(Building2),
  Bank: make(Landmark),

  /* the work */
  Dashboard: make(LayoutGrid),
  Activity: make(ClipboardList),
  Production: make(Wheat),
  Delivery: make(Truck),
  Land: make(Ruler),
  Location: make(MapPin),
  Financing: make(Banknote),
  Score: make(LineChart),
  Tasks: make(ListChecks),
  Document: make(FileText),
  /* "Use my current location" on the farm form. A crosshair, not the
     U+25CE BULLSEYE character the button used to render as text. */
  Locate: make(Crosshair),

  /* money */
  Wallet: make(Wallet),
  MoneyIn: make(ArrowDownLeft),
  MoneyOut: make(ArrowUpRight),

  /* state — each of these pairs with a colour, and carries the meaning on
     its own for anyone who cannot tell the colours apart */
  Ok: make(CheckCircle2),
  Warning: make(AlertTriangle),
  Pending: make(CircleDashed),
  Offline: make(CloudOff),
  Sync: make(RefreshCw),
  Info: make(Info),

  /* controls */
  Back: make(ArrowLeft),
  Close: make(X),
  Check: make(Check),
  Next: make(ChevronRight),
  Prev: make(ChevronLeft),
  Expand: make(ChevronDown),
  Menu: make(Menu),
  Search: make(Search),
  Filter: make(Filter),
  Add: make(Plus),
  Edit: make(Pencil),
  Delete: make(Trash2),
  Share: make(Share2),
  Settings: make(Settings),
  SignOut: make(LogOut),
  Bell: make(Bell),

  /* capture */
  Camera: make(Camera),
  Photo: make(ImageGlyph),
  Upload: make(Upload),
  Download: make(Download),
  /* The consent flow records a spoken statement and takes a signature.
     `Record` is the microphone rather than a red dot: a filled circle on its
     own reads as a bullet until it is already recording. */
  Record: make(Mic),
  Play: make(Play),
  StopRecording: make(Square),
  Signature: make(PenLine),

  /* form fields — these appear inside inputs, so they are drawn at 18 */
  Email: make(Mail),
  Phone: make(Phone),
  Password: make(Lock),
  Reveal: make(Eye),
  Hide: make(EyeOff),
  Date: make(Calendar),
  Identity: make(Fingerprint),
} as const;

export type IconName = keyof typeof Icon;

/** Looks an icon up by name, for data-driven lists. Falls back to Info. */
export function iconByName(name: string): ComponentType<IconProps> {
  return (Icon as Record<string, ComponentType<IconProps>>)[name] ?? Icon.Info;
}

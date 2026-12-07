import { useState } from 'react';
import { NavLink, useNavigate, Outlet } from 'react-router-dom';
// Imported by name rather than as a namespace. `import * as Icons` so that
// `Icons[item.icon]` could resolve at runtime defeated tree-shaking entirely
// and pulled ~770 KB of unused icons into the bundle.
import {
  Menu,
  X,
  LogOut,
  ChevronDown,
  Settings,
  Circle,
  LayoutDashboard,
  UserCheck,
  FileCheck,
  Users,
  Users2,
  Sprout,
  Leaf,
  Gauge,
  Banknote,
  Building2,
  BarChart3,
  Wallet,
  History,
  Search,
  PieChart,
  AlertTriangle,
  Receipt,
  GitPullRequest,
  FileSignature,
  Truck,
  KeyRound,
  Copy,
  ShieldCheck,
  FileWarning,
  Package,
  ClipboardList,
  Boxes,
  FileText,
  Microscope,
  Database,
  FileSearch,
  FolderOpen,
  BookOpen,
  SlidersHorizontal,
} from 'lucide-react';

import { useAuth } from '@/lib/auth';
import { BRAND, PARTNER_TYPE_LABELS } from '@/lib/brand';
import { cn, initials } from '@/lib/utils';
import { NotificationBell } from '@/components/shared/NotificationBell';

/**
 * Every icon the sidebar can name.
 *
 * A nav entry whose `icon` is missing here falls back to a plain circle, so
 * a new nav item has to be added in BOTH places. scripts/verify-ui-rules.mjs
 * fails the build when one is not, because a silent fallback to a circle is
 * exactly the kind of thing nobody notices in review and everybody notices
 * in the sidebar.
 */
const NAV_ICONS = {
  LayoutDashboard, UserCheck, FileCheck, Users, Users2, Sprout, Leaf, Gauge,
  Banknote, Building2, BarChart3, Wallet, History, Settings, Search, PieChart,
  AlertTriangle, Receipt, GitPullRequest, FileSignature, Truck, KeyRound, Copy,
  ShieldCheck, FileWarning, Package, ClipboardList, Boxes, SlidersHorizontal,
  FileText, Microscope, Database, FileSearch, FolderOpen, BookOpen,
};

/**
 * Accepts either shape of nav: a flat array of links, or sections with an
 * optional group heading. Both are normalised to sections so the renderer
 * has one case to handle.
 */
function toSections(nav) {
  if (!Array.isArray(nav)) return [];
  if (nav.length === 0) return [];
  return nav[0]?.items ? nav : [{ items: nav }];
}

/** A logo that falls back to initials when the file will not load. */
function BrandMark({ src, name }) {
  const [failed, setFailed] = useState(!src);

  if (failed) {
    return (
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-forest-600 text-meta font-semibold text-white">
        {initials(name || 'H')}
      </span>
    );
  }

  /*
   * Sized by HEIGHT, not forced into a square.
   *
   * `size-9` fitted a wordmark to a 36pt square, so a logo wider than it
   * is tall came out a fraction of that and unreadable. Partner logos are
   * arbitrary shapes — some square, some wide lockups — so the height is
   * fixed and the width follows the artwork, capped so a very wide one
   * cannot push the organisation's name out of the sidebar.
   *
   * The initials fallback above stays square: that one IS a tile.
   */
  return (
    <img
      src={src}
      alt=""
      className="h-9 w-auto max-w-[120px] shrink-0 rounded-md object-contain object-left"
      onError={() => setFailed(true)}
    />
  );
}

export function AppShell({ nav, audience }) {
  const navigate = useNavigate();
  const { user, partner, logout, isAdmin, isPartner } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  // The shell used to render whatever nav array it was handed, so a partner
  // who somehow reached the admin shell — stale route, direct URL, role
  // changed server-side mid-session — would see the full admin sidebar. The
  // nav is gated on the live role as well as the route guard, so the links
  // can never be wider than the role allows.
  const roleAllows = audience === 'admin' ? isAdmin : isPartner;
  const sections = roleAllows ? toSections(nav) : [];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const orgLabel =
    audience === 'partner'
      ? PARTNER_TYPE_LABELS[partner?.orgType] || 'Partner'
      : 'Heabron';

  return (
    <div className="flex min-h-screen bg-paper">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-30 flex h-screen w-64 transform flex-col border-r border-slate-200 bg-surface',
          'transition-transform duration-200 md:sticky md:top-0 md:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        {/*
         * Brand.
         *
         * Heabron's mark now ships with the app; a partner's lives in
         * Supabase storage and is still a remote file that can fail. It did
         * once: with the old image host unreachable, the corner of every
         * screen showed a browser's broken-image glyph. `onError` swaps in
         * the organisation's initials, which is a worse logo and a better
         * interface.
         */}
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-4">
          <BrandMark
            src={audience === 'partner' ? partner?.logoUrl || BRAND.logoUrl : BRAND.logoUrl}
            name={
              audience === 'partner' && partner?.organizationName
                ? partner.organizationName
                : BRAND.shortName
            }
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-semibold leading-tight text-ink">
              {audience === 'partner' && partner?.organizationName
                ? partner.organizationName
                : BRAND.shortName}
            </p>
            {/*
             * Sentence case, not tracked capitals. "ADMIN PORTAL" in letter-
             * spaced small caps was one of the tells that made these screens
             * read as generated, and the reader already knows which portal
             * they signed in to.
             */}
            <p className="truncate text-micro text-slate-500">{orgLabel}</p>
          </div>
          <button
            type="button"
            className="-mr-1 p-1 text-slate-500 md:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          >
            <X className="size-5" />
          </button>
        </div>

        {/* Nav */}
        <nav
          aria-label={audience === 'admin' ? 'Admin navigation' : 'Partner navigation'}
          className="flex-1 overflow-y-auto px-2.5 pb-4"
        >
          {sections.map((section, i) => (
            <div key={section.group || `s${i}`}>
              {section.group && <p className="nav-group">{section.group}</p>}
              <div className={cn('space-y-0.5', !section.group && 'pt-3')}>
                {(section.items || []).map((item) => {
                  const Icon = NAV_ICONS[item.icon] || Circle;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      onClick={() => setMobileOpen(false)}
                      className={({ isActive }) => (isActive ? 'nav-link-active' : 'nav-link')}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-200 px-4 py-3 text-micro text-slate-400 no-print">
          © {new Date().getFullYear()} Heabron Farm · v1.0
        </div>
      </aside>

      {mobileOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          className="fixed inset-0 z-20 bg-ink/30 md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 border-b border-slate-200 bg-paper/90 backdrop-blur">
          <div className="flex h-14 items-center gap-3 px-4 md:px-7">
            <button
              type="button"
              className="p-1 text-slate-600 md:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              aria-expanded={mobileOpen}
            >
              <Menu className="size-5" />
            </button>
            <div className="flex-1" />
            <NotificationBell audience={audience} />

            <div className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                aria-label="Account menu"
                aria-expanded={userMenuOpen}
                aria-haspopup="menu"
                className="flex items-center gap-2.5 rounded-md py-1 pl-1 pr-2 transition-colors hover:bg-slate-100"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-forest-500 text-micro font-semibold text-white">
                  {initials(user?.fullName || user?.email)}
                </span>
                <span className="hidden text-left sm:block">
                  <span className="block max-w-[11rem] truncate text-meta font-semibold leading-tight text-ink">
                    {user?.fullName || user?.email}
                  </span>
                  {/*
                   * The public ID, under the name. It is how this person is
                   * identified in the audit log and how support refers to
                   * them on the phone, so it belongs where they can read it
                   * out rather than buried in a settings page.
                   */}
                  <span className="block truncate font-mono text-micro leading-tight text-slate-500">
                    {user?.publicId || user?.role?.replace(/_/g, ' ')}
                  </span>
                </span>
                <ChevronDown className="size-4 shrink-0 text-slate-400" />
              </button>

              {userMenuOpen && (
                <>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-hidden="true"
                    className="fixed inset-0 z-10 cursor-default"
                    onClick={() => setUserMenuOpen(false)}
                  />
                  <div className="absolute right-0 top-full z-20 mt-1.5 w-60 animate-pop-in overflow-hidden rounded-md border border-slate-200 bg-surface shadow-pop">
                    <div className="border-b border-slate-200 px-3.5 py-3">
                      <p className="truncate text-base font-semibold text-ink">{user?.fullName}</p>
                      <p className="truncate text-meta text-slate-600">{user?.email}</p>
                      {user?.publicId && (
                        <p className="mt-1 font-mono text-micro text-slate-500">{user.publicId}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        navigate(audience === 'admin' ? '/admin/settings' : '/partner/settings');
                      }}
                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-base text-ink transition-colors hover:bg-slate-50"
                    >
                      <Settings className="size-4 text-slate-500" /> Settings
                    </button>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="flex w-full items-center gap-2 border-t border-slate-200 px-3.5 py-2 text-left text-base text-rust-500 transition-colors hover:bg-rust-50"
                    >
                      <LogOut className="size-4" /> Sign out
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-6 md:px-7 md:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

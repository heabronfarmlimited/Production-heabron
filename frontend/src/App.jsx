import { Component, useEffect } from 'react';
import { Routes, Route, Navigate, useLocation, Link } from 'react-router-dom';
// Role flags come from the store (which derives them from the live /auth/me
// role), so the raw role lists are not needed here.
import { useAuth } from '@/lib/auth';
import { AppShell } from '@/components/layout/AppShell';
import { NAV_ADMIN, partnerNav, orgRoleAllows, ORG_ROLE_LABELS } from '@/lib/brand';

import LoginPage from '@/pages/auth/LoginPage';
import ForgotPasswordPage from '@/pages/auth/ForgotPasswordPage';
import ChangePasswordPage from '@/pages/auth/ChangePasswordPage';
import WelcomePage from '@/pages/auth/WelcomePage';
import VerifyEmailPage from '@/pages/auth/VerifyEmailPage';
import ResearcherRegisterPage from '@/pages/researcher/ResearcherRegisterPage';
import ResearcherApplicationPage from '@/pages/researcher/ResearcherApplicationPage';
import ResearcherDashboardPage from '@/pages/researcher/ResearcherDashboardPage';
import ResearcherTermsPage from '@/pages/researcher/ResearcherTermsPage';
import ResearcherCataloguePage from '@/pages/researcher/ResearcherCataloguePage';
import ResearcherProjectsPage from '@/pages/researcher/ResearcherProjectsPage';
import ResearcherRequestsPage from '@/pages/researcher/ResearcherRequestsPage';
import ResearcherQueryPage from '@/pages/researcher/ResearcherQueryPage';
import ResearcherBillingPage, { ResearcherPaymentReturnPage } from '@/pages/researcher/ResearcherBillingPage';
import AdminResearchPage from '@/pages/admin/AdminResearchPage';
import ResearcherExportsPage from '@/pages/researcher/ResearcherExportsPage';
import ResearcherSummaryPage from '@/pages/researcher/ResearcherSummaryPage';
import ResearcherProfilePage from '@/pages/researcher/ResearcherProfilePage';
import ResearcherShell from '@/pages/researcher/ResearcherShell';

import AdminDashboardPage from '@/pages/admin/AdminDashboardPage';
import AgentsPage from '@/pages/admin/AgentsPage';
import ApplicationsPage from '@/pages/admin/ApplicationsPage';
import CooperativesPage from '@/pages/admin/CooperativesPage';
import FarmersPage from '@/pages/admin/FarmersPage';
import FarmerDetailPage from '@/pages/admin/FarmerDetailPage';
import CooperativeDetailPage from '@/pages/admin/CooperativeDetailPage';
import CreditPage from '@/pages/admin/CreditPage';
import FinancingPage from '@/pages/admin/FinancingPage';
import FinancingDetailPage from '@/pages/admin/FinancingDetailPage';
import PartnersPage from '@/pages/admin/PartnersPage';
import PartnerDetailPage from '@/pages/admin/PartnerDetailPage';
import BenchmarksPage from '@/pages/admin/BenchmarksPage';
import ConsentPage from '@/pages/admin/ConsentPage';
import DeliveriesPage from '@/pages/admin/DeliveriesPage';
import ChangeRequestsPage from '@/pages/admin/ChangeRequestsPage';
import ProductionsPage from '@/pages/admin/ProductionsPage';
import RepaymentsPage from '@/pages/admin/RepaymentsPage';
import WalletsPage from '@/pages/admin/WalletsPage';
import ActivityPage from '@/pages/admin/ActivityPage';
import DuplicatesPage from '@/pages/admin/DuplicatesPage';
import DataRequestsPage from '@/pages/admin/DataRequestsPage';
import LoanSettingsPage from '@/pages/admin/LoanSettingsPage';
import SettingsPage from '@/pages/shared/SettingsPage';
import NotificationsPage from '@/pages/shared/NotificationsPage';

import PartnerDashboardPage from '@/pages/partner/PartnerDashboardPage';
import PartnerCooperativesPage from '@/pages/partner/PartnerCooperativesPage';
import PartnerFarmersPage from '@/pages/partner/PartnerFarmersPage';
import PartnerSearchPage from '@/pages/partner/PartnerSearchPage';
import PartnerFinancingPage from '@/pages/partner/PartnerFinancingPage';
import PartnerFinancingDetailPage from '@/pages/partner/PartnerFinancingDetailPage';
import PartnerPortfolioPage from '@/pages/partner/PartnerPortfolioPage';
import PartnerWatchlistPage from '@/pages/partner/PartnerWatchlistPage';
import PartnerCreditReportPage from '@/pages/partner/PartnerCreditReportPage';
import PartnerProfilePage from '@/pages/partner/PartnerProfilePage';
import PartnerOrganisationPage from '@/pages/partner/PartnerOrganisationPage';
import PartnerDataAccessPage from '@/pages/partner/PartnerDataAccessPage';
import PartnerTeamPage from '@/pages/partner/PartnerTeamPage';
import PartnerPoliciesPage from '@/pages/partner/PartnerPoliciesPage';
import PartnerClaimsPage from '@/pages/partner/PartnerClaimsPage';
import PartnerCataloguePage from '@/pages/partner/PartnerCataloguePage';
import PartnerOrdersPage from '@/pages/partner/PartnerOrdersPage';
import PartnerIntakePage from '@/pages/partner/PartnerIntakePage';
import PartnerBatchesPage from '@/pages/partner/PartnerBatchesPage';
import PartnerLposPage from '@/pages/partner/PartnerLposPage';

/**
 * FIXED — there was no error boundary anywhere in the tree, so any render-time
 * exception (a row shape the page didn't expect, a null deref in a chart) blanked
 * the entire dashboard to a white screen with nothing in the UI to act on.
 */
class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
     
    console.error('Unhandled UI error', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="min-h-screen flex items-center justify-center bg-bone px-6">
        <div className="max-w-md w-full bg-white rounded-2xl p-8 text-center">
          <h1 className="text-section font-semibold text-ink">Something went wrong</h1>
          <p className="text-smoke mt-3 text-sm">
            This screen hit an unexpected error. Reloading usually clears it — if it keeps
            happening, send the details below to support.
          </p>
          <pre className="mt-4 text-left text-meta bg-bone rounded-lg p-3 overflow-x-auto text-smoke">
            {String(this.state.error?.message || this.state.error)}
          </pre>
          <button type="button" onClick={() => window.location.reload()} className="btn-primary mt-6 inline-flex">
            Reload
          </button>
        </div>
      </div>
    );
  }
}

function Spinner() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-bone">
      <div className="size-10 rounded-full border-2 border-forest-200 border-t-forest-500 animate-spin" />
    </div>
  );
}

function NoAccess({ role }) {
  const { logout } = useAuth();
  return (
    <div className="min-h-screen flex items-center justify-center bg-bone px-6">
      <div className="max-w-md w-full bg-white rounded-2xl p-8 text-center">
        <h1 className="text-section font-semibold text-ink">No portal access</h1>
        <p className="text-smoke mt-3 text-sm">
          Your account doesn&apos;t have an admin or partner role
          {role ? <> (current role: <span className="font-mono text-ink">{String(role)}</span>)</> : ' (no role assigned)'}.
          Ask a platform administrator to assign your role, then sign in again.
        </p>
        <button type="button"
          onClick={async () => { await logout(); window.location.href = '/login'; }}
          className="btn-primary mt-6 inline-flex"
        >
          Back to sign in
        </button>
      </div>
    </div>
  );
}

function RequireAdmin({ children }) {
  // The role is re-checked on every render (and re-derived from /auth/me on
  // each refreshMe), so a revoked admin loses the shell immediately — the nav
  // list in AppShell is gated on the same flags as a second line of defence.
  const { user, loading, isAdmin, isPartner, mustChangePassword } = useAuth();
  const location = useLocation();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (mustChangePassword && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  if (!isAdmin) {
    // Only send to the partner portal if they actually ARE a partner.
    // Otherwise (role missing/unknown) show an access screen — never bounce
    // back and forth, which white-screens the app.
    if (isPartner) return <Navigate to="/partner" replace />;
    return <NoAccess role={user.role} />;
  }
  return children;
}

/**
 * The partner shell, with the menu its organisation type calls for.
 *
 * A lender, an insurer, a supplier and a processor used to be handed the
 * same seven links because every partner user held the same role. The type
 * now chooses the menu; an organisation without one falls back to the lender
 * menu, because the organisations that predate partner types have been using
 * exactly that and an empty sidebar would be a worse answer.
 */
function PartnerShell() {
  const { partner } = useAuth();
  return <AppShell nav={partnerNav(partner?.orgType, partner?.orgRole)} audience="partner" />;
}

function RequirePartner({ children }) {
  const { user, loading, isPartner, isAdmin, mustChangePassword } = useAuth();
  const location = useLocation();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (mustChangePassword && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  if (!isPartner) {
    if (isAdmin) return <Navigate to="/admin" replace />;
    return <NoAccess role={user.role} />;
  }
  return children;
}

/**
 * A page this person's job in their organisation does not include.
 *
 * The sidebar already leaves these links out, which covers the honest case.
 * This covers the other one: a bookmark, a pasted link, a colleague's URL in
 * an email. The API refuses the same requests, so this is the explanation
 * rather than the control — and it names the role, because "forbidden" sends
 * someone to Heabron's support address when a word with their own
 * administrator would fix it.
 */
function RequireOrgRole({ path, children }) {
  const { partner } = useAuth();
  if (orgRoleAllows(partner?.orgRole, path)) return children;

  return (
    <div className="mx-auto max-w-[52ch] py-16">
      <h1 className="page-title">Not part of your role</h1>
      <p className="mt-3 text-base text-slate-600">
        You are signed in as {ORG_ROLE_LABELS[partner?.orgRole] || 'a member'} at{' '}
        {partner?.organizationName || 'this organisation'}, and this page belongs to another role.
        Your organisation&rsquo;s administrator can ask Heabron to change it.
      </p>
      <Link to="/partner" className="mt-5 inline-block text-base font-medium text-forest-700 underline">
        Back to the dashboard
      </Link>
    </div>
  );
}

/**
 * A signed-in researcher.
 *
 * Only the role is checked here, not whether their application was
 * approved — a researcher waiting on a decision has to be able to reach
 * the portal to read it. What they may actually *do* is gated by the API
 * on every call, and by the shell below, which shows a pending
 * researcher their application and nothing else.
 */
function RequireResearcher({ children }) {
  const { user, loading, isResearcher, isAdmin, isPartner, mustChangePassword } = useAuth();
  const location = useLocation();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (mustChangePassword && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  if (!isResearcher) {
    if (isAdmin) return <Navigate to="/admin" replace />;
    if (isPartner) return <Navigate to="/partner" replace />;
    return <NoAccess role={user.role} />;
  }
  return children;
}

function RootRedirect() {
  const { user, loading, isAdmin, isPartner, isResearcher, mustChangePassword } = useAuth();
  if (loading) return <Spinner />;
  // Not signed in: the welcome page, which is where the three access
  // paths live. Sending a visitor straight to a login box hides the fact
  // that a researcher can register at all.
  if (!user) return <Navigate to="/welcome" replace />;
  if (mustChangePassword) return <Navigate to="/change-password" replace />;
  if (isAdmin) return <Navigate to="/admin" replace />;
  if (isPartner) return <Navigate to="/partner" replace />;
  if (isResearcher) return <Navigate to="/researcher" replace />;
  return <Navigate to="/login" replace />;
}

export default function App() {
  const { hydrate } = useAuth();

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  return (
    <ErrorBoundary>
    <Routes>
      <Route path="/" element={<RootRedirect />} />

      <Route path="/welcome" element={<WelcomePage />} />
      <Route path="/researcher/register" element={<ResearcherRegisterPage />} />
      <Route path="/login" element={<LoginPage />} />
      {/* Standalone, for anyone the in-page verify step drops: a closed
          tab, an expired code, a mistyped address. Without it the only
          way back is to register again, which fails. */}
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/change-password" element={<ChangePasswordPage />} />

      {/* Researcher shell.
          The nav is built per-researcher rather than being a constant:
          until an application is approved there is exactly one thing to
          do, and showing a catalogue that answers 403 would be a menu of
          dead ends. */}
      <Route
        path="/researcher"
        element={
          <RequireResearcher>
            <ResearcherShell />
          </RequireResearcher>
        }
      >
        <Route index element={<ResearcherDashboardPage />} />
        <Route path="application" element={<ResearcherApplicationPage />} />
        <Route path="terms" element={<ResearcherTermsPage />} />
        <Route path="catalogue" element={<ResearcherCataloguePage />} />
        <Route path="projects" element={<ResearcherProjectsPage />} />
        <Route path="access-requests" element={<ResearcherRequestsPage />} />
        <Route path="query" element={<ResearcherQueryPage />} />
        <Route path="queries" element={<ResearcherBillingPage />} />
        <Route path="billing" element={<ResearcherBillingPage />} />
        <Route path="payments/:invoiceId" element={<ResearcherPaymentReturnPage />} />
        <Route path="exports" element={<ResearcherExportsPage />} />
        <Route path="queries/:queryId/summary" element={<ResearcherSummaryPage />} />
        <Route path="profile" element={<ResearcherProfilePage />} />
        {/* Reachable while the application is still under review: the
            decision itself arrives as a notification. */}
        <Route path="notifications" element={<NotificationsPage audience="researcher" />} />
      </Route>

      {/* Admin shell */}
      <Route
        path="/admin"
        element={
          <RequireAdmin>
            <AppShell nav={NAV_ADMIN} audience="admin" />
          </RequireAdmin>
        }
      >
        <Route index element={<AdminDashboardPage />} />
        <Route path="agents" element={<AgentsPage />} />
        <Route path="applications" element={<ApplicationsPage />} />
        <Route path="cooperatives" element={<CooperativesPage />} />
        <Route path="farmers" element={<FarmersPage />} />
        <Route path="farmers/:farmerId" element={<FarmerDetailPage />} />
        <Route path="credit" element={<CreditPage />} />
        <Route path="credit/farmers/:farmerId" element={<FarmerDetailPage />} />
        <Route path="credit/cooperatives/:cooperativeId" element={<CooperativeDetailPage />} />
        {/* Cooperative pages link here directly; without this alias the row
            click on /admin/cooperatives fell through to the catch-all. */}
        <Route path="cooperatives/:cooperativeId" element={<CooperativeDetailPage />} />
        <Route path="financing" element={<FinancingPage />} />
        <Route path="financing/:requestId" element={<FinancingDetailPage />} />
        <Route path="partners" element={<PartnersPage />} />
        <Route path="partners/:partnerId" element={<PartnerDetailPage />} />
        <Route path="data-requests" element={<DataRequestsPage />} />
        <Route path="benchmarks" element={<BenchmarksPage />} />
        <Route path="loan-limits" element={<LoanSettingsPage />} />
        {/* These four were served by the backend with no screen calling
            them, so yield verification, repayment voiding, agent change
            requests and the consent register were all unreachable. */}
        <Route path="productions" element={<ProductionsPage />} />
        <Route path="repayments" element={<RepaymentsPage />} />
        <Route path="deliveries" element={<DeliveriesPage />} />
        <Route path="change-requests" element={<ChangeRequestsPage />} />
        <Route path="duplicates" element={<DuplicatesPage />} />
        <Route path="consent" element={<ConsentPage />} />
        <Route path="wallets" element={<WalletsPage />} />
        <Route path="activity" element={<ActivityPage />} />
        <Route path="notifications" element={<NotificationsPage audience="admin" />} />
        <Route path="research" element={<AdminResearchPage />} />
        <Route path="settings" element={<SettingsPage />} />
        {/* An unknown /admin/* path used to fall through to the global
            catch-all and bounce out of the portal entirely. */}
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Route>

      {/* Partner shell */}
      <Route
        path="/partner"
        element={
          <RequirePartner>
            <PartnerShell />
          </RequirePartner>
        }
      >
        <Route index element={<PartnerDashboardPage />} />
        <Route path="cooperatives" element={<PartnerCooperativesPage />} />
        <Route path="farmers" element={<PartnerFarmersPage />} />
        <Route path="search" element={<PartnerSearchPage />} />
        <Route path="financing" element={<PartnerFinancingPage />} />
        <Route path="financing/:requestId" element={<PartnerFinancingDetailPage />} />
        <Route
          path="portfolio"
          element={
            <RequireOrgRole path="/partner/portfolio">
              <PartnerPortfolioPage />
            </RequireOrgRole>
          }
        />
        <Route path="watchlist" element={<PartnerWatchlistPage />} />
        <Route path="reports/farmer/:farmerId" element={<PartnerCreditReportPage type="farmer" />} />
        <Route path="reports/cooperative/:cooperativeId" element={<PartnerCreditReportPage type="cooperative" />} />
        {/*
          * Asking Heabron for records, and seeing what has been released.
          * Partners browse nothing by default — this is the only way in.
          */}
        <Route
          path="data-requests"
          element={
            <RequireOrgRole path="/partner/data-requests">
              <PartnerDataAccessPage />
            </RequireOrgRole>
          }
        />

        {/* The organisation itself. */}
        <Route path="team" element={<PartnerTeamPage />} />
        <Route
          path="organisation"
          element={
            <RequireOrgRole path="/partner/organisation">
              <PartnerOrganisationPage />
            </RequireOrgRole>
          }
        />

        {/*
          * Modules each organisation type will get and does not have yet.
          * Registered so the sidebar link lands on an explanation instead of
          * bouncing silently back to the dashboard through the catch-all.
          */}
        {/* The non-lending partner modules. Each is additionally guarded
            server-side by organisation type, so a lender who guesses the
            URL gets a 403 rather than an empty page. */}
        <Route path="policies" element={<PartnerPoliciesPage />} />
        <Route path="claims" element={<PartnerClaimsPage />} />
        <Route path="catalogue" element={<PartnerCataloguePage />} />
        <Route path="orders" element={<PartnerOrdersPage />} />
        <Route path="lpos" element={<PartnerLposPage />} />
        <Route path="intake" element={<PartnerIntakePage />} />
        <Route path="batches" element={<PartnerBatchesPage />} />

        <Route path="notifications" element={<NotificationsPage audience="partner" />} />
        <Route path="settings" element={<PartnerProfilePage />} />
        <Route path="*" element={<Navigate to="/partner" replace />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </ErrorBoundary>
  );
}

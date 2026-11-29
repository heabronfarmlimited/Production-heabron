import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, KeyRound, Pause, Play, Mail, MapPin, Phone } from 'lucide-react';
import api from '@/lib/api';
import { Card, Code, Skeleton, StatusPill, MetricCard } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/PageHeader';
import { asRows, formatDate, formatNaira, formatNumber, formatScore, initials } from '@/lib/utils';
import { PARTNER_TYPE_LABELS, ORG_ROLE_LABELS, DECISION_ROLE_LABELS } from '@/lib/brand';
import toast from 'react-hot-toast';

export default function PartnerDetailPage() {
  const { partnerId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const { data: partner, isLoading, isError, error } = useQuery({
    queryKey: ['admin-partner', partnerId],
    queryFn: () => api.get(`/admin/partners/${partnerId}`),
  });

  const resetPassword = useMutation({
    mutationFn: () => api.post(`/admin/partners/${partnerId}/reset-password`),
    onSuccess: () => toast.success('A new password was generated and emailed'),
  });

  const toggleStatus = useMutation({
    // Only 'suspend' and 'reactivate' exist as sub-routes; anything else 404s.
    mutationFn: (action) => api.post(`/admin/partners/${partnerId}/${action}`),
    onSuccess: () => {
      toast.success('Partner status updated');
      qc.invalidateQueries({ queryKey: ['admin-partner'] });
      // FIXED — the list page kept showing the stale status after a change here.
      qc.invalidateQueries({ queryKey: ['admin-partners'] });
    },
  });

  if (isLoading) return <Skeleton className="h-64" />;
  // FIXED — a load failure was indistinguishable from "partner not found", and
  // neither state offered a way back.
  if (isError || !partner) {
    return (
      <Card padded>
        <p className="py-10 text-center text-smoke">
          {isError
            ? `Could not load this partner${error?.message ? `: ${error.message}` : ''}.`
            : 'This partner organization no longer exists.'}
        </p>
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => navigate('/admin/partners')}>Back to partners</Button>
        </div>
      </Card>
    );
  }

  // Present only for an insurance partner; the server decides, not the page.
  const insurance = partner.stats?.insurance || null;
  const lossRatio = insurance?.book?.lossRatio;
  const hasLossRatio = typeof lossRatio === 'number' && Number.isFinite(lossRatio);
  const lossRatioHigh =
    hasLossRatio && lossRatio > Number(insurance?.book?.lossRatioWarnAbove ?? 70);

  return (
    <>
      <button type="button" onClick={() => navigate(-1)} className="mb-4 inline-flex items-center gap-2 text-sm text-smoke hover:text-ink">
        <ArrowLeft className="size-4" /> Back to partners
      </button>

      <PageHeader
        title={partner.organization_name}
        description={[
          PARTNER_TYPE_LABELS[partner.org_type] || 'Type not set',
          partner.org_public_id || null,
          `Partner since ${formatDate(partner.created_at)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            <StatusPill status={partner.status} />
            <Button variant="secondary" onClick={() => resetPassword.mutate()} loading={resetPassword.isPending}>
              <KeyRound className="size-4" /> Reset password
            </Button>
            {partner.status === 'active' ? (
              <Button variant="danger" onClick={() => toggleStatus.mutate('suspend')} loading={toggleStatus.isPending}>
                <Pause className="size-4" /> Suspend
              </Button>
            ) : (
              <Button onClick={() => toggleStatus.mutate('reactivate')} loading={toggleStatus.isPending}>
                <Play className="size-4" /> Reactivate
              </Button>
            )}
          </>
        }
      />

      {/* Organisation header card */}
      <Card className="mb-5">
        <div className="flex items-start gap-5">
          {partner.logo_url ? (
            <img src={partner.logo_url} alt="" className="size-16 rounded-md border border-slate-200 object-contain p-1" />
          ) : (
            <div className="grid size-16 shrink-0 place-items-center rounded-md bg-forest-50 text-section font-semibold text-forest-700">
              {initials(partner.organization_name)}
            </div>
          )}
          <div className="grid flex-1 gap-4 text-base sm:grid-cols-2 lg:grid-cols-3">
            <KV icon={Mail} label="Email" value={partner.organization_email} />
            <KV icon={Phone} label="Phone" value={partner.contact_phone || '—'} />
            <KV icon={MapPin} label="Address" value={[partner.address, partner.state].filter(Boolean).join(', ') || '—'} />
            <KV label="Registered name" value={partner.legal_name} />
            <KV label="CAC registration" value={partner.cac_number} />
            <KV label="Regulator licence" value={partner.regulator_licence} />
            <KV
              label="Licence expires"
              value={partner.licence_expires_on ? formatDate(partner.licence_expires_on) : null}
            />
            <KV
              label="Agreement"
              value={
                partner.agreement_starts_on
                  ? `${formatDate(partner.agreement_starts_on)} – ${
                      partner.agreement_ends_on ? formatDate(partner.agreement_ends_on) : 'open-ended'
                    }`
                  : null
              }
            />
          </div>
        </div>
      </Card>

      {/*
        * Who is in this organisation, and what each of them may do.
        *
        * Partner organisations have four roles now. A decision maker at a
        * lender approves loans against Heabron's farmers, so which of their
        * people holds that is Heabron's business and not only theirs — and
        * an account that has never signed in is one to ask about.
        */}
      <PartnerTeam partnerId={partner.id} orgType={partner.org_type} />

      {/*
        An insurer is not judged on a lending queue.

        These tiles read "Waiting on them · Approved · Committed" for every
        partner, so opening an insurance company showed three zeroes drawn
        from the financing table and a prompt to open the financing queue —
        the same complaint the insurer made about their own dashboard, on
        our side of the platform. The server sends their underwriting book
        instead, shaped by the same code the portal uses.
      */}
      {insurance ? (
        <>
          <div className="mb-5 grid grid-cols-2 gap-2 lg:grid-cols-4">
            <MetricCard label="People" value={formatNumber(partner.stats?.users || 0)} sub="Accounts on this organisation" />
            <MetricCard
              label="Farmers covered"
              value={formatNumber(insurance.cover?.farmersCovered || 0)}
              sub={`${formatNumber(insurance.cover?.activePolicies || 0)} policies in force`}
            />
            <MetricCard
              label="Premium collected"
              value={formatNaira(insurance.book?.premiumCollected || 0)}
              sub={`${formatNumber(insurance.book?.claimsFiled || 0)} claims filed`}
            />
            <MetricCard
              label="Loss ratio"
              tone={lossRatioHigh ? 'alert' : 'default'}
              value={hasLossRatio ? `${formatScore(insurance.book.lossRatio)}%` : '—'}
              sub={
                hasLossRatio
                  ? `${formatNaira(insurance.book?.claimsPaidAmount || 0)} paid out`
                  : 'No premium collected yet'
              }
            />
          </div>

          <Card padded>
            <h3 className="text-lead font-semibold mb-1">Underwriting</h3>
            <p className="text-sm text-smoke">
              {partner.organization_name} issues policies and settles claims from their own
              portal. Heabron does not route financing to them.
            </p>
          </Card>
        </>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-2 lg:grid-cols-4">
            <MetricCard label="People" value={formatNumber(partner.stats?.users || 0)} sub="Accounts on this organisation" />
            <MetricCard label="Waiting on them" value={formatNumber(partner.stats?.financing?.pending || 0)} sub="Forwarded, undecided" />
            <MetricCard label="Approved" value={formatNumber(partner.stats?.financing?.approved || 0)} sub="Applications they funded" />
            <MetricCard label="Committed" value={formatNaira(partner.stats?.financing?.totalAmount || 0)} sub="Approved principal" />
          </div>

          {/* FIXED — the page offered no way to reach the requests this partner has
              been forwarded; the stat tiles were a dead end. */}
          <Card padded>
            <h3 className="text-lead font-semibold mb-1">Forwarded financing</h3>
            <p className="text-sm text-smoke mb-4">
              Requests routed to {partner.organization_name} are managed from the financing queue.
            </p>
            <Button variant="secondary" onClick={() => navigate('/admin/financing')}>
              Open financing queue
            </Button>
          </Card>
        </>
      )}
    </>
  );
}

function PartnerTeam({ partnerId, orgType }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin-partner-team', partnerId],
    queryFn: () => api.get(`/admin/partners/${partnerId}/team`),
  });

  const members = asRows(data?.members);

  return (
    <Card className="mb-5">
      <h3 className="text-lead font-semibold text-ink">People</h3>
      <p className="mt-0.5 text-base text-slate-600">
        Everyone who can sign in as this organisation, and what their role lets them do.
      </p>

      {isError && (
        <p className="mt-4 text-base text-rust-700">Could not load the people on this account.</p>
      )}

      {isLoading ? (
        <div className="mt-4 space-y-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : members.length === 0 ? (
        <p className="mt-4 text-base text-slate-500">No accounts on this organisation yet.</p>
      ) : (
        <ul className="mt-4 divide-y divide-slate-100">
          {members.map((m) => (
            <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-base font-medium text-ink">{m.name || 'Name not set'}</p>
                <p className="truncate text-meta text-slate-500">{m.email}</p>
              </div>
              <div className="flex items-center gap-3">
                {m.publicId && <Code value={m.publicId} />}
                <span className="text-base text-ink">
                  {m.orgRole === 'decision' && orgType
                    ? DECISION_ROLE_LABELS[orgType] || ORG_ROLE_LABELS.decision
                    : ORG_ROLE_LABELS[m.orgRole] || 'Full access'}
                </span>
                <StatusPill status={m.status} />
                <span className="w-36 text-right text-meta text-slate-500">
                  {m.lastLoginAt ? `Last in ${formatDate(m.lastLoginAt)}` : 'Never signed in'}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function KV({ label, value, icon: Icon }) {
  return (
    <div>
      <p className="text-meta text-slate-500 mb-0.5 flex items-center gap-1">
        {Icon && <Icon className="size-3" />} {label}
      </p>
      <p className="truncate font-medium text-ink">
        {value || <span className="font-normal text-slate-400">Not recorded</span>}
      </p>
    </div>
  );
}

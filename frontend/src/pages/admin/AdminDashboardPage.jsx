import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, MetricCard, Skeleton } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { asRows, formatNaira, formatNumber, humanize, relativeTime } from '@/lib/utils';

/**
 * What an administrator opens first.
 *
 * It used to open with "Welcome to CoopScore Admin" over four counters, two
 * charts and a feed — in that order, which is the order of how easy each was
 * to build rather than how much any of it matters. Someone signing in at
 * eight in the morning wants one thing: what is waiting for me.
 *
 * So the queue leads, and it leads with the work that blocks somebody else.
 * A duplicate flag means a field agent cannot finish registering a farmer who
 * is standing in front of them; a data request means a lender is waiting on
 * records. Those come before the platform's own vanity counts.
 *
 * The donut chart is gone. Four grades are an ordered scale, and a ring makes
 * the reader compare arc lengths to recover an order they already know. One
 * proportional bar shows the same thing and can be read at a glance from
 * across a desk.
 */

/** The queues, in the order they should be cleared. */
const QUEUES = [
  {
    key: 'duplicateFlags',
    label: 'Duplicate flags',
    sub: 'A farmer cannot be registered until these are answered',
    to: '/admin/duplicates',
    urgent: true,
  },
  {
    key: 'financingRequests',
    label: 'Financing requests',
    sub: 'Waiting on your decision',
    to: '/admin/financing',
  },
  {
    key: 'dataRequests',
    label: 'Data requests',
    sub: 'Partners asking for farmer records',
    to: '/admin/data-requests',
  },
  {
    key: 'agentApplications',
    label: 'Agent applications',
    sub: 'Identity checks to review',
    to: '/admin/applications',
  },
  {
    key: 'purchaseProofs',
    label: 'Purchase proofs',
    sub: 'Confirm what agents bought',
    to: '/admin/wallets',
  },
  {
    key: 'settlements',
    label: 'Settlements',
    sub: 'Approve and mark paid',
    to: '/admin/wallets',
  },
];

const GRADE_FILL = { A: 'bg-forest-600', B: 'bg-forest-400', C: 'bg-amber-400', D: 'bg-rust-400' };

/**
 * The four figures Heabron asked for, in the order they are read.
 *
 * The band label comes from the API's own `band`, so the heading always
 * describes the query that produced the number underneath it.
 */
const DEMOGRAPHIC_CELLS = [
  {
    key: 'youth-female',
    band: 'youth',
    gender: 'female',
    label: (b) => `Youth women (${b?.youthMinAge ?? 18}-${b?.youthMaxAge ?? 35})`,
  },
  {
    key: 'youth-male',
    band: 'youth',
    gender: 'male',
    label: (b) => `Youth men (${b?.youthMinAge ?? 18}-${b?.youthMaxAge ?? 35})`,
  },
  {
    key: 'adult-female',
    band: 'adult',
    gender: 'female',
    label: (b) => `Adult women (${(b?.youthMaxAge ?? 35) + 1}+)`,
  },
  {
    key: 'adult-male',
    band: 'adult',
    gender: 'male',
    label: (b) => `Adult men (${(b?.youthMaxAge ?? 35) + 1}+)`,
  },
];

/** A share of the whole, guarded against the zero-farmer case. */
function pct(value, total) {
  if (!total) return '—';
  const share = (value / total) * 100;
  // Below 0.5% rounds to 0%, which reads as "none" when it is not none.
  return share > 0 && share < 0.5 ? '<1%' : `${Math.round(share)}%`;
}

/**
 * WHAT THE PARTNERS HAVE DONE, IN ONE PLACE.
 *
 * Each of the four partner types has its own dashboard, and an admin could
 * reach any one of them — but answering "how many of our farmers are
 * insured, and what has been aggregated" meant opening four portals and
 * adding up by hand. These are the same figures those dashboards show,
 * computed from the same status rules, read once.
 *
 * Figures are grouped by book rather than laid out as twelve equal cards:
 * premium belongs next to the farmers it covers, not next to tonnage.
 */
function BookFigure({ label, value, sub }) {
  return (
    <div>
      <dt className="text-meta text-slate-600">{label}</dt>
      <dd className="mt-0.5 text-lead font-semibold tabular text-ink">{value}</dd>
      {sub && <dd className="text-meta text-slate-500">{sub}</dd>}
    </div>
  );
}

function PartnerBook({ title, count, countNoun, figures }) {
  return (
    <div className="card card-pad flex flex-col">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-ink">{title}</h3>
        <span className="text-meta text-slate-500">
          {count === 0 ? `No ${countNoun}` : `${formatNumber(count)} ${countNoun}${count === 1 ? '' : 's'}`}
        </span>
      </div>
      <dl className="mt-3 grid content-start gap-3">
        {figures.map((f) => (
          <BookFigure key={f.label} {...f} />
        ))}
      </dl>
    </div>
  );
}

export default function AdminDashboardPage() {
  const navigate = useNavigate();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin-dashboard'],
    queryFn: () => api.get('/admin/dashboard'),
  });

  const totals = data?.totals || {};
  const money = data?.money || {};

  const grades = ['A', 'B', 'C', 'D'].map((grade) => ({
    grade,
    count: Number(data?.cooperativeTierDistribution?.[grade]) || 0,
  }));
  const graded = grades.reduce((sum, g) => sum + g.count, 0);

  const financing = Object.entries(data?.financing || {})
    .map(([status, count]) => ({ status, count: Number(count) || 0 }))
    .filter((d) => d.count > 0);
  const financingMax = Math.max(1, ...financing.map((d) => d.count));

  // Null until the roll-up succeeds: a partner book of all zeroes would read
  // as "no partner has done anything", which is a different claim from "we
  // could not read it".
  const partners = data?.partnerTotals || null;
  const byType = partners?.organisations?.byType || {};
  const orgTotal = partners?.organisations?.total ?? 0;
  const ins = partners?.insurance || {};
  const sup = partners?.supply || {};
  const off = partners?.offtake || {};
  const financingTotal = Object.values(data?.financing || {}).reduce(
    (sum, n) => sum + (Number(n) || 0),
    0
  );

  const demographics = data?.demographics || null;
  const waiting = QUEUES.map((q) => ({ ...q, count: Number(data?.actionRequired?.[q.key]) || 0 })).filter(
    (q) => q.count > 0
  );

  return (
    <>
      <PageHeader
        title="Overview"
        description="What is waiting on Heabron, and where the book stands."
        actions={
          <Button variant="secondary" onClick={() => navigate('/admin/activity')}>
            Audit log
          </Button>
        }
      />

      {isError && (
        <p className="mb-5 rounded-md border border-rust-200 bg-rust-50 px-4 py-3 text-base text-rust-700">
          Could not load the dashboard{error?.message ? `: ${error.message}` : ''}. The figures
          below are unavailable, not zero.
        </p>
      )}

      {/* 1. The work. */}
      {data && (
        waiting.length > 0 ? (
          <section className="mb-6" aria-label="Waiting on you">
            <h2 className="section-title">Waiting on you</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {waiting.map((q) => (
                <button
                  key={q.key}
                  type="button"
                  onClick={() => navigate(q.to)}
                  className={[
                    'card card-pad flex items-baseline gap-3 text-left transition-colors hover:border-forest-400',
                    q.urgent && 'border-amber-300 bg-amber-50',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <span className="text-figure font-semibold tabular text-ink">{q.count}</span>
                  <span className="min-w-0">
                    <span className="block text-base font-medium text-ink">{q.label}</span>
                    <span className="block text-meta text-slate-600">{q.sub}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        ) : (
          <Card className="mb-6">
            <p className="text-base text-ink">Nothing is waiting on you.</p>
            <p className="mt-1 text-base text-slate-600">
              Every queue is clear — applications, flags, requests and settlements.
            </p>
          </Card>
        )
      )}

      {/* 2. The size of the thing. */}
      <div className="mb-6 grid gap-2 grid-cols-2 lg:grid-cols-4">
        {isLoading
          ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)
          : (
            <>
              <MetricCard label="Farmers" value={formatNumber(totals.farmers)} to="/admin/farmers" />
              <MetricCard
                label="Cooperatives"
                value={formatNumber(totals.cooperatives)}
                to="/admin/cooperatives"
              />
              <MetricCard
                label="Field agents"
                value={formatNumber(totals.fieldAgents)}
                to="/admin/agents"
              />
              <MetricCard
                label="Disbursed to agents"
                value={formatNaira(money.actualDisbursedToAgents ?? 0)}
                sub="Cash actually transferred"
                to="/admin/wallets"
              />
            </>
          )}
      </div>

      {/* 2b. What the partners have done. */}
      {partners && (
        <section className="mb-6" aria-label="Partner totals">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="section-title">Partner book</h2>
            {orgTotal > 0 && (
              <button
                type="button"
                onClick={() => navigate('/admin/partners')}
                className="text-meta font-medium text-forest-700 hover:text-forest-900 hover:underline"
              >
                {formatNumber(partners.organisations?.active ?? 0)} of {formatNumber(orgTotal)} active
              </button>
            )}
          </div>
          {partners.truncated && (
            <p className="mt-2 text-meta text-slate-600">
              At least — these totals read the most recent{' '}
              {formatNumber(partners.cap)} records per book.
            </p>
          )}
          {orgTotal === 0 ? (
            <Card className="mt-3">
              <p className="text-base text-ink">No partner organisation has been onboarded yet.</p>
              <p className="mt-1 text-base text-slate-600">
                Insurance, lending, input supply and offtake totals appear here once a partner
                starts writing business.
              </p>
            </Card>
          ) : (
          <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <PartnerBook
              title="Insurance"
              count={byType.insurance || 0}
              countNoun="insurer"
              figures={[
                {
                  label: 'Farmers covered',
                  value: formatNumber(ins.farmersCovered ?? 0),
                  sub:
                    ins.cooperativesCovered > 0
                      ? `+ ${formatNumber(ins.cooperativesCovered)} cooperative-level ${
                          ins.cooperativesCovered === 1 ? 'policy' : 'policies'
                        }`
                      : null,
                },
                {
                  label: 'Premium collected',
                  value: formatNaira(ins.premiumCollected ?? 0),
                  sub: `${formatNumber(ins.activePolicies ?? 0)} active ${
                    ins.activePolicies === 1 ? 'policy' : 'policies'
                  }`,
                },
                {
                  label: 'Claims paid',
                  value: formatNaira(ins.claimsPaid ?? 0),
                  // Null, not 0%, when no premium has been written: a loss
                  // ratio off zero premium is not a ratio.
                  sub:
                    ins.lossRatio === null || ins.lossRatio === undefined
                      ? `${formatNumber(ins.claimsPaidCount ?? 0)} paid`
                      : `${ins.lossRatio}% loss ratio`,
                },
              ]}
            />

            <PartnerBook
              title="Financial partners"
              count={byType.financial_institution || 0}
              countNoun="lender"
              figures={[
                {
                  label: 'Loan value in flight',
                  value: formatNaira(money.loanValueInFlight ?? 0),
                  sub: `${formatNumber(financingTotal)} ${
                    financingTotal === 1 ? 'request' : 'requests'
                  } on the book`,
                },
                {
                  label: 'Repaid',
                  value: formatNaira(money.totalRepaid ?? 0),
                },
                {
                  label: 'Disbursed to agents',
                  value: formatNaira(money.actualDisbursedToAgents ?? 0),
                  sub: 'Cash actually transferred',
                },
              ]}
            />

            <PartnerBook
              title="Input supply"
              count={byType.supplier || 0}
              countNoun="supplier"
              figures={[
                {
                  label: 'Inputs ordered',
                  value: formatNaira(sup.salesValue ?? 0),
                  sub: `${formatNumber(sup.orders ?? 0)} ${
                    sup.orders === 1 ? 'order' : 'orders'
                  }`,
                },
                {
                  label: 'Farmers buying',
                  value: formatNumber(sup.farmersBuying ?? 0),
                },
              ]}
            />

            <PartnerBook
              title="Aggregators"
              count={byType.processor || 0}
              countNoun="offtaker"
              figures={[
                {
                  label: 'Crop aggregated',
                  value: `${formatNumber(off.tonnes ?? 0)} t`,
                  sub: 'Net weight taken in',
                },
                {
                  label: 'Paid to farmers',
                  value: formatNaira(off.valuePaid ?? 0),
                },
                {
                  label: 'Farmers supplying',
                  value: formatNumber(off.farmersSupplying ?? 0),
                },
              ]}
            />
          </div>
          )}
        </section>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        {/* 3. Who the cooperatives are. */}
        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Cooperatives by grade</h2>
            <span className="text-meta text-slate-500">
              {graded > 0 ? `${formatNumber(graded)} scored` : ''}
            </span>
          </div>

          {graded === 0 ? (
            <p className="py-10 text-center text-base text-slate-500">
              No cooperative has been scored yet.
            </p>
          ) : (
            <>
              <div
                className="mt-4 flex h-3 w-full overflow-hidden rounded-sm"
                role="img"
                aria-label={grades.map((g) => `grade ${g.grade}: ${g.count}`).join(', ')}
              >
                {grades
                  .filter((g) => g.count > 0)
                  .map((g) => (
                    <span
                      key={g.grade}
                      className={GRADE_FILL[g.grade]}
                      style={{ width: `${(g.count / graded) * 100}%` }}
                    />
                  ))}
              </div>
              <dl className="mt-4 grid grid-cols-4 gap-3">
                {grades.map((g) => (
                  <div key={g.grade}>
                    <dt className="flex items-center gap-1.5 text-meta text-slate-600">
                      <span className={`size-2 rounded-sm ${GRADE_FILL[g.grade]}`} />
                      Grade {g.grade}
                    </dt>
                    <dd className="mt-0.5 text-section font-semibold tabular text-ink">
                      {formatNumber(g.count)}
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </Card>

        {/* 4. Where the financing is. */}
        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Financing requests</h2>
            <Button variant="ghost" onClick={() => navigate('/admin/financing')}>
              See all
            </Button>
          </div>

          {financing.length === 0 ? (
            <p className="py-10 text-center text-base text-slate-500">
              No financing request has been raised yet.
            </p>
          ) : (
            <dl className="mt-4 space-y-3">
              {financing.map((d) => (
                <div key={d.status} className="grid grid-cols-[9rem_1fr_3rem] items-center gap-3">
                  <dt className="truncate text-base text-slate-700">{humanize(d.status)}</dt>
                  <div className="h-2 rounded-sm bg-slate-100">
                    <div
                      className="h-full rounded-sm bg-forest-500"
                      style={{ width: `${(d.count / financingMax) * 100}%` }}
                    />
                  </div>
                  <dd className="text-right text-base font-medium tabular text-ink">
                    {formatNumber(d.count)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
      </div>

      {/*
        5. Who the farmers are.

        Youth / adult x male / female, which is the split Heabron reports
        against and the one the youth-financing schemes ask for.

        Two things this card does deliberately. The band is labelled from
        what the API says it counted, not from "18-35" typed here, so the
        label cannot drift from the query. And farmers with no date of birth
        or no recorded gender are stated under the figures rather than
        dropped — if they were dropped, the four numbers would not add up to
        the farmer count at the top of this same page, and the first person
        to check would stop trusting the whole dashboard.
      */}
      {demographics ? (
        <Card className="mt-5">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Farmers by age and gender</h2>
            <span className="text-meta text-slate-500">
              {formatNumber(demographics.total || 0)} registered
            </span>
          </div>

          {demographics.total === 0 ? (
            <p className="py-10 text-center text-base text-slate-500">
              No farmers registered yet.
            </p>
          ) : (
            <>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {DEMOGRAPHIC_CELLS.map((cell) => (
                  <div key={cell.key} className="rounded-lg border border-slate-200 p-4">
                    <p className="text-meta text-slate-600">{cell.label(demographics.band)}</p>
                    <p className="mt-1 text-display font-semibold tabular text-ink">
                      {formatNumber(demographics[cell.band]?.[cell.gender] ?? 0)}
                    </p>
                    <p className="mt-0.5 text-meta text-slate-500">
                      {pct(demographics[cell.band]?.[cell.gender] ?? 0, demographics.total)}
                    </p>
                  </div>
                ))}
              </div>

              {(demographics.minor?.total > 0 ||
                demographics.missingData?.age > 0 ||
                demographics.missingData?.gender > 0) && (
                <p className="mt-4 border-t border-slate-100 pt-3 text-meta text-slate-500">
                  {[
                    demographics.minor?.total > 0
                      ? `${formatNumber(demographics.minor.total)} recorded as under ${demographics.band?.youthMinAge ?? 18}`
                      : null,
                    demographics.missingData?.age > 0
                      ? `${formatNumber(demographics.missingData.age)} with no usable date of birth`
                      : null,
                    demographics.missingData?.gender > 0
                      ? `${formatNumber(demographics.missingData.gender)} with no gender recorded`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  {' — not counted in the four figures above.'}
                </p>
              )}
            </>
          )}
        </Card>
      ) : null}

      {/* 6. What has been happening. */}
      <Card className="mt-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lead font-semibold text-ink">Latest activity</h2>
          <Button variant="ghost" onClick={() => navigate('/admin/activity')}>
            Full log
          </Button>
        </div>

        {asRows(data?.recentActivity).length === 0 ? (
          <p className="py-10 text-center text-base text-slate-500">Nothing recorded yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {(Array.isArray(data?.recentActivity) ? data.recentActivity : [])
              .slice(0, 10)
              .map((a) => (
                <li key={a.id} className="flex items-baseline justify-between gap-4 py-2.5">
                  <p className="min-w-0 truncate text-base text-ink">
                    {a.actor_name && <span className="font-medium">{a.actor_name} </span>}
                    <span className={a.actor_name ? 'text-slate-600' : ''}>
                      {humanize(String(a.action || 'activity'))}
                    </span>
                    {a.entity_type && (
                      <span className="text-slate-500">
                        {' '}
                        — {humanize(String(a.entity_type))}
                      </span>
                    )}
                  </p>
                  <span className="shrink-0 text-meta text-slate-500">
                    {relativeTime(a.created_at)}
                  </span>
                </li>
              ))}
          </ul>
        )}
      </Card>
    </>
  );
}

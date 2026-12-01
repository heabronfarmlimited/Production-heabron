import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import api from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, Code, MetricCard, Skeleton } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { orgRoleCan } from '@/lib/brand';
import { LineChart, Line, ResponsiveContainer, XAxis, YAxis, Tooltip } from 'recharts';

import { asRows, formatDate, formatNaira, formatNumber, formatScore, humanize } from '@/lib/utils';

/**
 * What a partner organisation opens first.
 *
 * NOT EVERY PARTNER LENDS
 *
 * Every organisation used to land on the same screen — Outstanding, Repaid,
 * Cooperatives financed, "Your borrowers by grade" — whatever it was they
 * actually did. An insurance company opened the portal and was shown a
 * lending book. The figures were not merely zero; they were answers to
 * questions nobody at that organisation had asked, and "You have not
 * financed a cooperative yet" is not a thing to tell an underwriter.
 *
 * The server says which kind of book this is and the page draws that one.
 * Supplier and processor still receive the lending view, which is wrong for
 * them in the same way; those two are outstanding, not forgotten.
 *
 * TWO EARLIER FIXES THAT STILL HOLD
 *
 * It led with "Cooperatives · 37" and "Farmers · 1,248" captioned "On the
 * CoopScore network" — the platform's own totals, shown to an institution
 * that had been granted forty records. The counts now say how many records
 * this organisation can actually open.
 *
 * And it opened with "Welcome, Grace" over a sentence describing the
 * portal. Someone who signs in every morning does not need to be told where
 * they are; they need the decisions that are waiting and what the book is
 * doing.
 */
const GRADE_FILL = { A: 'bg-forest-600', B: 'bg-forest-400', C: 'bg-amber-400', D: 'bg-rust-400' };

const CLAIM_STAGES = [
  ['submitted', 'Submitted', 'bg-slate-300'],
  ['under_review', 'Under review', 'bg-amber-400'],
  ['approved', 'Approved', 'bg-forest-400'],
  ['paid', 'Paid', 'bg-forest-600'],
  ['rejected', 'Rejected', 'bg-rust-400'],
  ['withdrawn', 'Withdrawn', 'bg-slate-200'],
];

const POLICY_STAGES = [
  ['quoted', 'Quoted', 'bg-slate-300'],
  ['active', 'Active', 'bg-forest-600'],
  ['expired', 'Expired', 'bg-forest-300'],
  ['cancelled', 'Cancelled', 'bg-amber-400'],
  ['lapsed', 'Lapsed', 'bg-rust-400'],
];

/**
 * A stacked bar over a set of counts, with the counts named beneath it.
 *
 * The bar alone would carry the shape of the book in colour only; the list
 * under it is what makes the figures readable in a print-out, in greyscale,
 * and to somebody who does not separate the two greens.
 */
function StageBreakdown({ stages, counts, columns = 3 }) {
  const total = stages.reduce((sum, [key]) => sum + (Number(counts?.[key]) || 0), 0);
  if (total === 0) return null;
  return (
    <>
      <div
        className="mt-4 flex h-3 w-full overflow-hidden rounded-sm"
        role="img"
        aria-label={stages.map(([k, label]) => `${label}: ${counts?.[k] || 0}`).join(', ')}
      >
        {stages
          .filter(([k]) => (Number(counts?.[k]) || 0) > 0)
          .map(([k, , fill]) => (
            <span
              key={k}
              className={fill}
              style={{ width: `${((Number(counts[k]) || 0) / total) * 100}%` }}
            />
          ))}
      </div>
      <dl className={`mt-4 grid gap-3 ${columns === 3 ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-5'}`}>
        {stages.map(([k, label, fill]) => (
          <div key={k}>
            <dt className="flex items-center gap-1.5 text-meta text-slate-600">
              <span className={`size-2 shrink-0 rounded-sm ${fill}`} />
              {label}
            </dt>
            <dd className="mt-0.5 text-section font-semibold tabular text-ink">
              {formatNumber(counts?.[k] || 0)}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export default function PartnerDashboardPage() {
  const navigate = useNavigate();
  const { partner } = useAuth();

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['partner-dashboard'],
    queryFn: () => api.get('/partner/dashboard'),
  });

  const totals = data?.totals || {};
  const mayAsk = orgRoleCan(partner?.orgRole, 'requestData');
  const visible = Number(totals.farmersVisible || 0) + Number(totals.cooperativesVisible || 0);

  // The server names the book. Falling back to lending keeps every existing
  // partner on the screen they have always had if the field is ever absent.
  const kind = data?.kind || 'lending';

  return (
    <>
      <PageHeader
        title={partner?.organizationName || 'Dashboard'}
        description={
          {
            insurance: 'Your cover on Heabron farmers, and how the book is performing.',
            supplier: 'What you are selling to Heabron farmers, and what is still to reach them.',
            processor: 'What you have taken off Heabron farms, and what is still in the ground.',
          }[kind] || 'What is waiting on you, and how the book is performing.'
        }
        actions={
          kind === 'insurance' ? (
            <Button onClick={() => navigate('/partner/claims')}>Review claims</Button>
          ) : kind === 'supplier' ? (
            <Button onClick={() => navigate('/partner/orders')}>Open orders</Button>
          ) : kind === 'processor' ? (
            <Button onClick={() => navigate('/partner/intake')}>Record intake</Button>
          ) : (
            <Button onClick={() => navigate('/partner/financing')}>Review applications</Button>
          )
        }
      />

      {isError && (
        <p className="mb-5 rounded-md border border-rust-200 bg-rust-50 px-4 py-3 text-base text-rust-700">
          Could not load your dashboard{error?.message ? `: ${error.message}` : ''}. The figures
          below are unavailable, not zero.
        </p>
      )}

      {kind === 'insurance' ? (
        <InsuranceBook data={data} isLoading={isLoading} navigate={navigate} totals={totals} />
      ) : kind === 'supplier' ? (
        <SupplierBook data={data} isLoading={isLoading} navigate={navigate} totals={totals} />
      ) : kind === 'processor' ? (
        <ProcessorBook data={data} isLoading={isLoading} navigate={navigate} totals={totals} />
      ) : (
        <LendingBook data={data} isLoading={isLoading} navigate={navigate} totals={totals} />
      )}

      {/* The way to get more records, for the people who may ask. */}
      {!isLoading && !isError && visible === 0 && (
        <Card className="mt-5">
          <p className="text-lead font-semibold text-ink">No records yet</p>
          <p className="mt-1 max-w-[62ch] text-base text-slate-600">
            Heabron releases farmer and cooperative records organisation by organisation. Nothing
            has been released to you yet, so the lists are empty — that is not a fault.
          </p>
          {mayAsk ? (
            <div className="mt-4">
              <Button onClick={() => navigate('/partner/data-requests')}>Request records</Button>
            </div>
          ) : (
            <p className="mt-3 text-base text-slate-600">
              Your organisation&rsquo;s decision maker can ask Heabron for them.
            </p>
          )}
        </Card>
      )}
    </>
  );
}

/* ══════════════════════════════════════════════════════ insurance ══ */

/**
 * The six figures Heabron specified for an underwriter, and the loss ratio
 * is the one that matters: it is what their own board asks about.
 */
function InsuranceBook({ data, isLoading, navigate, totals }) {
  const cover = data?.cover || {};
  const book = data?.book || {};

  const claimsOpen = Number(book.claimsOpen || 0);
  const lossRatio = book.lossRatio;
  const warnAbove = Number(book.lossRatioWarnAbove ?? 70);
  // `null` means no premium has been collected, which is not the same as a
  // ratio of zero and must not be coloured like a healthy one.
  const hasRatio = typeof lossRatio === 'number' && Number.isFinite(lossRatio);
  const ratioHigh = hasRatio && lossRatio > warnAbove;

  const claimStatus = book.claimStatus || {};
  const claimsTotal = CLAIM_STAGES.reduce((sum, [key]) => sum + (Number(claimStatus[key]) || 0), 0);

  return (
    <>
      {/* The decision that is waiting. */}
      {!isLoading && claimsOpen > 0 && (
        <button
          type="button"
          onClick={() => navigate('/partner/claims')}
          className="card card-pad mb-5 flex w-full items-baseline gap-3 border-amber-300 bg-amber-50 text-left transition-colors hover:border-amber-400"
        >
          <span className="text-figure font-semibold tabular text-ink">{claimsOpen}</span>
          <span>
            <span className="block text-base font-medium text-ink">
              claim{claimsOpen === 1 ? '' : 's'} waiting on your decision
            </span>
            <span className="block text-meta text-slate-600">
              Submitted or under review, not yet settled.
            </span>
          </span>
        </button>
      )}

      <div className="mb-5 grid grid-cols-2 gap-2 lg:grid-cols-3">
        {isLoading ? (
          Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-24" />)
        ) : (
          <>
            <MetricCard
              label="Total farmers covered"
              value={formatNumber(cover.farmersCovered ?? 0)}
              sub={
                cover.cooperativesCovered > 0
                  ? `Plus ${formatNumber(cover.cooperativesCovered)} cooperative${cover.cooperativesCovered === 1 ? '' : 's'}`
                  : 'Named on a policy you issued'
              }
              to="/partner/policies"
            />
            <MetricCard
              label="Total premium collected"
              value={formatNaira(book.premiumCollected ?? 0)}
              sub={
                book.premiumQuoted > 0
                  ? `${formatNaira(book.premiumQuoted)} more quoted, not sold`
                  : 'Policies in force and expired'
              }
              to="/partner/policies"
            />
            <MetricCard
              label="Total claims filed"
              value={formatNumber(book.claimsFiled ?? 0)}
              sub={claimsOpen > 0 ? `${formatNumber(claimsOpen)} still open` : 'None open'}
              to="/partner/claims"
            />
            <MetricCard
              label="Total claims paid"
              value={formatNaira(book.claimsPaidAmount ?? 0)}
              sub={`Across ${formatNumber(book.claimsPaidCount ?? 0)} settled claim${
                book.claimsPaidCount === 1 ? '' : 's'
              }`}
              to="/partner/claims"
            />
            {/*
              The number their board asks about. Red above the threshold, and
              an em dash — never 0% — when no premium has been collected: a
              book with no income has no loss ratio, and a green 0% would
              read as a flawless one.
            */}
            <MetricCard
              label="Loss ratio"
              tone={ratioHigh ? 'alert' : 'default'}
              value={hasRatio ? `${formatScore(lossRatio)}%` : '—'}
              sub={
                hasRatio
                  ? ratioHigh
                    ? `Above ${warnAbove}% — claims are outrunning premium`
                    : `Claims paid against premium · ${warnAbove}% is the line`
                  : 'No premium collected yet'
              }
              to="/partner/claims"
            />
            <MetricCard
              label="Active policies"
              value={formatNumber(cover.activePolicies ?? 0)}
              sub={
                cover.activePastEndDate > 0
                  ? `${formatNumber(cover.activePastEndDate)} past their end date`
                  : 'In force right now'
              }
              to="/partner/policies"
            />
          </>
        )}
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        {/* Where the claims are. The underwriter's queue, and their exposure. */}
        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Claims by stage</h2>
            <Button variant="ghost" onClick={() => navigate('/partner/claims')}>
              All claims
            </Button>
          </div>

          {claimsTotal === 0 ? (
            <p className="py-10 text-center text-base text-slate-500">
              No claims have been filed against your policies.
            </p>
          ) : (
            <StageBreakdown stages={CLAIM_STAGES} counts={claimStatus} />
          )}

          {/* The policies underneath the claims: the pipeline that has not
              been sold, and the cover that lapsed before anyone claimed on
              it. Both are an underwriter's business and neither is visible
              from the claims above. */}
          <div className="mt-6 border-t border-slate-100 pt-4">
            <h3 className="text-base font-semibold text-ink">Policies by stage</h3>
            {(cover.totalPolicies ?? 0) === 0 ? (
              <p className="py-6 text-center text-base text-slate-500">
                No policies issued yet.
              </p>
            ) : (
              <StageBreakdown stages={POLICY_STAGES} counts={cover.policyStatus} columns={5} />
            )}
          </div>
        </Card>

        {/* The book, in the order an underwriter reads it. */}
        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Underwriting</h2>
            <Button variant="ghost" onClick={() => navigate('/partner/policies')}>
              Policies
            </Button>
          </div>
          <dl className="mt-4 space-y-2.5">
            {[
              ['Premium collected', formatNaira(book.premiumCollected ?? 0)],
              ['Claims paid', formatNaira(book.claimsPaidAmount ?? 0)],
              ['Loss ratio', hasRatio ? `${formatScore(lossRatio)}%` : '—'],
              ['Policies issued', formatNumber(cover.totalPolicies ?? 0)],
              ['Active', formatNumber(cover.activePolicies ?? 0)],
              ['Quoted, not sold', formatNumber(cover.policyStatus?.quoted ?? 0)],
              ['Lapsed', formatNumber(cover.policyStatus?.lapsed ?? 0)],
            ].map(([label, value]) => (
              <div
                key={label}
                className="flex items-baseline justify-between gap-3 border-b border-slate-100 pb-2.5 last:border-0 last:pb-0"
              >
                <dt className="text-base text-slate-600">{label}</dt>
                <dd className="text-base font-medium tabular text-ink">{value}</dd>
              </div>
            ))}
          </dl>

          {/*
            The loss ratio is only as good as the figures under it. A claim
            marked paid with no assessed amount falls back to the amount
            CLAIMED, which is usually higher — so the ratio is overstated
            and whoever reads it deserves to know by how many claims.
          */}
          {book.paidWithoutAssessment > 0 && (
            <p className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-meta text-amber-900">
              {formatNumber(book.paidWithoutAssessment)} paid claim
              {book.paidWithoutAssessment === 1 ? ' has' : 's have'} no assessed amount recorded, so
              the amount claimed was used instead. The loss ratio may be overstated.
            </p>
          )}
        </Card>
      </div>

      <p className="mt-4 text-meta text-slate-500">
        {formatNumber(totals.farmersVisible || 0)} farmers and{' '}
        {formatNumber(totals.cooperativesVisible || 0)} cooperatives have been released to your
        organisation.
      </p>
    </>
  );
}

/* ═══════════════════════════════════════════════════════ supplier ══ */

/**
 * A horizontal ranking, which is what "which product is moving" wants.
 *
 * A bar chart library for six rows would be a dependency and a render pass
 * to draw six divs. The bar is proportional to the largest row, the figure
 * sits beside it, and it reads in a print-out.
 */
function RankedBars({ rows, empty, unit }) {
  if (!rows?.length) return <p className="py-8 text-center text-base text-slate-500">{empty}</p>;
  const max = Math.max(...rows.map((r) => Number(r.value) || 0), 1);
  return (
    <ul className="mt-4 space-y-3">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-base text-ink" title={r.label}>
              {humanize(r.label)}
            </span>
            <span className="shrink-0 text-base font-medium tabular text-ink">
              {formatNaira(r.value)}
              {unit && r.quantity > 0 && (
                <span className="ml-1.5 text-meta font-normal text-slate-500">
                  {formatNumber(r.quantity)} {unit}
                </span>
              )}
            </span>
          </div>
          <div className="mt-1 h-2 w-full overflow-hidden rounded-sm bg-slate-100">
            <span
              className="block h-full rounded-sm bg-forest-500"
              style={{ width: `${Math.max(2, ((Number(r.value) || 0) / max) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * The input supplier's book: what they have sold, to whom, and what has
 * not reached the farm yet.
 */
function SupplierBook({ data, isLoading, navigate, totals }) {
  const reach = data?.reach || {};
  const sales = data?.sales || {};
  const charts = data?.charts || {};

  const adoption = Array.isArray(data?.adoption) ? data.adoption : [];
  const forecast = Array.isArray(data?.forecast) ? data.forecast : [];
  const forecastDays = Number(data?.forecastHorizonDays || 90);
  const awaiting = Number(sales.awaitingDelivery || 0);
  const overdue = Number(sales.overdueDelivery || 0);
  const top = sales.topProduct;

  return (
    <>
      {/* What is not yet in a farmer's hands. */}
      {!isLoading && awaiting > 0 && (
        <button
          type="button"
          onClick={() => navigate('/partner/orders')}
          className="card card-pad mb-5 flex w-full items-baseline gap-3 border-amber-300 bg-amber-50 text-left transition-colors hover:border-amber-400"
        >
          <span className="text-figure font-semibold tabular text-ink">{awaiting}</span>
          <span>
            <span className="block text-base font-medium text-ink">
              order{awaiting === 1 ? '' : 's'} accepted and not yet delivered
            </span>
            <span className="block text-meta text-slate-600">
              {overdue > 0
                ? `${overdue} past the delivery date you gave the farmer.`
                : 'None past their delivery date yet.'}
            </span>
          </span>
        </button>
      )}

      <div className="mb-5 grid grid-cols-2 gap-2 lg:grid-cols-3">
        {isLoading ? (
          Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-24" />)
        ) : (
          <>
            <MetricCard
              label="Total farmers reached"
              value={formatNumber(reach.farmersReached ?? 0)}
              sub={`${formatNumber(reach.farmersReachable ?? 0)} released to you in total`}
              to="/partner/farmers"
            />
            <MetricCard
              label="Total orders"
              value={formatNumber(sales.totalOrders ?? 0)}
              sub={
                sales.season
                  ? `${formatNumber(sales.ordersThisSeason ?? 0)} this season (${sales.season})`
                  : 'Placed, not counting drafts'
              }
              to="/partner/orders"
            />
            <MetricCard
              label="Total sales value"
              value={formatNaira(sales.salesValue ?? 0)}
              sub={`${formatNumber(sales.deliveredCount ?? 0)} delivered`}
              to="/partner/orders"
            />
            {/*
              Heabron asked for "paid but not yet delivered". An order
              carries no payment — no paid flag, no amount received — so
              this counts every accepted order still to reach the farm, and
              says so rather than implying a payment we have not recorded.
            */}
            <MetricCard
              label="Pending deliveries"
              tone={overdue > 0 ? 'alert' : 'default'}
              value={formatNumber(awaiting)}
              sub={overdue > 0 ? `${formatNumber(overdue)} past their delivery date` : 'Accepted, not yet delivered'}
              to="/partner/orders"
            />
            <MetricCard
              label="Top selling product"
              value={top ? humanize(top.label) : '—'}
              sub={top ? `${formatNaira(top.value)} across ${formatNumber(top.orders)} order${top.orders === 1 ? '' : 's'}` : 'Nothing sold yet'}
              to="/partner/catalogue"
            />
            {/*
              A repeat buyer came back in a LATER season. Two orders in one
              week is one buying decision, not loyalty.
            */}
            <MetricCard
              label="Repeat buyers"
              value={formatNumber(reach.repeatBuyers ?? 0)}
              sub="Bought again in a later season"
              to="/partner/orders"
            />
          </>
        )}
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">What is selling</h2>
            <Button variant="ghost" onClick={() => navigate('/partner/catalogue')}>
              Catalogue
            </Button>
          </div>
          <RankedBars rows={charts.byProduct} unit="sold" empty="No orders yet, so nothing to rank." />

          <div className="mt-6 border-t border-slate-100 pt-4">
            <h3 className="text-base font-semibold text-ink">By category</h3>
            <RankedBars rows={charts.byCategory} empty="No orders yet." />
          </div>
        </Card>

        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Where it is going</h2>
            <Button variant="ghost" onClick={() => navigate('/partner/orders')}>
              Orders
            </Button>
          </div>
          <RankedBars rows={charts.byState} empty="No orders yet, so nowhere to show." />

          <div className="mt-6 border-t border-slate-100 pt-4">
            <h3 className="text-base font-semibold text-ink">By the crop the buyer grows</h3>
            <p className="text-meta text-slate-500">
              What maize farmers buy, what rice farmers buy — so you can stock for it.
            </p>
            <RankedBars rows={charts.byCrop} empty="No orders yet." />
          </div>
        </Card>
      </div>

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-2">
        {/*
          ADOPTION, BY STATE AND NOTHING FINER.

          Heabron's decision: no pins, no farm locations shared with a
          partner. State level answers the question a supplier is actually
          asking — of the farmers released to me here, how many buy from me
          — and needs no coordinates at all.
        */}
        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Adoption by state</h2>
            <span className="text-meta text-slate-500">Released · buying</span>
          </div>
          {!adoption.length ? (
            <p className="py-8 text-center text-base text-slate-500">
              No farmers have been released to you yet, so there is nothing to compare against.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {adoption.map((a) => (
                <li key={a.label}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-base text-ink">{a.label}</span>
                    <span className="shrink-0 text-base tabular text-ink">
                      <span className="font-medium">{formatNumber(a.buyers)}</span>
                      <span className="text-slate-500"> of {formatNumber(a.released)}</span>
                      {a.rate !== null && (
                        <span className={`ml-2 font-medium ${a.rate >= 50 ? 'text-forest-700' : a.rate >= 20 ? 'text-amber-700' : 'text-rust-600'}`}>
                          {formatScore(a.rate)}%
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-sm bg-slate-100">
                    <span
                      className={`block h-full rounded-sm ${a.rate >= 50 ? 'bg-forest-500' : a.rate >= 20 ? 'bg-amber-400' : 'bg-rust-400'}`}
                      style={{ width: `${Math.max(1, a.rate || 0)}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/*
          THE FORECAST, AND WHAT IT REFUSES TO SAY.

          Acres come from the farmers' own profiles, the timing from the
          crop calendar, and the rate from THIS supplier's own past sales
          per acre. A crop they have never sold into is still listed —
          it is an opportunity — but with no quantity, because any number
          there would be invented and somebody buys stock against it.
        */}
        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Planting next</h2>
            <span className="text-meta text-slate-500">Next {forecastDays} days</span>
          </div>
          <p className="mt-1 text-meta text-slate-500">
            From the acreage on farmers released to you, and what farmers growing that crop
            have bought from you per acre before.
          </p>
          {!forecast.length ? (
            <p className="py-8 text-center text-base text-slate-500">
              Nothing in the released farmers&rsquo; profiles is due to be planted in the next{' '}
              {forecastDays} days.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {forecast.map((r) => (
                <li key={`${r.crop}-${r.state}`} className="rounded-xl border border-whisper bg-bone/40 px-3 py-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span className="text-base font-medium text-ink">
                      {humanize(r.crop)} · {r.state}
                    </span>
                    <span className="text-meta text-slate-600">
                      {formatNumber(r.farmers)} farmer{r.farmers === 1 ? '' : 's'} ·{' '}
                      {formatNumber(r.acres)} acres
                    </span>
                  </div>
                  {r.needs.length > 0 ? (
                    <ul className="mt-1.5 space-y-0.5">
                      {r.needs.map((n) => (
                        <li key={n.category} className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="text-slate-600">{humanize(n.category)}</span>
                          <span className="tabular text-ink">
                            <span className="font-medium">{formatNumber(n.expected)}</span>
                            <span className="text-slate-500"> units · {n.perAcre}/acre observed</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-meta text-amber-800">
                      You have not sold into {humanize(r.crop)} yet, so there is no rate to
                      forecast from — the acreage is the opportunity.
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <p className="mt-4 text-meta text-slate-500">
        {formatNumber(totals.farmersVisible || 0)} farmers and{' '}
        {formatNumber(totals.cooperativesVisible || 0)} cooperatives have been released to your
        organisation.
      </p>
    </>
  );
}

/* ══════════════════════════════════════════════════════ processor ══ */

/** A month key (2026-11) as "Nov 26", for a compact axis. */
function shortMonth(key) {
  const [y, m] = String(key).split('-');
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[Number(m) - 1] || m} ${String(y).slice(2)}`;
}

/**
 * The aggregator's book: tonnes in, what they cost, how good they were,
 * and what is still standing in a field.
 */
function ProcessorBook({ data, isLoading, navigate, totals }) {
  const offtake = data?.offtake || {};
  const quality = data?.quality || {};
  const harvest = data?.harvest || {};
  const charts = data?.charts || {};

  const orders = data?.orders || {};
  const tables = data?.tables || {};
  const lpoRows = asRows(tables.lpos);
  const paymentRows = asRows(tables.payments);
  const collectionRows = asRows(tables.collections);

  const overdueTonnes = Number(harvest.overdueTonnes || 0);
  const forecast = Array.isArray(harvest.forecast) ? harvest.forecast : [];
  const qualityTrend = (Array.isArray(charts.qualityTrend) ? charts.qualityTrend : []).map((p) => ({
    ...p,
    label: shortMonth(p.month),
  }));
  const priceTrend = (Array.isArray(charts.priceTrend) ? charts.priceTrend : []).map((p) => ({
    ...p,
    label: shortMonth(p.month),
  }));

  return (
    <>
      {/* Harvest that is ready and still on the farm. */}
      {!isLoading && overdueTonnes > 0 && (
        <button
          type="button"
          onClick={() => navigate('/partner/intake')}
          className="card card-pad mb-5 flex w-full items-baseline gap-3 border-amber-300 bg-amber-50 text-left transition-colors hover:border-amber-400"
        >
          <span className="text-figure font-semibold tabular text-ink">
            {formatNumber(overdueTonnes)}
          </span>
          <span>
            <span className="block text-base font-medium text-ink">
              tonnes past their harvest date and not yet collected
            </span>
            <span className="block text-meta text-slate-600">
              Across {formatNumber(harvest.overdueFarmers || 0)} farmer
              {harvest.overdueFarmers === 1 ? '' : 's'} released to you. Still standing in the field.
            </span>
          </span>
        </button>
      )}

      <div className="mb-5 grid grid-cols-2 gap-2 lg:grid-cols-3">
        {isLoading ? (
          Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-24" />)
        ) : (
          <>
            <MetricCard
              label="Total farmers supplying me"
              value={formatNumber(offtake.suppliers ?? 0)}
              sub={`${formatNumber(offtake.suppliersReachable ?? 0)} released to you in total`}
              to="/partner/farmers"
            />
            <MetricCard
              label="Total produce offtaken"
              value={`${formatNumber(offtake.totalTonnes ?? 0)} t`}
              sub={`Across ${formatNumber(offtake.loads ?? 0)} intake${offtake.loads === 1 ? '' : 's'}`}
              to="/partner/intake"
            />
            <MetricCard
              label="Total value paid to farmers"
              value={formatNaira(offtake.totalValue ?? 0)}
              sub="Priced at the weighbridge"
              to="/partner/intake"
            />
            {/*
              "Harvest ready but not yet picked up" — from the expected
              harvest dates on the released farmers' production records,
              where the date has passed and nothing has come in against it.
            */}
            <MetricCard
              label="Pending deliveries"
              tone={overdueTonnes > 0 ? 'alert' : 'default'}
              value={`${formatNumber(overdueTonnes)} t`}
              sub={
                overdueTonnes > 0
                  ? `${formatNumber(harvest.overdueFarmers || 0)} farmers past their harvest date`
                  : 'Nothing ready and uncollected'
              }
              to="/partner/intake"
            />
            {/*
              Averaged from the grade on each intake. Null where nothing has
              been graded — 0 would read as the worst produce ever delivered.
            */}
            <MetricCard
              label="Average quality score"
              value={quality.averageGrade ? `${quality.averageGrade} · ${formatScore(quality.averagePoints)}` : '—'}
              sub={
                quality.averageGrade
                  ? `${formatNumber(quality.gradedLoads || 0)} graded${
                      quality.averageMoisture !== null && quality.averageMoisture !== undefined
                        ? ` · ${formatScore(quality.averageMoisture)}% moisture`
                        : ''
                    }`
                  : 'No intake has been graded yet'
              }
              to="/partner/intake"
            />
            <MetricCard
              label="Upcoming harvests"
              value={`${formatNumber(harvest.tonnes14 ?? 0)} t`}
              sub={`In 14 days · ${formatNumber(harvest.tonnes30 ?? 0)} t within 30`}
              to="/partner/farmers"
            />
          </>
        )}
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Offtake by crop</h2>
            <Button variant="ghost" onClick={() => navigate('/partner/batches')}>Batches</Button>
          </div>
          <TonnageBars rows={charts.byCrop} empty="Nothing has been received yet." />

          <div className="mt-6 border-t border-slate-100 pt-4">
            <h3 className="text-base font-semibold text-ink">Offtake by state</h3>
            <p className="text-meta text-slate-500">Where the produce is coming from, for logistics.</p>
            <TonnageBars rows={charts.byState} empty="Nothing has been received yet." />
          </div>
        </Card>

        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Harvest forecast</h2>
            <span className="text-meta text-slate-500">Next 60 days</span>
          </div>
          {/*
            NOT A SATELLITE PRODUCT.

            Heabron asked for this "based on heabron satellite + planting
            date". The platform has satellite IMAGERY — a picture of a farm
            — and no crop analytics, so a tonnage attributed to satellite
            analysis would be invented. These are the expected harvest dates
            and expected yields that agents recorded, and the card says so,
            because a processor books trucks and warehouse space on it.
          */}
          <p className="mt-1 text-meta text-slate-500">
            From the harvest dates and expected yields recorded on released farmers&rsquo;
            production records.
          </p>
          {!forecast.length ? (
            <p className="py-8 text-center text-base text-slate-500">
              No harvests are recorded as due in the next 60 days.
            </p>
          ) : (
            <ul className="mt-4 space-y-2">
              {forecast.map((r) => (
                <li
                  key={`${r.crop}-${r.state}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-xl border border-whisper bg-bone/40 px-3 py-2"
                >
                  <span className="text-base font-medium text-ink">
                    {humanize(r.crop)} · {r.state}
                  </span>
                  <span className="text-base tabular text-ink">
                    <span className="font-semibold">{formatNumber(r.tonnes)} t</span>
                    <span className="text-meta text-slate-500">
                      {' '}· {formatNumber(r.farmers)} farmer{r.farmers === 1 ? '' : 's'} · from{' '}
                      {formatDate(r.from)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-2">
        <Card>
          <h2 className="text-lead font-semibold text-ink">Quality trend</h2>
          <p className="mt-1 text-meta text-slate-500">
            Average grade of what arrived, by month. 4 is an A, 1 is a D.
          </p>
          {qualityTrend.length < 2 ? (
            <p className="py-8 text-center text-base text-slate-500">
              {qualityTrend.length === 1
                ? 'One month of graded intake so far — a trend needs two.'
                : 'No intake has been graded yet.'}
            </p>
          ) : (
            <div className="mt-3 h-[180px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={qualityTrend} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  {/* 1 to 4 fixed: the grades are the scale, and an
                      auto-fitted axis would make a drift from B to B-minus
                      look like a collapse. */}
                  <YAxis domain={[1, 4]} ticks={[1, 2, 3, 4]} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  <Tooltip
                    formatter={(v) => [`${v} points`, 'Average grade']}
                    contentStyle={{ fontSize: 12, borderRadius: 10, border: '1px solid #E4E7E5' }}
                  />
                  <Line type="monotone" dataKey="points" stroke="#2C6B47" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card>
          <h2 className="text-lead font-semibold text-ink">Price trend</h2>
          <p className="mt-1 text-meta text-slate-500">
            What you paid per kg, by month, weighted by weight — so one small load at an odd
            price does not move the line.
          </p>
          {priceTrend.length < 2 ? (
            <p className="py-8 text-center text-base text-slate-500">
              {priceTrend.length === 1
                ? 'One month of priced intake so far — a trend needs two.'
                : 'No intake has been priced yet.'}
            </p>
          ) : (
            <div className="mt-3 h-[180px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={priceTrend} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  <YAxis domain={['dataMin - 10', 'dataMax + 10']} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  <Tooltip
                    formatter={(v) => [formatNaira(v), 'Per kg']}
                    contentStyle={{ fontSize: 12, borderRadius: 10, border: '1px solid #E4E7E5' }}
                  />
                  <Line type="monotone" dataKey="pricePerKg" stroke="#2C6B47" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/*
        The order book, and the three records that read off it. The review
        asked for four tables; the fourth — harvest ready — is the forecast
        card above, which is the same question asked forward in time.
      */}
      <div className="mt-5 grid items-start gap-5 xl:grid-cols-2">
        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Open purchase orders</h2>
            <Button variant="ghost" onClick={() => navigate('/partner/lpos')}>
              All orders
            </Button>
          </div>
          <p className="mt-1 text-meta text-slate-500">
            {orders.open > 0
              ? `${formatNumber(orders.committedTonnes ?? 0)} t committed · ${formatNaira(
                  orders.outstanding ?? 0
                )} still owed`
              : 'Nothing committed at the moment.'}
          </p>
          <MiniTable
            rows={lpoRows}
            empty="No open purchase order. Write one to commit to a quantity and a price."
            head={['Order', 'Supplier', 'Ordered', 'In', 'Owed']}
            row={(r) => [
              <span key="n" className="whitespace-nowrap">
                <Code value={r.lpoNo} />
                <span className="ml-2 text-meta text-slate-500">{humanize(r.status || '')}</span>
              </span>,
              <span key="s" className="block min-w-0 truncate">
                {r.supplier || 'Unknown'}
                {r.crop && <span className="block text-meta text-slate-500">{humanize(r.crop)}</span>}
              </span>,
              <span key="q" className="whitespace-nowrap tabular">{formatNumber(r.quantityKg)} kg</span>,
              <span key="c" className="whitespace-nowrap tabular">
                {r.collectedKg > 0 ? `${formatNumber(r.collectedKg)} kg` : '—'}
              </span>,
              r.atRisk > 0 ? (
                // An advance with nothing delivered against it. Called out,
                // because it is the figure the next order decision rests on.
                <span key="o" className="whitespace-nowrap tabular font-medium text-rust-700">
                  {formatNaira(r.atRisk)} out
                </span>
              ) : (
                <span key="o" className="whitespace-nowrap tabular">{formatNaira(r.outstanding)}</span>
              ),
            ]}
            alignRight={[2, 3, 4]}
          />
        </Card>

        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Payments and advances</h2>
            <Button variant="ghost" onClick={() => navigate('/partner/lpos')}>
              Record one
            </Button>
          </div>
          <p className="mt-1 text-meta text-slate-500">
            {Number(orders.atRisk) > 0
              ? `${formatNaira(orders.atRisk)} advanced against crop that has not arrived.`
              : 'No advance is outstanding against undelivered crop.'}
          </p>
          <MiniTable
            rows={paymentRows}
            empty="Nothing has been paid against an order yet."
            head={['Payment', 'Supplier', 'Kind', 'Amount']}
            row={(p) => [
              <span key="n" className="whitespace-nowrap">
                <Code value={p.paymentNo} />
                {p.lpoNo && <span className="block text-meta text-slate-500">{p.lpoNo}</span>}
              </span>,
              <span key="s" className="block min-w-0 truncate">
                {p.supplier || 'Unknown'}
                <span className="block text-meta text-slate-500">{formatDate(p.paidAt)}</span>
              </span>,
              <span key="k" className={p.kind === 'advance' ? 'text-rust-700' : 'text-slate-700'}>
                {humanize(p.kind || '')}
              </span>,
              <span key="a" className="whitespace-nowrap tabular">{formatNaira(p.amount)}</span>,
            ]}
            alignRight={[3]}
          />
        </Card>
      </div>

      <Card className="mt-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lead font-semibold text-ink">Recent collections</h2>
          <Button variant="ghost" onClick={() => navigate('/partner/intake')}>
            Intake
          </Button>
        </div>
        <p className="mt-1 text-meta text-slate-500">What came across the weighbridge, newest first.</p>
        <MiniTable
          rows={collectionRows}
          empty="Nothing has been received yet."
          head={['Supplier', 'Crop', 'When', 'Net', 'Value']}
          row={(c) => [
            <span key="s" className="block min-w-0 truncate">{c.supplier || 'Unknown'}</span>,
            <span key="c">
              {c.crop ? humanize(c.crop) : '—'}
              {c.grade && <span className="text-meta text-slate-500"> · {c.grade}</span>}
            </span>,
            <span key="w" className="whitespace-nowrap text-slate-600">{formatDate(c.receivedAt)}</span>,
            <span key="n" className="whitespace-nowrap tabular">{formatNumber(c.netKg)} kg</span>,
            <span key="v" className="whitespace-nowrap tabular">{formatNaira(c.amount)}</span>,
          ]}
          alignRight={[3, 4]}
        />
      </Card>

      <p className="mt-4 text-meta text-slate-500">
        {formatNumber(totals.farmersVisible || 0)} farmers and{' '}
        {formatNumber(totals.cooperativesVisible || 0)} cooperatives have been released to your
        organisation.
      </p>
    </>
  );
}

/**
 * A short read-only table for a dashboard card.
 *
 * Shared by the three order-book tables rather than written out three
 * times: they differ only in their columns, and three near-identical
 * copies is how one of them quietly stops matching the others.
 */
function MiniTable({ rows, head, row, empty, alignRight = [] }) {
  if (!rows?.length) {
    return <p className="py-8 text-center text-base text-slate-500">{empty}</p>;
  }
  return (
    <div className="-mx-1 mt-3 overflow-x-auto">
      <table className="w-full text-base">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} className={alignRight.includes(i) ? 't-head text-right' : 't-head'}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={r.id || ri} className="t-row">
              {row(r).map((cell, i) => (
                <td key={i} className={alignRight.includes(i) ? 't-cell text-right' : 't-cell'}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Tonnes and value per row, as a proportional bar. */
function TonnageBars({ rows, empty }) {
  if (!rows?.length) return <p className="py-8 text-center text-base text-slate-500">{empty}</p>;
  const max = Math.max(...rows.map((r) => Number(r.kg) || 0), 1);
  return (
    <ul className="mt-4 space-y-3">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-base text-ink">{humanize(r.label)}</span>
            <span className="shrink-0 text-base tabular text-ink">
              <span className="font-medium">{formatNumber(r.tonnes)} t</span>
              <span className="text-meta text-slate-500"> · {formatNaira(r.value)}</span>
            </span>
          </div>
          <div className="mt-1 h-2 w-full overflow-hidden rounded-sm bg-slate-100">
            <span
              className="block h-full rounded-sm bg-forest-500"
              style={{ width: `${Math.max(2, ((Number(r.kg) || 0) / max) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ════════════════════════════════════════════════════════ lending ══ */

function LendingBook({ data, isLoading, navigate, totals }) {
  const money = data?.money || {};

  const grades = ['A', 'B', 'C', 'D'].map((grade) => ({
    grade,
    count: Number(data?.riskDistribution?.[grade]) || 0,
  }));
  const financed = grades.reduce((sum, g) => sum + g.count, 0);
  const atRisk = grades[2].count + grades[3].count;

  const visible = Number(totals.farmersVisible || 0) + Number(totals.cooperativesVisible || 0);
  const pending = Number(totals.requestsPending || 0);

  return (
    <>
      {/* The decision that is waiting. */}
      {!isLoading && pending > 0 && (
        <button
          type="button"
          onClick={() => navigate('/partner/financing')}
          className="card card-pad mb-5 flex w-full items-baseline gap-3 border-amber-300 bg-amber-50 text-left transition-colors hover:border-amber-400"
        >
          <span className="text-figure font-semibold tabular text-ink">{pending}</span>
          <span>
            <span className="block text-base font-medium text-ink">
              financing application{pending === 1 ? '' : 's'} waiting on your decision
            </span>
            <span className="block text-meta text-slate-600">
              Heabron forwarded {pending === 1 ? 'it' : 'them'} to your organisation.
            </span>
          </span>
        </button>
      )}

      {/* How big the book is. */}
      <div className="mb-5 grid grid-cols-2 gap-2 lg:grid-cols-4">
        {isLoading ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)
        ) : (
          <>
            <MetricCard
              label="Outstanding"
              value={formatNaira(money.totalOutstanding ?? 0)}
              sub="Lent and not yet repaid"
              to="/partner/portfolio"
            />
            <MetricCard
              label="Repaid"
              value={formatNaira(money.totalRepaid ?? 0)}
              sub={`${formatScore(money.repaymentRate ?? 0)}% of what you lent`}
              to="/partner/portfolio"
            />
            <MetricCard
              label="Cooperatives financed"
              value={formatNumber(financed)}
              sub={atRisk > 0 ? `${atRisk} at grade C or below` : 'None below grade B'}
              to="/partner/watchlist"
            />
            <MetricCard
              label="Records you can see"
              value={formatNumber(visible)}
              sub={`${formatNumber(totals.farmersVisible || 0)} farmers, ${formatNumber(
                totals.cooperativesVisible || 0
              )} cooperatives`}
              to="/partner/farmers"
            />
          </>
        )}
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        {/* Who you have lent to. */}
        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Your borrowers by grade</h2>
            <Button variant="ghost" onClick={() => navigate('/partner/watchlist')}>
              Watchlist
            </Button>
          </div>

          {financed === 0 ? (
            <p className="py-10 text-center text-base text-slate-500">
              You have not financed a cooperative yet.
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
                      style={{ width: `${(g.count / financed) * 100}%` }}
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

        {/* Where the money went. */}
        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Lending</h2>
            <Button variant="ghost" onClick={() => navigate('/partner/portfolio')}>
              Portfolio
            </Button>
          </div>
          <dl className="mt-4 space-y-2.5">
            {[
              ['Approved', formatNaira(money.totalLoaned ?? 0)],
              ['Repaid', formatNaira(money.totalRepaid ?? 0)],
              ['Outstanding', formatNaira(money.totalOutstanding ?? 0)],
              ['Applications approved', formatNumber(totals.requestsApproved ?? 0)],
              ['Applications declined', formatNumber(totals.requestsRejected ?? 0)],
            ].map(([label, value]) => (
              <div
                key={label}
                className="flex items-baseline justify-between gap-3 border-b border-slate-100 pb-2.5 last:border-0 last:pb-0"
              >
                <dt className="text-base text-slate-600">{label}</dt>
                <dd className="text-base font-medium tabular text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </>
  );
}

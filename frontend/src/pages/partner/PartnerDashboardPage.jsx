import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import api from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, MetricCard, Skeleton } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { orgRoleCan } from '@/lib/brand';
import { formatNaira, formatNumber, formatScore } from '@/lib/utils';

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
  const isInsurance = data?.kind === 'insurance';

  return (
    <>
      <PageHeader
        title={partner?.organizationName || 'Dashboard'}
        description={
          isInsurance
            ? 'Your cover on Heabron farmers, and how the book is performing.'
            : 'What is waiting on you, and how the book is performing.'
        }
        actions={
          isInsurance ? (
            <Button onClick={() => navigate('/partner/claims')}>Review claims</Button>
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

      {isInsurance ? (
        <InsuranceBook data={data} isLoading={isLoading} navigate={navigate} totals={totals} />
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

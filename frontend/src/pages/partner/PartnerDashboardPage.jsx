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
 * Two things changed under this page and it had not caught up with either.
 *
 * It led with "Cooperatives · 37" and "Farmers · 1,248" captioned "On the
 * CoopScore network" — the platform's own totals, shown to an institution
 * that had been granted forty records. Those are gone. The counts now say
 * how many records this organisation can actually open, which is both true
 * and the number a credit officer needs before deciding whether to ask for
 * more.
 *
 * And it opened with "Welcome, Grace" over a sentence describing the portal.
 * Someone who signs in every morning does not need to be told where they
 * are; they need the decisions that are waiting and what the book is doing.
 */
const GRADE_FILL = { A: 'bg-forest-600', B: 'bg-forest-400', C: 'bg-amber-400', D: 'bg-rust-400' };

export default function PartnerDashboardPage() {
  const navigate = useNavigate();
  const { partner } = useAuth();

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['partner-dashboard'],
    queryFn: () => api.get('/partner/dashboard'),
  });

  const totals = data?.totals || {};
  const money = data?.money || {};
  const mayAsk = orgRoleCan(partner?.orgRole, 'requestData');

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
      <PageHeader
        title={partner?.organizationName || 'Dashboard'}
        description="What is waiting on you, and how the book is performing."
        actions={
          <Button onClick={() => navigate('/partner/financing')}>Review applications</Button>
        }
      />

      {isError && (
        <p className="mb-5 rounded-md border border-rust-200 bg-rust-50 px-4 py-3 text-base text-rust-700">
          Could not load your dashboard{error?.message ? `: ${error.message}` : ''}. The figures
          below are unavailable, not zero.
        </p>
      )}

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

      {/* The way to get more records, for the people who may ask. */}
      {!isLoading && visible === 0 && (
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

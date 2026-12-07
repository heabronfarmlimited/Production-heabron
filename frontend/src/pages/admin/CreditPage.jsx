import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Users, Sprout, RefreshCw, TriangleAlert, CircleCheck } from 'lucide-react';
import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, Code, TierPill, EmptyState } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { GradeFilter } from '@/components/ui/FilterBar';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { initials, formatNumber, formatScore } from '@/lib/utils';

const PAGE_SIZE = 20;

export default function CreditPage() {
  const [tab, setTab] = useState('cooperatives');
  const [tier, setTier] = useState('');
  const [page, setPage] = useState(1);
  const navigate = useNavigate();

  return (
    <>
      <PageHeader
        title="Credit Scoring"
        description="Cooperative and farmer credit scores. The model in force is shown below."
      />

      <ScoringModel />

      <div className="flex items-center justify-between mb-4">
        <div className="flex gap-2">
          <button type="button"
            onClick={() => { setTab('cooperatives'); setPage(1); }}
            className={`px-4 py-1.5 rounded-full text-sm font-medium transition ${tab === 'cooperatives' ? 'bg-forest-500 text-white' : 'bg-white border border-whisper text-smoke hover:text-ink'}`}
          >
            <Users className="size-3.5 inline mr-1.5 -mt-0.5" /> Cooperatives
          </button>
          <button type="button"
            onClick={() => { setTab('farmers'); setPage(1); }}
            className={`px-4 py-1.5 rounded-full text-sm font-medium transition ${tab === 'farmers' ? 'bg-forest-500 text-white' : 'bg-white border border-whisper text-smoke hover:text-ink'}`}
          >
            <Sprout className="size-3.5 inline mr-1.5 -mt-0.5" /> Farmers
          </button>
        </div>
        {/* Grade values are the uppercase enum A–D the validator accepts. */}
        <GradeFilter value={tier} onChange={(e) => { setTier(e.target.value); setPage(1); }} />
      </div>

      {tab === 'cooperatives'
        ? <CoopScores tier={tier} page={page} setPage={setPage} onOpen={(id) => navigate(`/admin/credit/cooperatives/${id}`)} />
        : <FarmerScores tier={tier} page={page} setPage={setPage} onOpen={(id) => navigate(`/admin/credit/farmers/${id}`)} />}
    </>
  );
}

function CoopScores({ tier, page, setPage, onOpen }) {
  // FIXED — api.raw bypass replaced with the list helper (keeps `meta`).
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['credit-coops', { tier, page }],
    queryFn: () => api.list('/admin/credit/cooperatives', { params: { tier, page, pageSize: PAGE_SIZE } }),
  });

  const columns = [
    {
      key: 'name',
      label: 'Cooperative',
      render: (r) => (
        <div className="flex items-center gap-3">
          <div className="size-9 rounded-lg bg-forest-100 text-forest-700 text-xs font-bold flex items-center justify-center">
            {initials(r.cooperatives?.name)}
          </div>
          <div>
            <p className="font-medium text-ink">{r.cooperatives?.name}</p>
            {/* The cooperative's public ID — CP-OY-0007. Scores get quoted
                between Heabron and a lender, and a name is not a reference. */}
            {r.cooperatives?.public_id && <Code value={r.cooperatives.public_id} className="text-xs" />}
            <p className="text-xs text-smoke">{[r.cooperatives?.lga, r.cooperatives?.state].filter(Boolean).join(', ')}</p>
          </div>
        </div>
      ),
    },
    { key: 'members', label: 'Farmers', align: 'right', render: (r) => formatNumber(r.total_farmers) },
    { key: 'scored', label: 'Scored', align: 'right', render: (r) => formatNumber(r.scored_farmers) },
    {
      key: 'tiers',
      label: 'Tier mix',
      render: (r) => (
        <div className="flex items-center gap-1 text-[10px] font-medium">
          {/* Counts are integers that default to 0 server-side, but a legacy row
              can still be null — render 0 rather than a blank cell. */}
          <span className="px-1.5 py-0.5 rounded bg-forest-50 text-forest-700">A {r.tier_a_count ?? 0}</span>
          <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">B {r.tier_b_count ?? 0}</span>
          <span className="px-1.5 py-0.5 rounded bg-harvest-50 text-harvest-700">C {r.tier_c_count ?? 0}</span>
          <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700">D {r.tier_d_count ?? 0}</span>
        </div>
      ),
    },
    {
      key: 'score',
      label: 'Avg Score',
      align: 'right',
      // FIXED — printed a literal "NaN" whenever average_score was null.
      render: (r) => (
        <div className="flex items-center justify-end gap-2">
          <span className="tabular text-lead font-semibold">{formatScore(r.average_score)}</span>
          <TierPill tier={r.cooperative_tier} />
        </div>
      ),
    },
  ];
  return (
    <>
      {isError && (
        <Card padded className="mb-4 border-red-200 bg-red-50/60">
          <p className="text-sm text-red-700">Could not load cooperative scores{error?.message ? `: ${error.message}` : ''}.</p>
        </Card>
      )}
      <DataTable
        loading={isLoading}
        columns={columns}
        rows={data?.data}
        onRowClick={(r) => onOpen(r.cooperative_id)}
        empty={<EmptyState title={tier ? `No Tier ${tier} cooperatives` : 'No scored cooperatives'} description="Scores appear once a cooperative has scored members." />}
      />
      <Pagination page={page} pageSize={data?.meta?.pageSize || PAGE_SIZE} total={data?.meta?.total || 0} onPageChange={setPage} />
    </>
  );
}

function FarmerScores({ tier, page, setPage, onOpen }) {
  // FIXED — api.raw bypass replaced with the list helper (keeps `meta`).
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['credit-farmers', { tier, page }],
    queryFn: () => api.list('/admin/credit/farmers', { params: { tier, page, pageSize: PAGE_SIZE } }),
  });

  const columns = [
    { key: 'name', label: 'Farmer', render: (r) => (
      <div>
        <p className="font-medium text-ink">{r.farmers?.full_name || 'Unknown farmer'}</p>
        {r.farmers?.public_id && <Code value={r.farmers.public_id} className="text-xs" />}
        <p className="text-xs text-smoke">{r.farmers?.cooperatives?.name || '—'}</p>
      </div>
    ) },
    // FIXED — Number(null).toFixed(1) rendered "NaN" on these three columns.
    { key: 'prod', label: 'Production', align: 'right', render: (r) => <span className="tabular">{formatScore(r.production_score)}</span> },
    { key: 'rep', label: 'Repayment', align: 'right', render: (r) => <span className="tabular">{formatScore(r.repayment_score)}</span> },
    { key: 'cycle', label: 'Cycle', render: (r) => r.is_first_cycle ? <span className="pill-neutral">1st cycle</span> : <span className="text-smoke">#{r.cycle_count ?? 0}</span> },
    {
      key: 'score',
      label: 'Final',
      align: 'right',
      render: (r) => (
        <div className="flex items-center justify-end gap-2">
          <span className="tabular text-lead font-semibold">{formatScore(r.final_credit_score)}</span>
          <TierPill tier={r.credit_tier} />
        </div>
      ),
    },
  ];
  return (
    <>
      {isError && (
        <Card padded className="mb-4 border-red-200 bg-red-50/60">
          <p className="text-sm text-red-700">Could not load farmer scores{error?.message ? `: ${error.message}` : ''}.</p>
        </Card>
      )}
      <DataTable
        loading={isLoading}
        columns={columns}
        rows={data?.data}
        onRowClick={(r) => onOpen(r.farmer_id)}
        empty={<EmptyState title={tier ? `No Tier ${tier} farmers` : 'No scored farmers'} description="A farmer is scored after their first verified yield or repayment." />}
      />
      <Pagination page={page} pageSize={data?.meta?.pageSize || PAGE_SIZE} total={data?.meta?.total || 0} onPageChange={setPage} />
    </>
  );
}

/**
 * The model in force, and whether the stored scores were produced by it.
 *
 * This card exists because of a specific failure: the model moved from
 * v2.1 (Production 60 / Repayment 40) to v3.0 ((Production + Repayment)
 * / 2), and every screen carried on showing v2.1 numbers. Nothing
 * re-scores every farmer on its own — scores are recalculated one at a
 * time, when a delivery or a loan event happens — so farmers with no
 * activity since kept the old number indefinitely.
 *
 * From the outside that is indistinguishable from the formula never
 * having been changed, which is how it was reported. So the formula and
 * the staleness are shown together: the arithmetic in force, and how
 * many stored scores predate it.
 */
function ScoringModel() {
  const qc = useQueryClient();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['credit-model'],
    queryFn: () => api.get('/admin/credit/model'),
  });

  if (isLoading || !data) return null;

  const stale = (data.farmersStale || 0) + (data.cooperativesStale || 0);

  /*
   * Re-scoring runs as repeated bounded calls, not one long request: the
   * API deliberately returns after a slice so a serverless timeout cannot
   * kill the job half-finished. The loop below is the other half of that
   * design.
   *
   * It stops on `done`, on `stalled` (a whole batch failed, so nothing
   * will ever advance) and on a hard cap, so a bug on either side cannot
   * leave the browser hammering the API for ever.
   */
  const runAll = async () => {
    setRunning(true);
    let totalDone = 0;
    let failedTotal = 0;
    try {
      for (let i = 0; i < 400; i += 1) {
         
        const out = await api.post('/admin/credit/model/recalculate-farmers');
        totalDone += out.processed || 0;
        failedTotal += out.failed || 0;
        setProgress({ done: totalDone, remaining: out.remaining, failed: failedTotal });
        if (out.stalled) {
          toast.error(
            `Stopped: ${out.failed} farmers could not be scored and nothing advanced.`,
          );
          break;
        }
        if (out.done) break;
      }

      for (let i = 0; i < 100; i += 1) {
         
        const out = await api.post('/admin/credit/model/recalculate-cooperatives');
        if (out.stalled || out.done) break;
      }

      await qc.invalidateQueries({ queryKey: ['credit-model'] });
      await qc.invalidateQueries({ queryKey: ['admin-credit-cooperatives'] });
      await qc.invalidateQueries({ queryKey: ['admin-credit-farmers'] });
      if (failedTotal === 0) {
        toast.success(`Re-scored ${formatNumber(totalDone)} farmers on ${data.modelVersion}.`);
      } else {
        toast.success(
          `Re-scored ${formatNumber(totalDone)} farmers. ${formatNumber(failedTotal)} could not be scored.`,
        );
      }
    } catch (err) {
      toast.error(err?.message || 'Re-scoring stopped early. Press it again to resume.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <Card padded className="mb-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-lead font-semibold text-ink">Scoring model {data.modelVersion}</h2>
            {stale === 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-forest-50 px-2 py-0.5 text-meta font-medium text-forest-700">
                <CircleCheck className="size-3.5" /> All scores current
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-meta font-medium text-amber-800">
                <TriangleAlert className="size-3.5" /> {formatNumber(stale)} on an older model
              </span>
            )}
          </div>

          <dl className="mt-3 grid max-w-2xl gap-x-6 gap-y-1.5 text-base sm:grid-cols-[auto,1fr]">
            <dt className="text-slate-600">Final score</dt>
            <dd className="text-ink">{data.formula?.final}</dd>
            <dt className="text-slate-600">Production</dt>
            <dd className="text-ink">{data.formula?.production}</dd>
            <dt className="text-slate-600">Repayment</dt>
            <dd className="text-ink">{data.formula?.repayment}</dd>
            <dt className="text-slate-600">First cycle</dt>
            <dd className="text-ink">{data.formula?.firstCycle}</dd>
            <dt className="text-slate-600">Grades</dt>
            <dd className="text-ink">
              {data.formula?.tiers
                && `A ${data.formula.tiers.A}+ · B ${data.formula.tiers.B}–${data.formula.tiers.A - 1} · C ${data.formula.tiers.C}–${data.formula.tiers.B - 1} · D below ${data.formula.tiers.C}`}
            </dd>
          </dl>
        </div>

        {stale > 0 && (
          <div className="shrink-0 text-right">
            <Button onClick={runAll} loading={running}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Re-score all
            </Button>
            {progress && running && (
              <p className="mt-2 text-meta tabular-nums text-slate-500">
                {formatNumber(progress.done)} done · {formatNumber(progress.remaining)} left
              </p>
            )}
          </div>
        )}
      </div>

      {stale > 0 && !running && (
        <p className="mt-4 max-w-prose border-l-2 border-amber-400 bg-amber-50 py-2 pl-3 text-base text-ink">
          {formatNumber(data.farmersStale)} farmers still carry a score produced by an
          earlier model. The formula above is what the platform computes today —
          those stored numbers were not. Re-scoring applies it to everyone; it
          runs in batches and can be stopped and resumed.
        </p>
      )}
    </Card>
  );
}

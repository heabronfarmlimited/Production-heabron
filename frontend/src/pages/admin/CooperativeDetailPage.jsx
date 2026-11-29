import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation } from '@tanstack/react-query';
import { ArrowLeft, RefreshCw, MapPin, Users, Phone } from 'lucide-react';
import api from '@/lib/api';
import { Card, Code, MetricCard, TierPill, Skeleton, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/PageHeader';
import { ExportButton } from '@/components/shared/ExportButton';
import { LineChart, Line, ResponsiveContainer, XAxis, YAxis, Tooltip } from 'recharts';
import { asRows, formatDate, formatNaira, formatNumber, formatScore } from '@/lib/utils';
import toast from 'react-hot-toast';

export default function CooperativeDetailPage() {
  const { cooperativeId } = useParams();
  const navigate = useNavigate();

  const { data: report, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-coop-report', cooperativeId],
    queryFn: () => api.get(`/admin/credit/cooperatives/${cooperativeId}/report`),
  });

  const recalc = useMutation({
    mutationFn: () => api.post(`/admin/credit/cooperatives/${cooperativeId}/recalculate`),
    onSuccess: () => { toast.success('Aggregate score recalculated'); refetch(); },
  });

  if (isLoading) return <Skeleton className="h-64" />;
  // FIXED — a load failure and a missing cooperative rendered the same bare
  // "not found" card with no way back.
  if (isError || !report?.cooperative) {
    return (
      <Card padded>
        <p className="py-10 text-center text-smoke">
          {isError
            ? `Could not load this cooperative${error?.message ? `: ${error.message}` : ''}.`
            : 'This cooperative no longer exists.'}
        </p>
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => navigate('/admin/cooperatives')}>Back to cooperatives</Button>
        </div>
      </Card>
    );
  }

  const c = report.cooperative;
  const s = report.score;
  // Only keep points that are actually numeric — a null final_score produced a
  // NaN datum that silently broke the whole recharts line.
  const members = Array.isArray(report.members) ? report.members : [];
  const trend = (Array.isArray(report.scoreTrend) ? report.scoreTrend : [])
    .map((h, i) => ({ idx: i + 1, score: Number(h.final_score) }))
    .filter((p) => Number.isFinite(p.score));

  return (
    <>
      <button type="button" onClick={() => navigate(-1)} className="mb-4 inline-flex items-center gap-2 text-sm text-smoke hover:text-ink">
        <ArrowLeft className="size-4" /> Back
      </button>

      <PageHeader
        title={c.name || 'Cooperative'}
        description={[c.public_id, [c.lga, c.state].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}
        actions={
          <>
            <ExportButton
              url={`/admin/exports/cooperative/${cooperativeId}`}
              kind="cooperative"
              label={c.name}
              title={`Cooperative export — ${c.name || cooperativeId}`}
            />
            <Button onClick={() => recalc.mutate()} loading={recalc.isPending}>
              <RefreshCw className="size-4" /> Recalculate average
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        {/* FIXED — `s.average_score.toFixed(1)` threw when Postgres returned
            the NUMERIC as a string, and printed nothing when the score was 0. */}
        <MetricCard label="Average score" value={formatScore(s?.average_score)} sub={s?.cooperative_tier ? `Tier ${s.cooperative_tier}` : 'Unscored'} tone="primary" />
        <MetricCard label="Total members" value={formatNumber(s?.total_farmers || c.total_members || 0)} icon={Users} />
        <MetricCard label="Scored" value={formatNumber(s?.scored_farmers || 0)} />
        <MetricCard label="Grade D members" value={formatNumber(s?.tier_d_count || 0)} sub="Lowest grade" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
        <Card>
          <p className="section-title mb-1">Member distribution</p>
          <h3 className="text-lead font-semibold mb-5">By tier</h3>
          <div className="space-y-3">
            {['A','B','C','D'].map((t) => (
              <div key={t} className="flex items-center justify-between">
                <TierPill tier={t} />
                <span className="tabular font-semibold text-lg">{formatNumber(s?.[`tier_${t.toLowerCase()}_count`] || 0)}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <p className="section-title mb-1">Trend</p>
          <h3 className="text-lead font-semibold mb-5">Member score average</h3>
          {trend.length === 0 ? (
            <p className="text-sm text-smoke py-12 text-center">No score history yet.</p>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={trend}>
                <XAxis dataKey="idx" tick={{ fontSize: 11, fill: '#6B7370' }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#6B7370' }} axisLine={false} tickLine={false} />
                <Tooltip />
                <Line type="monotone" dataKey="score" stroke="#2C6B47" strokeWidth={2.5} dot={{ r: 3, fill: '#2C6B47' }} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </Card>
      </div>

      <Card padded className="mb-6">
        <p className="section-title mb-1">Profile</p>
        <h3 className="text-lead font-semibold mb-4">Cooperative details</h3>
        <dl className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
          <KV label="Leader" value={c.leader_name || '—'} />
          <KV label="Leader phone" value={c.leader_phone || '—'} icon={Phone} />
          <KV label="Registration #" value={c.registration_number || '—'} />
          <KV label="Crops" value={asRows(c.crops_supported).join(', ') || '—'} />
          {/*
            v2: the land total is DERIVED from the farms of linked farmers.
            `estimated_land_size` was an agent-entered figure nothing checked,
            and the API no longer returns it. The member coverage is shown
            with it, because a low total usually means farms are missing
            rather than that the cooperative is small.
          */}
          <KV
            label="Land (from farmer records)"
            value={
              c.land
                ? `${c.land.total_land_acres} acres · ${c.land.farm_count} farm${c.land.farm_count === 1 ? '' : 's'}`
                : '—'
            }
          />
          <KV
            label="Members with farms"
            value={
              c.land
                ? `${c.land.members_with_farms}${
                    c.land.members_without_farms > 0
                      ? ` · ${c.land.members_without_farms} missing a farm`
                      : ''
                  }`
                : '—'
            }
          />
          <KV label="Primary crop" value={c.primary_crop || '—'} />
          <KV label="Created" value={formatDate(c.created_at)} />
          <KV label="State" value={c.state || '—'} icon={MapPin} />
          <KV label="LGA" value={c.lga || '—'} />
          <KV label="Address" value={c.address || '—'} />
        </dl>
      </Card>

      <Card padded className="mb-6">
        <p className="section-title mb-1">Members</p>
        <h3 className="text-lead font-semibold mb-4">{formatNumber(members.length)} farmers</h3>
        {/* The message AND the table header both rendered for a cooperative
            with no members: "No farmers registered yet" sat directly above a
            bare Name / Tier / Score header with nothing under it. */}
        {members.length === 0 ? (
          <p className="text-sm text-smoke py-6 text-center">No farmers registered to this cooperative yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase text-smoke border-b border-whisper/60">
                <th className="py-2 pr-4">Farmer</th><th className="py-2 pr-4">Tier</th><th className="py-2 pr-4 text-right">Score</th>
              </tr></thead>
              <tbody>
                {members.map((m) => {
                  const score = Array.isArray(m.credit_scores) ? m.credit_scores[0] : m.credit_scores;
                  return (
                    <tr
                      key={m.id}
                      className="border-b border-whisper/40 last:border-0 cursor-pointer hover:bg-bone"
                      onClick={() => navigate(`/admin/farmers/${m.id}`)}
                    >
                      <td className="py-2 pr-4">
                        <p className="font-medium text-ink">{m.full_name}</p>
                        {/* The member's public ID, now that the report's
                            member query returns it. */}
                        {m.public_id && <Code value={m.public_id} className="text-xs" />}
                      </td>
                      <td className="py-2 pr-4"><TierPill tier={score?.credit_tier} /></td>
                      <td className="py-2 pr-4 tabular text-right">{formatScore(score?.final_credit_score)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card padded>
        <p className="section-title mb-1">Loans</p>
        <h3 className="text-lead font-semibold mb-4">Financing history</h3>
        {!Array.isArray(report.financingHistory) || report.financingHistory.length === 0 ? (
          <p className="text-sm text-smoke py-6 text-center">No financing history yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase text-smoke border-b border-whisper/60">
              <th className="py-2 pr-4">Date</th><th className="py-2 pr-4">Amount</th><th className="py-2 pr-4">Purpose</th><th className="py-2 pr-4">Status</th>
            </tr></thead>
            <tbody>
              {report.financingHistory.map((f) => (
                <tr key={f.id} className="border-b border-whisper/40 last:border-0">
                  <td className="py-2 pr-4">{formatDate(f.created_at)}</td>
                  <td className="py-2 pr-4 font-semibold">{formatNaira(f.loan_amount)}</td>
                  <td className="py-2 pr-4">{f.purpose || '—'}</td>
                  <td className="py-2 pr-4"><StatusPill status={f.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

function KV({ label, value, icon: Icon }) {
  return (
    <div>
      <p className="text-meta text-slate-500 mb-0.5 flex items-center gap-1">
        {Icon && <Icon className="size-3" />}{label}
      </p>
      <p className="font-medium text-ink">{value}</p>
    </div>
  );
}

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { MapPin } from 'lucide-react';
import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, TierPill, EmptyState, Code } from '@/components/ui/Card';
import { FilterBar, SearchField } from '@/components/ui/FilterBar';
import { Input } from '@/components/ui/Input';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { formatNumber, formatDate, formatScore } from '@/lib/utils';

const PAGE_SIZE = 20;

export default function CooperativesPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [state, setState] = useState('');
  const [page, setPage] = useState(1);

  // FIXED — bypassed apiClient via api.raw because `call()` dropped `meta`.
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin-cooperatives', { search, state, page }],
    queryFn: () => api.list('/admin/cooperatives', { params: { search, state, page, pageSize: PAGE_SIZE } }),
  });

  const columns = [
    {
      key: 'name',
      label: 'Cooperative',
      render: (r) => (
        <div>
          <p className="font-medium text-ink">{r.name}</p>
          <p className="truncate"><Code value={r.public_id} className="text-xs" /></p>
          <p className="text-xs text-smoke flex items-center gap-1.5">
            <MapPin className="size-3" /> {[r.lga, r.state].filter(Boolean).join(', ')}
          </p>
        </div>
      ),
    },
    { key: 'members', label: 'Members', align: 'right', render: (r) => formatNumber(r.total_members) },
    {
      key: 'crops',
      label: 'Crops',
      render: (r) => {
        const crops = Array.isArray(r.crops_supported) ? r.crops_supported.filter(Boolean) : [];
        if (crops.length === 0) return <span className="text-smoke">—</span>;
        return (
          <div className="flex flex-wrap gap-1">
            {crops.slice(0, 3).map((c) => (
              <span key={c} className="pill-neutral text-[10px] capitalize">{c}</span>
            ))}
            {crops.length > 3 && <span className="text-[10px] text-smoke">+{crops.length - 3}</span>}
          </div>
        );
      },
    },
    {
      key: 'score',
      label: 'Avg Score',
      align: 'right',
      render: (r) => {
        // FIXED — the embedded score comes back as an object or a 1-element
        // array depending on how PostgREST infers the relationship, so the
        // hard-coded `[0]` read undefined half the time. `Number(null)
        // .toFixed(1)` also printed "NaN" for unscored cooperatives.
        const cs = Array.isArray(r.cooperative_credit_scores)
          ? r.cooperative_credit_scores[0]
          : r.cooperative_credit_scores;
        const s = cs?.average_score ?? r.average_credit_score;
        const tier = cs?.cooperative_tier ?? r.cooperative_tier;
        return (
          <div className="flex items-center justify-end gap-2">
            <span className="tabular text-lead font-semibold">{formatScore(s)}</span>
            <TierPill tier={tier} />
          </div>
        );
      },
    },
    { key: 'created', label: 'Added', render: (r) => <span className="text-xs text-smoke">{formatDate(r.created_at)}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Cooperatives"
        description="Every cooperative onboarded into the platform — across all field agents."
      />

      <FilterBar>
        <SearchField
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          placeholder="Search cooperatives by name"
        />
        <Input
          placeholder="State"
          aria-label="Filter cooperatives by state"
          value={state}
          onChange={(e) => { setState(e.target.value); setPage(1); }}
          className="max-w-[12rem]"
        />
      </FilterBar>

      {/* FIXED — no error state: a failed request rendered as "no cooperatives". */}
      {isError && (
        <Card padded className="mb-4 border-red-200 bg-red-50/60">
          <p className="text-sm text-red-700">
            Could not load cooperatives{error?.message ? `: ${error.message}` : ''}.
          </p>
        </Card>
      )}

      <DataTable
        loading={isLoading}
        columns={columns}
        rows={data?.data}
        onRowClick={(r) => navigate(`/admin/credit/cooperatives/${r.id}`)}
        empty={
          <EmptyState
            title={search || state ? 'No cooperatives match these filters' : 'No cooperatives yet'}
            description={search || state ? 'Clear the search or state filter to see them all.' : 'Cooperatives appear here once field agents register them.'}
          />
        }
      />
      <Pagination page={page} pageSize={data?.meta?.pageSize || PAGE_SIZE} total={data?.meta?.total || 0} onPageChange={setPage} />
    </>
  );
}

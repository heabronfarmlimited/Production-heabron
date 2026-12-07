import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Code, EmptyState, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { formatDate, formatNumber, humanize } from '@/lib/utils';

/**
 * What has been asked for, and what came back.
 *
 * The decision reason is shown in full on the row rather than behind a
 * click: a partial approval or a request for more information is the
 * researcher's next action, and burying it makes the queue look like a
 * list of refusals with no explanation.
 */
export default function ResearcherRequestsPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);

  const { data, isLoading } = useQuery({
    queryKey: ['researcher-access-requests', page],
    queryFn: () => api.list('/researcher/access-requests', { params: { page, pageSize: 25 } }),
  });

  const withdraw = useMutation({
    mutationFn: (id) => api.patch(`/researcher/access-requests/${id}/withdraw`),
    onSuccess: () => {
      toast.success('Request withdrawn.');
      qc.invalidateQueries({ queryKey: ['researcher-access-requests'] });
    },
    onError: (e) => toast.error(e?.message || 'Could not withdraw it'),
  });

  const columns = [
    {
      key: 'request_no',
      label: 'Request',
      width: 160,
      render: (r) => (
        <div>
          <Code value={r.request_no} />
          <p className="mt-0.5 text-meta text-slate-500">{formatDate(r.created_at)}</p>
        </div>
      ),
    },
    {
      key: 'scope',
      label: 'Asked for',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate text-ink">
            {formatNumber(r.data_access_request_items?.length || 0)}{' '}
            {r.data_access_request_items?.length === 1 ? 'dataset' : 'datasets'}
            {r.research_projects?.title && ` · ${r.research_projects.title}`}
          </p>
          <p className="truncate text-meta text-slate-500">
            {r.states?.length ? r.states.join(', ') : 'No geographic limit'}
            {r.crops?.length ? ` · ${r.crops.join(', ')}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Decision',
      width: 260,
      render: (r) => (
        <div className="min-w-0">
          <StatusPill status={r.status} label={humanize(r.status)} />
          {r.decision_reason && (
            <p className="mt-1 text-meta text-slate-600">{r.decision_reason}</p>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      label: '',
      width: 120,
      render: (r) =>
        ['submitted', 'under_review', 'more_info'].includes(r.status) ? (
          <Button variant="ghost" onClick={() => withdraw.mutate(r.id)}>
            Withdraw
          </Button>
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        title="Data access requests"
        description="Submitting one is free. Heabron decides what is released, and may allow less than you asked for."
        actions={<Button onClick={() => navigate('/researcher/catalogue')}>Request access</Button>}
      />

      <DataTable
        columns={columns}
        rows={data?.data}
        loading={isLoading}
        caption="Data access requests"
        empty={
          <EmptyState
            title="Nothing requested yet"
            description="Find what you need in the catalogue, then ask for it."
            action={<Button onClick={() => navigate('/researcher/catalogue')}>Browse the catalogue</Button>}
          />
        }
      />
      <Pagination
        page={data?.meta?.page || page}
        pageSize={data?.meta?.pageSize || 25}
        total={data?.meta?.total || 0}
        onPageChange={setPage}
      />
    </>
  );
}

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Card, Code, EmptyState, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { formatNumber, relativeTime } from '@/lib/utils';
import { statusTabs } from '@/lib/statuses';

/**
 * Batches — intake grouped into what actually ships.
 *
 * WHAT THE DETAIL VIEW IS FOR
 *
 * Traceability. A buyer or an auditor asks whose maize is in BAT-0007, and
 * the answer has to be a list of cooperatives and farmers with the weight
 * each contributed — by public ID, because that is what appears on every
 * other document in the chain.
 *
 * The contribution figures come from the server, summed over the intake
 * notes assigned to the batch. The batch weight itself is maintained by the
 * database, so it cannot disagree with the notes it is made of.
 */

const PAGE_SIZE = 25;

const STATUS_FILTERS = statusTabs('processor_batch_status', [
  ['', 'All'],
  ['open', 'Open'],
  ['closed', 'Closed'],
  ['shipped', 'Shipped'],
]).map(([value, label]) => ({ value, label }));

const NEXT_MOVES = {
  open: [['closed', 'Close']],
  closed: [['shipped', 'Mark shipped'], ['open', 'Reopen']],
  shipped: [],
};

export default function PartnerBatchesPage() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [openBatchId, setOpenBatchId] = useState(null);
  const [form, setForm] = useState({ crop: '', season: '', notes: '' });

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['partner-batches', status, page],
    queryFn: () =>
      api.list('/partner/batches', {
        params: { status: status || undefined, page, pageSize: PAGE_SIZE },
      }),
  });

  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['partner-batch', openBatchId],
    queryFn: () => api.get(`/partner/batches/${openBatchId}`),
    enabled: Boolean(openBatchId),
  });

  const create = useMutation({
    mutationFn: (body) => api.post('/partner/batches', body),
    onSuccess: (b) => {
      qc.invalidateQueries({ queryKey: ['partner-batches'] });
      setCreating(false);
      setForm({ crop: '', season: '', notes: '' });
      toast.success(`Batch ${b?.batch_no || ''} opened`.trim());
    },
    onError: (e) => toast.error(e?.message || 'Could not open the batch'),
  });

  const move = useMutation({
    mutationFn: ({ id, next }) => api.patch(`/partner/batches/${id}`, { status: next }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['partner-batches'] });
      qc.invalidateQueries({ queryKey: ['partner-batch'] });
      toast.success('Batch updated');
    },
    onError: (e) => toast.error(e?.message || 'Could not update the batch'),
  });

  const rows = data?.data || [];
  const meta = data?.meta;

  return (
    <>
      <PageHeader
        title="Batches"
        description="Intake grouped into batches, traceable back to the farms it came from."
        actions={<Button onClick={() => setCreating(true)}>Open a batch</Button>}
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {STATUS_FILTERS.map((s) => (
          <button
            key={s.value}
            type="button"
            aria-pressed={status === s.value}
            onClick={() => { setStatus(s.value); setPage(1); }}
            className={`rounded-lg px-3 py-1.5 text-sm ${
              status === s.value ? 'bg-forest-500 text-white' : 'bg-white text-smoke hover:bg-bone'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {isError && (
        <Card padded className="mb-4 border-red-200 bg-red-50/60">
          <p className="text-sm text-red-700">
            Could not load your batches{error?.message ? `: ${error.message}` : ''}.
          </p>
        </Card>
      )}

      <DataTable
        loading={isLoading}
        empty={
          <EmptyState
            title="No batches yet"
            description="Open a batch, then assign intake to it as produce arrives."
          />
        }
        onRowClick={(r) => setOpenBatchId(r.id)}
        columns={[
          {
            key: 'batch_no',
            label: 'Batch',
            render: (r) => (
              <div className="min-w-0">
                <Code value={r.batch_no} className="text-xs" />
                <p className="truncate text-xs text-smoke">
                  {r.crop || '—'}{r.season ? ` · ${r.season}` : ''}
                </p>
              </div>
            ),
          },
          {
            key: 'total_net_kg',
            label: 'Net weight',
            align: 'right',
            render: (r) => <span className="font-semibold tabular">{formatNumber(r.total_net_kg)} kg</span>,
          },
          { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status} /> },
          { key: 'opened_at', label: 'Opened', render: (r) => relativeTime(r.opened_at) || '—' },
          {
            key: 'act',
            label: '',
            render: (r) => (
              <div className="flex justify-end gap-1">
                {(NEXT_MOVES[r.status] || []).map(([next, label]) => (
                  <Button
                    key={next}
                    variant="ghost"
                    loading={move.isPending && move.variables?.id === r.id}
                    onClick={(e) => {
                      // The row itself opens the detail drawer.
                      e.stopPropagation();
                      move.mutate({ id: r.id, next });
                    }}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            ),
          },
        ]}
        rows={rows}
      />
      <Pagination
        page={meta?.page || page}
        pageSize={meta?.pageSize || PAGE_SIZE}
        total={meta?.total || 0}
        onPageChange={setPage}
      />

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="Open a batch"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreating(false)}>Cancel</Button>
            <Button
              loading={create.isPending}
              onClick={() =>
                create.mutate({
                  crop: form.crop || undefined,
                  season: form.season || undefined,
                  notes: form.notes || undefined,
                })
              }
            >
              Open batch
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Crop">
              <Input value={form.crop} onChange={(e) => setForm((f) => ({ ...f, crop: e.target.value }))} placeholder="Maize" />
            </Field>
            <Field label="Season">
              <Input value={form.season} onChange={(e) => setForm((f) => ({ ...f, season: e.target.value }))} placeholder="2026 wet" />
            </Field>
          </div>
          <Field label="Notes">
            <Textarea rows={2} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={Boolean(openBatchId)}
        onClose={() => setOpenBatchId(null)}
        title={detail?.batch_no ? `Batch ${detail.batch_no}` : 'Batch'}
        description={
          detail
            ? `${formatNumber(detail.total_net_kg)} kg net from ${detail.sources?.length || 0} source${
                (detail.sources?.length || 0) === 1 ? '' : 's'
              }`
            : undefined
        }
        size="lg"
      >
        {detailLoading ? (
          <p className="py-8 text-center text-sm text-smoke">Loading…</p>
        ) : !detail ? (
          <p className="py-8 text-center text-sm text-smoke">Could not load this batch.</p>
        ) : (detail.sources || []).length === 0 ? (
          <EmptyState
            title="Nothing in this batch yet"
            description="Assign intake to it from the Intake page as produce arrives."
          />
        ) : (
          <div className="space-y-5">
            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">Who contributed</h3>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {detail.sources.map((s) => (
                  <li key={`${s.kind}-${s.publicId}`} className="flex items-center justify-between gap-3 p-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink">{s.name}</p>
                      <p className="text-xs text-smoke">
                        {s.publicId ? <Code value={s.publicId} className="text-xs" /> : s.kind}
                        {' · '}
                        {s.notes} intake note{s.notes === 1 ? '' : 's'}
                      </p>
                    </div>
                    <p className="shrink-0 font-semibold tabular text-ink">
                      {formatNumber(s.netKg)} kg
                    </p>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">Intake notes</h3>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {(detail.intake || []).map((n) => (
                  <li key={n.id} className="flex items-center justify-between gap-3 p-3">
                    <div className="min-w-0">
                      <Code value={n.intake_no} className="text-xs" />
                      <p className="truncate text-xs text-smoke">
                        {n.subject?.name || '—'} · {relativeTime(n.received_at)}
                      </p>
                    </div>
                    <p className="shrink-0 tabular text-ink">{formatNumber(n.net_weight_kg)} kg</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

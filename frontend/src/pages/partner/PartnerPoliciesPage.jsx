import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Card, Code, EmptyState, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input, Select, Textarea } from '@/components/ui/Input';
import { SubjectPicker, subjectToBody } from '@/components/partner/SubjectPicker';
import { formatNaira, relativeTime } from '@/lib/utils';
import { statusTabs } from '@/lib/statuses';

/**
 * Policies — the insurer's book, written over records Heabron disclosed.
 *
 * WHAT THIS PAGE DOES NOT DO
 *
 * Price anything. There is no premium calculator and no suggested rate.
 * Insurers price their own book, that pricing is regulated, and a number
 * this portal invented would either be ignored or, worse, trusted.
 *
 * A new policy is a quote. It only becomes cover when somebody says so,
 * because the difference between the two is a liability.
 */

const PAGE_SIZE = 25;

const STATUS_FILTERS = statusTabs('insurance_policy_status', [
  ['', 'All'],
  ['quoted', 'Quotes'],
  ['active', 'Active'],
  ['expired', 'Expired'],
  ['cancelled', 'Cancelled'],
  ['lapsed', 'Lapsed'],
]).map(([value, label]) => ({ value, label }));

const COVER_TYPES = [
  ['multi_peril', 'Multi-peril'],
  ['index', 'Index-based'],
  ['named_peril', 'Named peril'],
];

const EMPTY = {
  subject: null,
  coverType: 'multi_peril',
  crop: '',
  season: '',
  insuredAcres: '',
  sumInsured: '',
  premium: '',
  startDate: '',
  endDate: '',
  notes: '',
};

export default function PartnerPoliciesPage() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['partner-policies', status, search, page],
    queryFn: () =>
      api.list('/partner/policies', {
        params: { status: status || undefined, search: search || undefined, page, pageSize: PAGE_SIZE },
      }),
  });

  const create = useMutation({
    mutationFn: (body) => api.post('/partner/policies', body),
    onSuccess: (policy) => {
      qc.invalidateQueries({ queryKey: ['partner-policies'] });
      setOpen(false);
      setForm(EMPTY);
      // The policy number, at the moment it is created — it is what the
      // insurer writes on the paperwork and quotes to the insured.
      toast.success(`Policy ${policy?.policy_no || ''} saved`.trim());
    },
    onError: (e) => toast.error(e?.message || 'Could not save the policy'),
  });

  const activate = useMutation({
    mutationFn: ({ id, next }) => api.patch(`/partner/policies/${id}`, { status: next }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['partner-policies'] });
      toast.success('Policy updated');
    },
    onError: (e) => toast.error(e?.message || 'Could not update the policy'),
  });

  const rows = data?.data || [];
  const meta = data?.meta;

  const canSubmit =
    form.subject?.id && Number(form.sumInsured) >= 0 && Number(form.premium) >= 0 &&
    form.sumInsured !== '' && form.premium !== '';

  const submit = (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    create.mutate({
      ...subjectToBody(form.subject),
      coverType: form.coverType,
      crop: form.crop || undefined,
      season: form.season || undefined,
      insuredAcres: form.insuredAcres === '' ? undefined : Number(form.insuredAcres),
      sumInsured: Number(form.sumInsured),
      premium: Number(form.premium),
      startDate: form.startDate || undefined,
      endDate: form.endDate || undefined,
      notes: form.notes || undefined,
    });
  };

  return (
    <>
      <PageHeader
        title="Policies"
        description="Cover written over the farmers and cooperatives disclosed to your organisation."
        actions={<Button onClick={() => setOpen(true)}>Write a policy</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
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
        <Input
          className="ml-auto max-w-56"
          placeholder="Policy number"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
        />
      </div>

      {isError && (
        <Card padded className="mb-4 border-red-200 bg-red-50/60">
          <p className="text-sm text-red-700">
            Could not load your policies{error?.message ? `: ${error.message}` : ''}.
          </p>
        </Card>
      )}

      <DataTable
        loading={isLoading}
        empty={
          <EmptyState
            title={status ? `No ${status} policies` : 'No policies yet'}
            description="Write cover over a farmer or cooperative Heabron has disclosed to you."
          />
        }
        columns={[
          {
            key: 'policy_no',
            label: 'Policy',
            render: (r) => (
              <div className="min-w-0">
                <Code value={r.policy_no} className="text-xs" />
                <p className="truncate text-xs text-smoke">
                  {COVER_TYPES.find(([v]) => v === r.cover_type)?.[1] || r.cover_type}
                  {r.crop ? ` · ${r.crop}` : ''}
                  {r.season ? ` · ${r.season}` : ''}
                </p>
              </div>
            ),
          },
          {
            key: 'subject',
            label: 'Covers',
            render: (r) => (
              <div className="min-w-0">
                <p className="truncate font-medium text-ink">{r.subject?.name || '—'}</p>
                {r.subject?.publicId ? <Code value={r.subject.publicId} className="text-xs" /> : null}
              </div>
            ),
          },
          { key: 'sum_insured', label: 'Sum insured', align: 'right', render: (r) => formatNaira(r.sum_insured) },
          { key: 'premium', label: 'Premium', align: 'right', render: (r) => formatNaira(r.premium) },
          { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status} /> },
          { key: 'created_at', label: 'Written', render: (r) => relativeTime(r.created_at) || '—' },
          {
            key: 'act',
            label: '',
            render: (r) =>
              r.status === 'quoted' ? (
                <Button
                  variant="ghost"
                  loading={activate.isPending && activate.variables?.id === r.id}
                  onClick={() => activate.mutate({ id: r.id, next: 'active' })}
                >
                  Activate
                </Button>
              ) : null,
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
        open={open}
        onClose={() => setOpen(false)}
        title="Write a policy"
        description="Cover over a record Heabron has disclosed to your organisation."
        size="lg"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={submit} loading={create.isPending} disabled={!canSubmit}>
              Save as quote
            </Button>
          </div>
        }
      >
        <form onSubmit={submit} className="space-y-4">
          <SubjectPicker
            required
            value={form.subject}
            onChange={(s) => set('subject', s)}
            disabled={create.isPending}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Cover type">
              <Select value={form.coverType} onChange={(e) => set('coverType', e.target.value)}>
                {COVER_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </Field>
            <Field label="Crop">
              <Input value={form.crop} onChange={(e) => set('crop', e.target.value)} placeholder="Maize" />
            </Field>
            <Field label="Season">
              <Input value={form.season} onChange={(e) => set('season', e.target.value)} placeholder="2026 wet" />
            </Field>
            <Field label="Insured acres">
              <Input type="number" min="0" step="0.01" value={form.insuredAcres} onChange={(e) => set('insuredAcres', e.target.value)} />
            </Field>
            <Field label="Sum insured (₦)" required>
              <Input type="number" min="0" step="0.01" value={form.sumInsured} onChange={(e) => set('sumInsured', e.target.value)} />
            </Field>
            <Field label="Premium (₦)" required hint="Your own rate — the platform does not price cover.">
              <Input type="number" min="0" step="0.01" value={form.premium} onChange={(e) => set('premium', e.target.value)} />
            </Field>
            <Field label="Cover starts">
              <Input type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
            </Field>
            <Field label="Cover ends">
              <Input type="date" value={form.endDate} min={form.startDate || undefined} onChange={(e) => set('endDate', e.target.value)} />
            </Field>
          </div>

          <Field label="Notes">
            <Textarea rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </Field>
        </form>
      </Modal>
    </>
  );
}

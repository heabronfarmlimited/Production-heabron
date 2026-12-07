import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Card, Code, EmptyState, MetricCard, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input, Select, Textarea } from '@/components/ui/Input';
import { Tabs } from '@/components/ui/Tabs';
import { asRows, formatDate, formatDateTime, formatNaira, formatNumber, humanize } from '@/lib/utils';
import { statusTabs } from '@/lib/statuses';

/**
 * Heabron's side of the researcher portal.
 *
 * Four tabs in the order the work happens: who may use it, what they may
 * see, what the catalogue says, and what it all cost. Account approval
 * and dataset access are deliberately on different tabs — they are
 * different decisions on different evidence, and putting them in one
 * place would make "approve this academic" and "release production data
 * on forty thousand farmers" feel like the same click.
 */
const TABS = [
  { id: 'applications', label: 'Applications' },
  { id: 'access', label: 'Access requests' },
  { id: 'catalogue', label: 'Catalogue' },
  { id: 'billing', label: 'Queries and billing' },
];

export default function AdminResearchPage() {
  const [tab, setTab] = useState('applications');

  const { data: summary } = useQuery({
    queryKey: ['admin-research-summary'],
    queryFn: () => api.get('/admin/research/summary'),
  });

  return (
    <>
      <PageHeader
        title="Research"
        description="Researcher applications, dataset access, the catalogue and what has been sold."
      />

      <section className="mb-6 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Awaiting review"
          value={formatNumber(summary?.pendingApplications ?? 0)}
          tone={summary?.pendingApplications > 0 ? 'alert' : 'default'}
        />
        <MetricCard label="Live grants" value={formatNumber(summary?.grants?.active ?? 0)} />
        <MetricCard
          label="Records sold"
          value={formatNumber(summary?.recordsSold ?? 0)}
          sub="Each charged once"
        />
        <MetricCard label="Revenue" value={formatNaira(summary?.revenueNgn ?? 0)} />
      </section>

      <Tabs tabs={TABS} active={tab} onChange={setTab} />

      <div className="mt-5">
        {tab === 'applications' && <Applications />}
        {tab === 'access' && <AccessRequests />}
        {tab === 'catalogue' && <Catalogue />}
        {tab === 'billing' && <Billing />}
      </div>
    </>
  );
}

/* ─────────────────────────────────────────── applications */

/*
 * Built from the enum rather than typed out, so a status that is renamed
 * in a migration breaks the build instead of silently filtering on a
 * value the database has never heard of.
 */
const APPLICATION_TABS = statusTabs('researcher_status', [
  ['', 'All'],
  ['submitted', 'Submitted'],
  ['pending_review', 'Under review'],
  ['more_info', 'More info'],
  ['approved', 'Approved'],
  ['rejected', 'Rejected'],
]);

function Applications() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-research-applications', status, page],
    queryFn: () =>
      api.list('/admin/research/applications', {
        params: { status: status || undefined, page, pageSize: 25 },
      }),
  });

  const columns = [
    {
      key: 'applicant',
      label: 'Researcher',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{r.applicant?.full_name || 'Unnamed'}</p>
          <p className="truncate text-meta text-slate-500">
            {r.applicant?.email} {r.public_id && `· ${r.public_id}`}
          </p>
        </div>
      ),
    },
    {
      key: 'institution',
      label: 'Institution',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate text-ink">{r.institution}</p>
          <p className="truncate text-meta text-slate-500">{r.discipline}</p>
        </div>
      ),
    },
    {
      key: 'submitted_at',
      label: 'Submitted',
      width: 140,
      render: (r) => (r.submitted_at ? formatDate(r.submitted_at) : '—'),
    },
    {
      key: 'status',
      label: 'Status',
      width: 150,
      render: (r) => <StatusPill status={r.status} label={humanize(r.status)} />,
    },
  ];

  return (
    <>
      <div className="mb-4 flex flex-wrap gap-1">
        {APPLICATION_TABS.map(([value, label]) => (
          <button
            key={value || 'all'}
            type="button"
            onClick={() => {
              setStatus(value);
              setPage(1);
            }}
            className={[
              'rounded-md px-3 py-1.5 text-base transition-colors',
              status === value
                ? 'bg-forest-700 font-medium text-white'
                : 'text-slate-600 hover:bg-slate-100',
            ].join(' ')}
          >
            {label}
          </button>
        ))}
      </div>

      <DataTable
        columns={columns}
        rows={data?.data}
        loading={isLoading}
        onRowClick={(r) => setOpenId(r.id)}
        caption="Researcher applications"
        empty={<EmptyState title="No applications" description="Nothing to review." />}
      />
      <Pagination
        page={data?.meta?.page || page}
        pageSize={data?.meta?.pageSize || 25}
        total={data?.meta?.total || 0}
        onPageChange={setPage}
      />

      {openId && (
        <ApplicationDialog
          researcherId={openId}
          onClose={() => setOpenId(null)}
          onDecided={() => {
            qc.invalidateQueries({ queryKey: ['admin-research-applications'] });
            qc.invalidateQueries({ queryKey: ['admin-research-summary'] });
            setOpenId(null);
          }}
        />
      )}
    </>
  );
}

function ApplicationDialog({ researcherId, onClose, onDecided }) {
  const [reason, setReason] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['admin-research-application', researcherId],
    queryFn: () => api.get(`/admin/research/applications/${researcherId}`),
  });

  const decide = useMutation({
    mutationFn: (decision) =>
      api.patch(`/admin/research/applications/${researcherId}/decision`, {
        decision,
        reason: reason.trim() || undefined,
      }),
    onSuccess: (_r, decision) => {
      toast.success(`Application ${humanize(decision).toLowerCase()}.`);
      onDecided();
    },
    onError: (e) => toast.error(e?.message || 'Could not record the decision'),
  });

  if (isLoading || !data) {
    return (
      <Modal open onClose={onClose} title="Application" size="lg">
        <p className="py-10 text-center text-base text-slate-500">Loading…</p>
      </Modal>
    );
  }

  const settled = ['approved', 'rejected'].includes(data.status);

  return (
    <Modal open onClose={onClose} title={data.applicant?.full_name || 'Application'} size="lg">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <p className="text-lead font-semibold text-ink">{data.institution}</p>
          <p className="text-meta text-slate-500">
            {data.applicant?.email} {data.public_id && `· ${data.public_id}`}
          </p>
        </div>
        <StatusPill status={data.status} label={humanize(data.status)} />
      </div>

      <dl className="mt-4 grid gap-3 border-t border-whisper pt-4 sm:grid-cols-3">
        <Fact label="Discipline" value={data.discipline} />
        <Fact label="Department" value={data.department || '—'} />
        <Fact label="Designation" value={data.designation || '—'} />
        <Fact label="Country" value={data.country} />
        <Fact label="Phone" value={data.applicant?.phone || '—'} />
        <Fact label="Submitted" value={data.submitted_at ? formatDateTime(data.submitted_at) : '—'} />
      </dl>

      <Block title="Research title" body={data.research_title} />
      <Block title="Objective" body={data.research_objective} />
      <Block title="Intended use" body={data.intended_use} />
      {data.supporting_doc_url && (
        <p className="mt-4">
          <a
            href={data.supporting_doc_url}
            target="_blank"
            rel="noreferrer noopener"
            className="text-base font-medium text-forest-700 hover:underline"
          >
            Supporting document
          </a>
        </p>
      )}

      {data.grants?.length > 0 && (
        <div className="mt-5 border-t border-whisper pt-4">
          <p className="text-base font-medium text-ink">Dataset access</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {data.grants.map((g) => (
              <li
                key={g.id}
                className="rounded border border-whisper bg-slate-50 px-2 py-1 text-meta text-ink"
              >
                {g.research_datasets?.name} · {humanize(g.status)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!settled && (
        <div className="mt-5 border-t border-whisper pt-4">
          <Field
            label="Reason"
            hint="Shown to the researcher. Required when rejecting or asking for more."
          >
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => decide.mutate('approved')} loading={decide.isPending}>
              Approve
            </Button>
            <Button
              variant="secondary"
              onClick={() => decide.mutate('more_info')}
              disabled={!reason.trim() || decide.isPending}
            >
              Ask for more
            </Button>
            <Button
              variant="danger"
              onClick={() => decide.mutate('rejected')}
              disabled={!reason.trim() || decide.isPending}
            >
              Reject
            </Button>
          </div>
          <p className="mt-2 text-meta text-slate-500">
            Approving lets them sign in and browse. It grants no data — that is the access
            requests tab.
          </p>
        </div>
      )}

      {data.status === 'approved' && (
        <div className="mt-5 border-t border-whisper pt-4">
          <Field label="Reason for suspending">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <Button
            className="mt-3"
            variant="danger"
            onClick={() => decide.mutate('suspended')}
            disabled={!reason.trim() || decide.isPending}
          >
            Suspend access
          </Button>
          <p className="mt-2 text-meta text-slate-500">
            Suspends every live dataset grant with it.
          </p>
        </div>
      )}
    </Modal>
  );
}

/* ──────────────────────────────────────── access requests */

function AccessRequests() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-research-access', page],
    queryFn: () => api.list('/admin/research/access-requests', { params: { page, pageSize: 25 } }),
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
      key: 'researcher',
      label: 'Researcher',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate text-ink">{r.researcher_profiles?.institution || '—'}</p>
          <p className="truncate text-meta text-slate-500">{r.researcher_profiles?.public_id}</p>
        </div>
      ),
    },
    {
      key: 'scope',
      label: 'Scope',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate text-ink">
            {formatNumber(r.data_access_request_items?.length || 0)} datasets ·{' '}
            {humanize(r.aggregation)}
          </p>
          <p className="truncate text-meta text-slate-500">
            {r.states?.length ? r.states.join(', ') : 'No geographic limit'}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      width: 160,
      render: (r) => <StatusPill status={r.status} label={humanize(r.status)} />,
    },
  ];

  return (
    <>
      <DataTable
        columns={columns}
        rows={data?.data}
        loading={isLoading}
        onRowClick={(r) => setOpen(r)}
        caption="Access requests"
        empty={<EmptyState title="No access requests" description="Nothing waiting." />}
      />
      <Pagination
        page={data?.meta?.page || page}
        pageSize={data?.meta?.pageSize || 25}
        total={data?.meta?.total || 0}
        onPageChange={setPage}
      />
      {open && (
        <AccessDialog
          request={open}
          onClose={() => setOpen(null)}
          onDecided={() => {
            qc.invalidateQueries({ queryKey: ['admin-research-access'] });
            qc.invalidateQueries({ queryKey: ['admin-research-summary'] });
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

function AccessDialog({ request, onClose, onDecided }) {
  const [reason, setReason] = useState('');
  const [grants, setGrants] = useState(() =>
    (request.data_access_request_items || []).map((i) => ({
      datasetId: i.dataset_id,
      include: true,
      states: (request.states || []).join(', '),
      crops: (request.crops || []).join(', '),
      maxGranularity: request.aggregation || 'state',
      expiresAt: '',
    })),
  );

  const { data: datasets } = useQuery({
    queryKey: ['admin-research-datasets'],
    queryFn: () => api.get('/admin/research/datasets'),
  });
  const nameOf = (id) => asRows(datasets).find((d) => d.id === id)?.name || 'Dataset';

  const decide = useMutation({
    mutationFn: (decision) =>
      api.patch(`/admin/research/access-requests/${request.id}/decision`, {
        decision,
        reason: reason.trim() || undefined,
        grants:
          decision === 'approved' || decision === 'partially_approved'
            ? grants
                .filter((g) => g.include)
                .map((g) => ({
                  datasetId: g.datasetId,
                  allowedFields: [],
                  states: splitList(g.states),
                  crops: splitList(g.crops),
                  periodStart: request.period_start || undefined,
                  periodEnd: request.period_end || undefined,
                  maxGranularity: g.maxGranularity,
                  expiresAt: g.expiresAt ? new Date(g.expiresAt).toISOString() : undefined,
                }))
            : undefined,
      }),
    onSuccess: (_r, decision) => {
      toast.success(`Request ${humanize(decision).toLowerCase()}.`);
      onDecided();
    },
    onError: (e) => toast.error(e?.message || 'Could not record the decision'),
  });

  const chosen = grants.filter((g) => g.include).length;
  const partial = chosen > 0 && chosen < grants.length;

  return (
    <Modal open onClose={onClose} title={`Request ${request.request_no}`} size="lg">
      <Block title="Purpose" body={request.purpose} />
      <Block title="Justification" body={request.justification} />

      <div className="mt-5 border-t border-whisper pt-4">
        <p className="text-base font-medium text-ink">What to release</p>
        <p className="mt-0.5 text-meta text-slate-500">
          You can allow less than was asked for. What you set here is the authority every query
          is checked against.
        </p>

        <div className="mt-3 grid gap-3">
          {grants.map((g, i) => (
            <div key={g.datasetId} className="rounded-md border border-whisper p-3">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={g.include}
                  onChange={(e) =>
                    setGrants((list) =>
                      list.map((x, j) => (i === j ? { ...x, include: e.target.checked } : x)),
                    )
                  }
                  className="size-4 accent-forest-700"
                />
                <span className="text-base font-medium text-ink">{nameOf(g.datasetId)}</span>
              </label>

              {g.include && (
                <div className="mt-3 grid gap-3 sm:grid-cols-4">
                  <Field label="States">
                    <Input
                      value={g.states}
                      placeholder="All"
                      onChange={(e) =>
                        setGrants((list) => list.map((x, j) => (i === j ? { ...x, states: e.target.value } : x)))
                      }
                    />
                  </Field>
                  <Field label="Crops">
                    <Input
                      value={g.crops}
                      placeholder="All"
                      onChange={(e) =>
                        setGrants((list) => list.map((x, j) => (i === j ? { ...x, crops: e.target.value } : x)))
                      }
                    />
                  </Field>
                  <Field label="Finest cut">
                    <Select
                      value={g.maxGranularity}
                      onChange={(e) =>
                        setGrants((list) =>
                          list.map((x, j) => (i === j ? { ...x, maxGranularity: e.target.value } : x)),
                        )
                      }
                    >
                      {['national', 'state', 'lga'].map((v) => (
                        <option key={v} value={v}>
                          {humanize(v)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Expires">
                    <Input
                      type="date"
                      value={g.expiresAt}
                      onChange={(e) =>
                        setGrants((list) => list.map((x, j) => (i === j ? { ...x, expiresAt: e.target.value } : x)))
                      }
                    />
                  </Field>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-5 border-t border-whisper pt-4">
        <Field label="Reason" hint="Shown to the researcher. Required for anything but a full approval.">
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            onClick={() => decide.mutate(partial ? 'partially_approved' : 'approved')}
            loading={decide.isPending}
            disabled={chosen === 0 || (partial && !reason.trim())}
          >
            {partial ? `Approve ${chosen} of ${grants.length}` : 'Approve'}
          </Button>
          <Button
            variant="secondary"
            onClick={() => decide.mutate('more_info')}
            disabled={!reason.trim() || decide.isPending}
          >
            Ask for more
          </Button>
          <Button
            variant="danger"
            onClick={() => decide.mutate('rejected')}
            disabled={!reason.trim() || decide.isPending}
          >
            Reject
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/* ───────────────────────────────────────────── catalogue */

function Catalogue() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-research-datasets'],
    queryFn: () => api.get('/admin/research/datasets'),
  });

  const sync = useMutation({
    mutationFn: () => api.post('/admin/research/datasets/sync'),
    onSuccess: () => {
      toast.success('Catalogue refreshed from the code.');
      qc.invalidateQueries({ queryKey: ['admin-research-datasets'] });
    },
    onError: (e) => toast.error(e?.message || 'Could not sync'),
  });

  const update = useMutation({
    mutationFn: ({ id, patch }) => api.patch(`/admin/research/datasets/${id}`, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-research-datasets'] }),
    onError: (e) => toast.error(e?.message || 'Could not update'),
  });

  const rows = asRows(data);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-base text-slate-600">
          Structure comes from the code. Descriptions, access class and publishing are yours.
        </p>
        <Button variant="secondary" onClick={() => sync.mutate()} loading={sync.isPending}>
          Refresh from code
        </Button>
      </div>

      {isLoading ? (
        <p className="p-8 text-center text-base text-slate-500">Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState
          title="The catalogue is empty"
          description="Refresh from code to bring in the datasets the platform can serve."
          action={<Button onClick={() => sync.mutate()}>Refresh from code</Button>}
        />
      ) : (
        <div className="grid gap-3">
          {rows.map((d) => (
            <Card key={d.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-meta uppercase tracking-wide text-slate-500">{d.category}</p>
                  <h3 className="text-lead font-semibold text-ink">{d.name}</h3>
                  <p className="mt-1 text-base text-slate-600">{d.description}</p>
                  <p className="mt-2 text-meta text-slate-500">
                    {formatNumber(d.selectableFieldCount)} releasable fields · finest cut{' '}
                    {humanize(d.max_granularity)} · {humanize(d.access_class)}
                    {!d.mapped && ' · NOT MAPPED IN CODE'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatusPill
                    status={d.is_published ? 'active' : 'draft'}
                    label={d.is_published ? 'Published' : 'Unpublished'}
                  />
                  <Button
                    variant={d.is_published ? 'secondary' : 'primary'}
                    onClick={() =>
                      update.mutate({ id: d.id, patch: { isPublished: !d.is_published } })
                    }
                    disabled={!d.mapped}
                  >
                    {d.is_published ? 'Unpublish' : 'Publish'}
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

/* ─────────────────────────────────────── queries and money */

function Billing() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);

  const { data: invoices, isLoading } = useQuery({
    queryKey: ['admin-research-invoices', page],
    queryFn: () => api.list('/admin/research/invoices', { params: { page, pageSize: 25 } }),
  });
  const { data: queries } = useQuery({
    queryKey: ['admin-research-queries'],
    queryFn: () => api.list('/admin/research/queries', { params: { pageSize: 25 } }),
  });

  const recheck = useMutation({
    mutationFn: (id) => api.post(`/admin/research/invoices/${id}/recheck`),
    onSuccess: (out) => {
      toast.success(out?.changed ? 'Payment confirmed.' : out?.reason || 'No change.');
      qc.invalidateQueries({ queryKey: ['admin-research-invoices'] });
    },
    onError: (e) => toast.error(e?.message || 'Could not re-check'),
  });

  const columns = [
    {
      key: 'invoice_no',
      label: 'Invoice',
      width: 160,
      render: (r) => (
        <div>
          <Code value={r.invoice_no} />
          <p className="mt-0.5 text-meta text-slate-500">{formatDate(r.created_at)}</p>
        </div>
      ),
    },
    {
      key: 'researcher',
      label: 'Researcher',
      render: (r) => r.researcher_profiles?.institution || '—',
    },
    { key: 'record_count', label: 'Records', width: 110, align: 'right', render: (r) => formatNumber(r.record_count) },
    { key: 'amount_ngn', label: 'Amount', width: 140, align: 'right', render: (r) => formatNaira(r.amount_ngn) },
    {
      key: 'status',
      label: 'Status',
      width: 150,
      render: (r) => <StatusPill status={r.status} label={humanize(r.status)} />,
    },
    {
      key: 'actions',
      label: '',
      width: 120,
      render: (r) =>
        r.status === 'awaiting_payment' ? (
          <Button variant="ghost" onClick={() => recheck.mutate(r.id)}>
            Re-check
          </Button>
        ) : null,
    },
  ];

  return (
    <>
      <DataTable
        columns={columns}
        rows={invoices?.data}
        loading={isLoading}
        caption="Researcher invoices"
        empty={<EmptyState title="Nothing billed" description="No researcher has paid for a query yet." />}
      />
      <Pagination
        page={invoices?.meta?.page || page}
        pageSize={invoices?.meta?.pageSize || 25}
        total={invoices?.meta?.total || 0}
        onPageChange={setPage}
      />

      <Card className="mt-6">
        <h2 className="text-lead font-semibold text-ink">Recent queries</h2>
        <div className="mt-3 -mx-1 overflow-x-auto">
          <table className="w-full text-base">
            <thead>
              <tr>
                <th className="t-head">Query</th>
                <th className="t-head">Researcher</th>
                <th className="t-head">Dataset</th>
                <th className="t-head text-right">Matched</th>
                <th className="t-head text-right">Billed</th>
                <th className="t-head">Status</th>
              </tr>
            </thead>
            <tbody>
              {asRows(queries?.data).map((q) => (
                <tr key={q.id} className="t-row">
                  <td className="t-cell"><Code value={q.query_no} /></td>
                  <td className="t-cell truncate">{q.researcher_profiles?.institution || '—'}</td>
                  <td className="t-cell truncate">{q.research_datasets?.name || '—'}</td>
                  <td className="t-cell text-right tabular">{formatNumber(q.matched_records ?? 0)}</td>
                  <td className="t-cell text-right tabular">{formatNumber(q.billable_records ?? 0)}</td>
                  <td className="t-cell"><StatusPill status={q.status} label={humanize(q.status)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

/* ─────────────────────────────────────────────── bits */

function Fact({ label, value }) {
  return (
    <div>
      <dt className="text-meta text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-base text-ink">{value}</dd>
    </div>
  );
}

function Block({ title, body }) {
  return (
    <div className="mt-4">
      <p className="text-meta font-medium uppercase tracking-wide text-slate-500">{title}</p>
      <p className="mt-1 whitespace-pre-wrap text-base text-ink">{body}</p>
    </div>
  );
}

const splitList = (s) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

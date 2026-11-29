import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, StatusPill, TierPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Tabs } from '@/components/ui/Tabs';
import { asRows, formatDateTime } from '@/lib/utils';
import { PARTNER_TYPE_LABELS } from '@/lib/brand';
import { statusTabs } from '@/lib/statuses';

/**
 * Partner requests for farmer and cooperative records.
 *
 * Partners used to browse the entire platform — every cooperative and every
 * farmer, with names, states, crops and scores, to any signed-in partner
 * user. They now see only what is granted to them, and this is where it is
 * granted.
 *
 * An approval is a LIST OF NAMED RECORDS, not a yes. That distinction is the
 * whole model: a decision that could mean "everything matching the request"
 * would put browsing straight back, by the back door and under another name.
 */
const TABS = statusTabs('partner_data_request_status', [
  ['pending', 'Waiting'],
  ['approved', 'Approved'],
  ['partially_approved', 'Partly approved'],
  ['declined', 'Declined'],
  ['', 'All'],
]);

/** One word per outcome, shared by the tabs and the rows. */
const STATUS_WORDS = Object.fromEntries(TABS.filter(([v]) => v).map(([v, label]) => [v, label]));

export default function DataRequestsPage() {
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [openRequest, setOpenRequest] = useState(null);
  const qc = useQueryClient();

  const { data: list, isLoading, isError, error } = useQuery({
    queryKey: ['admin-data-requests', status, page],
    queryFn: () =>
      api.list('/admin/data-requests', {
        params: { status: status || undefined, page, pageSize: 20 },
      }),
  });

  const columns = [
    {
      key: 'partner',
      label: 'Organisation',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{r.partner?.name || '—'}</p>
          <p className="truncate text-meta text-slate-500">
            {PARTNER_TYPE_LABELS[r.partner?.type] || 'Partner'}
          </p>
        </div>
      ),
    },
    {
      key: 'purpose',
      label: 'What they asked for, and why',
      render: (r) => (
        <div className="min-w-0 max-w-[40ch]">
          <p className="truncate text-ink">{r.purpose}</p>
          <p className="truncate text-meta text-slate-500">{describeCriteria(r.criteria)}</p>
        </div>
      ),
    },
    {
      key: 'createdAt',
      label: 'Received',
      // 150px could not hold "29 Nov 2026, 14:05", so every row in this
      // column broke across two lines and the table lost its baseline.
      width: 170,
      render: (r) => <span className="whitespace-nowrap">{formatDateTime(r.createdAt)}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      width: 140,
      // The same word as the tab above it. The pill defaulted to the raw
      // enum label, so the "Waiting" tab was full of rows marked "Pending".
      render: (r) => <StatusPill status={r.status} label={STATUS_WORDS[r.status]} />,
    },
  ];

  return (
    <>
      <PageHeader
        title="Data requests"
        description="Partners see nothing until you grant it. Each approval discloses the records you choose, and can be taken back."
      />

      <Tabs
        ariaLabel="Request status"
        className="mb-4"
        options={TABS}
        value={status}
        onChange={(v) => {
          setStatus(v);
          setPage(1);
        }}
      />

      {isError && (
        <p className="mb-4 rounded-md border border-rust-200 bg-rust-50 px-4 py-3 text-base text-rust-700">
          {error?.message || 'Could not load the requests.'}
        </p>
      )}

      <DataTable
        columns={columns}
        rows={list?.data}
        loading={isLoading}
        onRowClick={(r) => (r.status === 'pending' ? setOpenRequest(r) : null)}
        caption="Partner data requests"
        empty={
          <EmptyState
            title={status === 'pending' ? 'No requests waiting' : 'Nothing here'}
            description={
              status === 'pending'
                ? 'When a partner asks for access to farmer or cooperative records, the request arrives here.'
                : 'No requests with this outcome yet.'
            }
          />
        }
      />
      <Pagination
        page={list?.meta?.page || page}
        pageSize={list?.meta?.pageSize}
        total={list?.meta?.total}
        onPageChange={setPage}
      />

      {openRequest && (
        <DecideDialog
          request={openRequest}
          onClose={() => setOpenRequest(null)}
          onDecided={() => {
            setOpenRequest(null);
            qc.invalidateQueries({ queryKey: ['admin-data-requests'] });
          }}
        />
      )}
    </>
  );
}

/**
 * What they asked for, as a sentence.
 *
 * This was a chain of fragments joined by middle dots — "Farmers · Benue ·
 * Maize · Grade A or better · up to 50". Everything the reader needed was
 * there and none of it was in an order anyone speaks, so it had to be
 * decoded rather than read. An administrator approving thirty of these a
 * week reads this line more often than any other text in the product.
 */
function describeCriteria(c = {}) {
  const noun = c.scope === 'cooperative' ? 'cooperatives' : 'farmers';
  const crop = c.crops?.length ? `${c.crops.join(' and ').toLowerCase()} ` : '';
  const where = c.states?.length ? ` in ${c.states.join(' and ')}` : '';
  const grade = c.minTier ? `, grade ${c.minTier} or better` : '';

  const head = c.maxRecords
    ? `Up to ${c.maxRecords} ${crop}${noun}`
    : `All ${crop}${noun}`;

  return `${head}${where}${grade}`;
}

/**
 * The decision.
 *
 * Candidates arrive annotated with whether they MAY be disclosed, and the
 * ineligible ones are shown rather than filtered out — an administrator
 * looking at 41 names from a cooperative of 60 cannot otherwise tell a short
 * list from a filtered one, and "their consent does not cover this" is the
 * most useful thing on the screen.
 */
function DecideDialog({ request, onClose, onDecided }) {
  const [picked, setPicked] = useState(() => new Set());
  const [note, setNote] = useState('');
  const [expiresAt, setExpiresAt] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['admin-data-request-candidates', request.id],
    queryFn: () => api.get(`/admin/data-requests/${request.id}/candidates`),
  });

  const decide = useMutation({
    mutationFn: ({ decision }) =>
      api.post(`/admin/data-requests/${request.id}/decision`, {
        decision,
        entityIds: decision === 'approve' ? [...picked] : undefined,
        expiresAt: expiresAt || undefined,
        note: note.trim() || undefined,
      }),
    onSuccess: (res, { decision }) => {
      if (decision === 'decline') toast.success('Request declined.');
      else {
        const refused = res?.refused?.length || 0;
        toast.success(
          refused > 0
            ? `${res.granted} record(s) disclosed, ${refused} withheld.`
            : `${res.granted} record(s) disclosed.`
        );
      }
      onDecided();
    },
    onError: (e) => toast.error(e?.message || 'Could not record the decision.'),
  });

  const candidates = asRows(data?.candidates);
  const eligible = candidates.filter((c) => c.eligible);
  const allPicked = eligible.length > 0 && eligible.every((c) => picked.has(c.id));

  const toggle = (id) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Modal open onClose={onClose} title={request.partner?.name || 'Data request'} size="xl">
      <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
        <p className="text-base text-ink">{request.purpose}</p>
        <p className="mt-1 text-meta text-slate-600">{describeCriteria(request.criteria)}</p>
      </div>

      {isLoading ? (
        <div className="mt-4 space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="skeleton h-9" />
          ))}
        </div>
      ) : (
        <>
          <div className="mt-5 flex items-center justify-between gap-3">
            <p className="text-base text-slate-600">
              {eligible.length} of {candidates.length} match and may be disclosed
              {data?.ineligible > 0 && ` · ${data.ineligible} cannot be`}
            </p>
            {eligible.length > 0 && (
              <Button
                variant="secondary"
                onClick={() =>
                  setPicked(allPicked ? new Set() : new Set(eligible.map((c) => c.id)))
                }
              >
                {allPicked ? 'Clear all' : `Select all ${eligible.length}`}
              </Button>
            )}
          </div>

          <div className="mt-3 max-h-[46vh] overflow-auto rounded-md border border-slate-200">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="t-head w-10" />
                  <th className="t-head">Name</th>
                  <th className="t-head">Cooperative</th>
                  <th className="t-head w-32">Grade</th>
                </tr>
              </thead>
              <tbody>
                {candidates.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-10 text-center text-base text-slate-500">
                      Nothing matches what they asked for.
                    </td>
                  </tr>
                )}
                {candidates.map((c) => (
                  <tr key={c.id} className={c.eligible ? 't-row' : 'bg-slate-50/60'}>
                    <td className="t-cell">
                      <input
                        type="checkbox"
                        disabled={!c.eligible}
                        checked={picked.has(c.id)}
                        onChange={() => toggle(c.id)}
                        aria-label={`Disclose ${c.name}`}
                      />
                    </td>
                    <td className="t-cell">
                      <p className={c.eligible ? 'text-ink' : 'text-slate-400'}>{c.name}</p>
                      {!c.eligible && (
                        <p className="text-meta text-amber-700">{c.ineligibleReason}</p>
                      )}
                    </td>
                    <td className="t-cell text-slate-600">{c.cooperative || c.state || '—'}</td>
                    <td className="t-cell">
                      <TierPill tier={c.tier} showLabel={false} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <Field
              label="Access ends on"
              hint="Leave empty for open-ended access. A loan that runs three years needs three years."
            >
              <Input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
            </Field>
            <Field label="Note to the partner (optional)">
              <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>

          <div className="mt-5 flex items-center justify-between gap-2">
            <Button
              variant="danger"
              loading={decide.isPending && decide.variables?.decision === 'decline'}
              onClick={() => decide.mutate({ decision: 'decline' })}
            >
              Decline
            </Button>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button
                disabled={picked.size === 0}
                loading={decide.isPending && decide.variables?.decision === 'approve'}
                onClick={() => decide.mutate({ decision: 'approve' })}
              >
                Disclose {picked.size || ''} record{picked.size === 1 ? '' : 's'}
              </Button>
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}

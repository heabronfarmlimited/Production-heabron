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
import { asRows, formatDateTime, formatNumber, humanize } from '@/lib/utils';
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
        /*
         * Every row opens, whatever its status.
         *
         * This used to be `status === 'pending' ? open : null`, so a
         * decided request simply did not respond to a click — which is
         * indistinguishable from a broken table, and was reported as
         * one. A decided request still has a story worth reading: what
         * was asked for, which cooperatives were sent, and the note that
         * went with the decision. The dialog shows the decision controls
         * only while the request is still open.
         */
        onRowClick={(r) => setOpenRequest(r)}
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
/**
 * "200 Soya Bean farmers, Grade A, in Nasarawa".
 *
 * Reads the old request shape too (`crops`, `minTier`, `maxRecords`) so
 * requests made before this flow changed still describe themselves,
 * rather than rendering as "All farmers" — which is both wrong and the
 * kind of wrong that looks like a working screen.
 */
function describeCriteria(c = {}) {
  const needed = c.farmersNeeded || c.maxRecords;
  const commodity = c.commodity || (c.crops || [])[0];
  const grade = c.grade || c.minTier;
  const where = (c.states || []).join(' and ');

  return [
    needed ? `${formatNumber(needed)} farmers` : 'Farmers',
    commodity,
    grade ? `Grade ${grade}${grade === 'A' ? '' : ' or better'}` : null,
    where,
  ].filter(Boolean).join(' · ');
}

/** Fully / partially / not matched, as the request brief words it. */
const COVERAGE = {
  full: ['Fully matched', 'bg-forest-50 text-forest-700'],
  partial: ['Partially matched', 'bg-amber-50 text-amber-800'],
  none: ['Not matched', 'bg-rust-50 text-rust-700'],
};

function CoverageBadge({ coverage }) {
  const [label, tone] = COVERAGE[coverage] || COVERAGE.none;
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-meta font-medium ${tone}`}>
      {label}
    </span>
  );
}

/**
 * The same arithmetic the server uses, so the running total under the
 * table and the badge above it cannot disagree while cooperatives are
 * being ticked.
 */
function coverageOf(offerable, requested) {
  if (!offerable) return 'none';
  if (!requested) return 'full';
  return offerable >= requested ? 'full' : 'partial';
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

  const cooperatives = asRows(data?.cooperatives);
  const eligible = cooperatives.filter((c) => c.eligible);
  const allPicked = eligible.length > 0 && eligible.every((c) => picked.has(c.id));
  const decided = request.status !== 'pending';

  // The running total against what was asked for. This is the number an
  // administrator is actually working towards — "have I reached 200 yet"
  // — and it has to move as cooperatives are ticked, not after.
  const selectedFarmers = cooperatives
    .filter((c) => picked.has(c.id))
    .reduce((sum, c) => sum + (c.matchingFarmers || 0), 0);

  const requested = data?.requested || null;
  const selectionCoverage = coverageOf(selectedFarmers, requested);

  // What was actually disclosed, for a request that has been decided.
  const grantedIds = data?.grantedIds || [];
  const sent = cooperatives.filter((c) => grantedIds.includes(c.id));
  const sentCount = grantedIds.length;
  const sentFarmers = sent.reduce((sum, c) => sum + (c.matchingFarmers || 0), 0);

  const toggle = (id) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /*
   * Tick the fewest cooperatives that reach the number.
   *
   * The list arrives biggest-contributor first, so taking from the top
   * until the target is met is the answer an administrator would reach
   * by hand — and it stops AT the target rather than selecting
   * everything, because disclosing more cooperatives than the request
   * needs is a disclosure nobody asked for.
   */
  const fillToTarget = () => {
    if (!requested) {
      setPicked(new Set(eligible.map((c) => c.id)));
      return;
    }
    const next = new Set();
    let running = 0;
    for (const c of eligible) {
      if (running >= requested) break;
      next.add(c.id);
      running += c.matchingFarmers || 0;
    }
    setPicked(next);
  };

  return (
    <Modal open onClose={onClose} title={request.partner?.name || 'Data request'} size="xl">
      <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-lead font-semibold text-ink">{describeCriteria(request.criteria)}</p>
          {request.partner?.type && (
            <span className="rounded-full bg-white px-2 py-0.5 text-meta font-medium text-slate-600 ring-1 ring-slate-200">
              {humanize(request.partner.type)}
            </span>
          )}
          {decided && <StatusPill status={request.status} />}
        </div>
        <p className="mt-1.5 text-base text-slate-700">{request.purpose}</p>
      </div>

      {isLoading ? (
        <div className="mt-4 space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="skeleton h-9" />
          ))}
        </div>
      ) : (
        <>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              {/*
                * A decided request leads with what was SENT, not with what
                * matches today. Re-running the matcher on an old request
                * answers a different question — farmers are scored and
                * cooperatives join after the fact — and showing today's
                * count under a decided request reads as a record of the
                * decision when it is nothing of the kind.
                */}
              {decided ? (
                <>
                  <p className="text-base text-ink">
                    {sentCount > 0
                      ? `${sentCount} cooperative${sentCount === 1 ? '' : 's'} sent · ${formatNumber(sentFarmers)} farmers`
                      : 'No cooperatives were sent.'}
                  </p>
                  <p className="mt-1 text-meta text-slate-500">
                    {cooperatives.length} match this request today — the list below
                    is current, not a copy of what was sent.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-base text-slate-600">
                    {cooperatives.length === 0
                      ? 'No cooperative holds farmers matching this request.'
                      : `${cooperatives.length} cooperative${cooperatives.length === 1 ? '' : 's'} match · ${formatNumber(data?.offerable || 0)} farmers can be disclosed`}
                    {data?.ineligible > 0 && ` · ${data.ineligible} cannot share`}
                  </p>
                  {requested ? (
                    <div className="mt-1 flex items-center gap-2">
                      <CoverageBadge coverage={data?.coverage} />
                      <span className="text-meta text-slate-500">
                        against {formatNumber(requested)} requested
                      </span>
                    </div>
                  ) : null}
                </>
              )}
            </div>

            {!decided && eligible.length > 0 && (
              <div className="flex gap-2">
                <Button variant="secondary" onClick={fillToTarget}>
                  {requested ? `Fill to ${formatNumber(requested)}` : 'Select all'}
                </Button>
                {picked.size > 0 && (
                  <Button variant="secondary" onClick={() => setPicked(new Set())}>
                    Clear
                  </Button>
                )}
              </div>
            )}
            {!decided && eligible.length === 0 && allPicked === false && null}
          </div>

          <div className="mt-3 max-h-[42vh] overflow-auto rounded-md border border-slate-200">
            <table className="w-full">
              <thead>
                <tr>
                  {!decided && <th className="t-head w-10" />}
                  <th className="t-head">Cooperative</th>
                  <th className="t-head">Location</th>
                  <th className="t-head">Commodity</th>
                  <th className="t-head w-24">Grade</th>
                  <th className="t-head w-32 text-right">Matching farmers</th>
                </tr>
              </thead>
              <tbody>
                {cooperatives.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-base text-slate-500">
                      Nothing matches that commodity, grade and location.
                    </td>
                  </tr>
                )}
                {cooperatives.map((c) => {
                  const sent = (data?.grantedIds || []).includes(c.id);
                  return (
                    <tr key={c.id} className={c.eligible ? 't-row' : 'bg-slate-50/60'}>
                      {!decided && (
                        <td className="t-cell">
                          <input
                            type="checkbox"
                            disabled={!c.eligible}
                            checked={picked.has(c.id)}
                            onChange={() => toggle(c.id)}
                            aria-label={`Send ${c.name}`}
                          />
                        </td>
                      )}
                      <td className="t-cell">
                        <p className={c.eligible ? 'font-medium text-ink' : 'text-slate-400'}>
                          {c.name}
                        </p>
                        {c.publicId && <p className="text-meta text-slate-500">{c.publicId}</p>}
                        {!c.eligible && (
                          <p className="text-meta text-amber-700">{c.ineligibleReason}</p>
                        )}
                        {decided && sent && (
                          <p className="text-meta font-medium text-forest-700">Sent to partner</p>
                        )}
                      </td>
                      <td className="t-cell text-slate-600">
                        {[c.lga, c.state].filter(Boolean).join(', ') || '—'}
                      </td>
                      <td className="t-cell text-slate-600">{c.commodity || '—'}</td>
                      <td className="t-cell">
                        <TierPill tier={c.grade || c.cooperativeTier} showLabel={false} />
                      </td>
                      <td className="t-cell text-right tabular-nums font-medium text-ink">
                        {formatNumber(c.matchingFarmers)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/*
            * No farmer appears anywhere above, by design. A partner asking
            * "do you have 200 Soya Bean farmers in Nasarawa?" is entitled
            * to an answer about cooperatives and numbers; who those
            * farmers are is not disclosed by the asking, and an
            * administrator does not need to know in order to decide.
            */}
          <p className="mt-2 text-meta text-slate-500">
            Cooperative-level only. Individual farmers are not shown to Heabron
            or to the partner at this stage.
          </p>

          {decided ? (
            <div className="mt-5">
              {request.decisionNote && (
                <p className="rounded-md bg-slate-50 px-3 py-2 text-base text-slate-700">
                  {request.decisionNote}
                </p>
              )}
              <div className="mt-4 flex justify-end">
                <Button variant="secondary" onClick={onClose}>
                  Close
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <Field
                  label="Access ends on"
                  hint="Leave empty for open-ended access. A loan that runs three years needs three years."
                >
                  <Input
                    type="date"
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                  />
                </Field>
                <Field label="Note to the partner (optional)">
                  <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
                </Field>
              </div>

              {picked.size > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-2 rounded-md border border-forest-200 bg-forest-50 px-3.5 py-2.5">
                  <CoverageBadge coverage={selectionCoverage} />
                  <p className="text-base text-ink">
                    <strong className="tabular-nums">{formatNumber(selectedFarmers)}</strong>{' '}
                    farmers across {picked.size} cooperative{picked.size === 1 ? '' : 's'}
                    {requested ? ` · ${formatNumber(requested)} requested` : ''}
                  </p>
                </div>
              )}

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
                    {picked.size === 0
                      ? 'Select cooperatives to send'
                      : `Send ${picked.size} cooperative${picked.size === 1 ? '' : 's'}`}
                  </Button>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  );
}

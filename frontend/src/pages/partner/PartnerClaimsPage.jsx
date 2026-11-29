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
import { formatNaira, relativeTime } from '@/lib/utils';
import { statusTabs, statusValues } from '@/lib/statuses';

/**
 * Claims against this insurer's policies.
 *
 * THE ORDER OF EVENTS IS ENFORCED, NOT SUGGESTED
 *
 * A claim is assessed, then approved or rejected, then paid. The server
 * refuses a payment on an unapproved claim and refuses an approval with no
 * assessed amount, and this page shows only the moves that are legal from
 * where the claim is — rather than offering all six and letting the server
 * say no. A disabled button that explains itself beats an error toast.
 *
 * A paid or withdrawn claim is finished. Reopening one by editing it would
 * erase the record of the first outcome, which is the thing an audit asks
 * for.
 */

const PAGE_SIZE = 25;

/** Only active cover can be claimed against. Through the guard, not typed. */
const [POLICY_ACTIVE] = statusValues('insurance_policy_status', ['active']);

const STATUS_FILTERS = statusTabs('insurance_claim_status', [
  ['', 'All'],
  ['submitted', 'Submitted'],
  ['under_review', 'Under review'],
  ['approved', 'Approved'],
  ['rejected', 'Rejected'],
  ['paid', 'Paid'],
]).map(([value, label]) => ({ value, label }));

/** What a claim in each state is allowed to become. Mirrors the server. */
const NEXT_MOVES = {
  submitted: [
    ['under_review', 'Start assessing'],
    ['rejected', 'Reject'],
    ['withdrawn', 'Withdraw'],
  ],
  under_review: [
    ['approved', 'Approve'],
    ['rejected', 'Reject'],
    ['withdrawn', 'Withdraw'],
  ],
  approved: [['paid', 'Mark paid']],
  rejected: [],
  paid: [],
  withdrawn: [],
};

export default function PartnerClaimsPage() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [raising, setRaising] = useState(false);
  const [deciding, setDeciding] = useState(null); // { claim, next }
  const [newClaim, setNewClaim] = useState({ policyId: '', peril: '', incidentDate: '', claimedAmount: '' });
  const [decision, setDecision] = useState({ assessedAmount: '', decisionNote: '' });

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['partner-claims', status, page],
    queryFn: () =>
      api.list('/partner/claims', {
        params: { status: status || undefined, page, pageSize: PAGE_SIZE },
      }),
  });

  // Only active cover can be claimed against, so the picker offers only that.
  const { data: policies } = useQuery({
    queryKey: ['partner-policies-active'],
    queryFn: () => api.list('/partner/policies', { params: { status: POLICY_ACTIVE, pageSize: 100 } }),
    enabled: raising,
  });

  const create = useMutation({
    mutationFn: (body) => api.post('/partner/claims', body),
    onSuccess: (claim) => {
      qc.invalidateQueries({ queryKey: ['partner-claims'] });
      setRaising(false);
      setNewClaim({ policyId: '', peril: '', incidentDate: '', claimedAmount: '' });
      toast.success(`Claim ${claim?.claim_no || ''} recorded`.trim());
    },
    onError: (e) => toast.error(e?.message || 'Could not record the claim'),
  });

  const decide = useMutation({
    mutationFn: ({ id, body }) => api.patch(`/partner/claims/${id}/decision`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['partner-claims'] });
      setDeciding(null);
      setDecision({ assessedAmount: '', decisionNote: '' });
      toast.success('Claim updated');
    },
    onError: (e) => toast.error(e?.message || 'Could not update the claim'),
  });

  const rows = data?.data || [];
  const meta = data?.meta;
  const activePolicies = policies?.data || [];

  // Approving needs a figure. Required here as well as on the server so the
  // person is told before they press, not after.
  const needsAmount = deciding?.next === 'approved';
  const canDecide = !needsAmount || decision.assessedAmount !== '';

  return (
    <>
      <PageHeader
        title="Claims"
        description="Claims raised against your policies, from assessment through to payment."
        actions={<Button onClick={() => setRaising(true)}>Record a claim</Button>}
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
            Could not load your claims{error?.message ? `: ${error.message}` : ''}.
          </p>
        </Card>
      )}

      <DataTable
        loading={isLoading}
        empty={
          <EmptyState
            title={status ? `No ${status.replace('_', ' ')} claims` : 'No claims yet'}
            description="Claims raised against your active policies appear here."
          />
        }
        columns={[
          {
            key: 'claim_no',
            label: 'Claim',
            render: (r) => (
              <div className="min-w-0">
                <Code value={r.claim_no} className="text-xs" />
                <p className="truncate text-xs text-smoke">{r.peril}</p>
              </div>
            ),
          },
          {
            key: 'policy',
            label: 'Policy',
            render: (r) => (
              <div className="min-w-0">
                <Code value={r.insurance_policies?.policy_no} className="text-xs" />
                <p className="truncate text-xs text-smoke">{r.subject?.name || '—'}</p>
                {r.subject?.publicId ? <Code value={r.subject.publicId} className="text-xs" /> : null}
              </div>
            ),
          },
          { key: 'claimed_amount', label: 'Claimed', align: 'right', render: (r) => formatNaira(r.claimed_amount) },
          {
            key: 'assessed_amount',
            label: 'Assessed',
            align: 'right',
            // A dash, not ₦0 — an unassessed claim is not a claim worth zero.
            render: (r) => (r.assessed_amount == null ? '—' : formatNaira(r.assessed_amount)),
          },
          { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status} /> },
          { key: 'created_at', label: 'Raised', render: (r) => relativeTime(r.created_at) || '—' },
          {
            key: 'act',
            label: '',
            render: (r) => {
              const moves = NEXT_MOVES[r.status] || [];
              if (moves.length === 0) return null;
              return (
                <div className="flex flex-wrap justify-end gap-1">
                  {moves.map(([next, label]) => (
                    <Button
                      key={next}
                      variant="ghost"
                      onClick={() => {
                        setDeciding({ claim: r, next });
                        setDecision({
                          assessedAmount: r.assessed_amount ?? '',
                          decisionNote: '',
                        });
                      }}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              );
            },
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
        open={raising}
        onClose={() => setRaising(false)}
        title="Record a claim"
        description="Against one of your active policies."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRaising(false)}>Cancel</Button>
            <Button
              loading={create.isPending}
              disabled={!newClaim.policyId || !newClaim.peril || newClaim.claimedAmount === ''}
              onClick={() =>
                create.mutate({
                  policyId: newClaim.policyId,
                  peril: newClaim.peril,
                  incidentDate: newClaim.incidentDate || undefined,
                  claimedAmount: Number(newClaim.claimedAmount),
                })
              }
            >
              Record claim
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Field label="Policy" required>
            {activePolicies.length === 0 ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                You have no active policies. A quote has to be activated before a claim can be
                raised against it.
              </p>
            ) : (
              <Select
                value={newClaim.policyId}
                onChange={(e) => setNewClaim((c) => ({ ...c, policyId: e.target.value }))}
              >
                <option value="">Choose…</option>
                {activePolicies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.policy_no} · {p.subject?.name || 'Unknown'} · {formatNaira(p.sum_insured)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Peril" required hint="What happened — flood, drought, pest, fire.">
            <Input
              value={newClaim.peril}
              onChange={(e) => setNewClaim((c) => ({ ...c, peril: e.target.value }))}
            />
          </Field>
          <Field label="Date of incident">
            <Input
              type="date"
              max={new Date().toISOString().slice(0, 10)}
              value={newClaim.incidentDate}
              onChange={(e) => setNewClaim((c) => ({ ...c, incidentDate: e.target.value }))}
            />
          </Field>
          <Field label="Amount claimed (₦)" required>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={newClaim.claimedAmount}
              onChange={(e) => setNewClaim((c) => ({ ...c, claimedAmount: e.target.value }))}
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={Boolean(deciding)}
        onClose={() => setDeciding(null)}
        title={deciding ? `${NEXT_MOVES[deciding.claim.status]?.find(([v]) => v === deciding.next)?.[1]} ${deciding.claim.claim_no}` : ''}
        description={
          deciding?.next === 'paid'
            ? 'This records the payment. A paid claim cannot be reopened.'
            : deciding?.next === 'approved'
              ? 'Set what you assessed the loss at. This is the figure that gets paid.'
              : undefined
        }
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeciding(null)}>Cancel</Button>
            <Button
              loading={decide.isPending}
              disabled={!canDecide}
              onClick={() =>
                decide.mutate({
                  id: deciding.claim.id,
                  body: {
                    status: deciding.next,
                    assessedAmount:
                      decision.assessedAmount === '' ? undefined : Number(decision.assessedAmount),
                    decisionNote: decision.decisionNote || undefined,
                  },
                })
              }
            >
              Confirm
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {(deciding?.next === 'approved' || deciding?.next === 'under_review') && (
            <Field label="Assessed amount (₦)" required={needsAmount}>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={decision.assessedAmount}
                onChange={(e) => setDecision((d) => ({ ...d, assessedAmount: e.target.value }))}
              />
            </Field>
          )}
          <Field label="Note" hint="Kept on the claim as the reason for this decision.">
            <Textarea
              rows={3}
              value={decision.decisionNote}
              onChange={(e) => setDecision((d) => ({ ...d, decisionNote: e.target.value }))}
            />
          </Field>
        </div>
      </Modal>
    </>
  );
}

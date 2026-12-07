import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, EmptyState, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input, Select, Textarea } from '@/components/ui/Input';
import { formatDateTime, formatNumber } from '@/lib/utils';

/**
 * Asking Heabron for records.
 *
 * A partner organisation sees the farmers and cooperatives it has been given
 * and the ones it is financing — not the platform. That is a deliberate
 * change: these are smallholders' records, and a farmer consented to Heabron
 * collecting their details, not to every institution on the platform reading
 * them.
 *
 * So this page has to do two things well. Explain why a list is empty
 * without making it sound like a fault, and make asking for more
 * straightforward.
 */
const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno',
  'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT', 'Gombe', 'Imo',
  'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa',
  'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba',
  'Yobe', 'Zamfara',
];

export default function PartnerDataAccessPage() {
  const [asking, setAsking] = useState(false);
  const qc = useQueryClient();

  const { data: list, isLoading, isError, error } = useQuery({
    queryKey: ['partner-data-requests'],
    queryFn: () => api.list('/partner/data-requests', { params: { pageSize: 50 } }),
  });

  const requests = list?.data || [];
  const waiting = requests.find((r) => r.status === 'pending');

  return (
    <>
      <PageHeader
        title="Data access"
        description="Heabron releases farmer and cooperative records to your organisation record by record. Ask for what you need and why."
        actions={
          <Button onClick={() => setAsking(true)} disabled={Boolean(waiting)}>
            Request records
          </Button>
        }
      />

      {waiting && (
        <Card className="mb-5 border-amber-200 bg-amber-50">
          <p className="text-base font-medium text-ink">One request at a time</p>
          <p className="mt-1 text-base text-slate-700">
            Heabron is reviewing the request you sent on {formatDateTime(waiting.createdAt)}. You
            can send another once they have answered it.
          </p>
        </Card>
      )}

      {isError && (
        <p className="mb-4 rounded-md border border-rust-200 bg-rust-50 px-4 py-3 text-base text-rust-700">
          {error?.message || 'Could not load your requests.'}
        </p>
      )}

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="skeleton h-20" />
          ))}
        </div>
      ) : requests.length === 0 ? (
        <Card>
          <EmptyState
            title="You have not asked for any records yet"
            description="Tell Heabron which farmers or cooperatives you need and what you need them for. They will release the records that match and whose consent allows it."
            action={<Button onClick={() => setAsking(true)}>Request records</Button>}
          />
        </Card>
      ) : (
        <ul className="space-y-2">
          {requests.map((r) => (
            <li key={r.id}>
              <Card className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  {/* What was asked for, before why. The partner is
                      checking whether this is the request they meant. */}
                  <p className="text-base font-medium text-ink">{criteriaLine(r.criteria)}</p>
                  <p className="mt-1 text-base text-slate-600">{r.purpose}</p>
                  <p className="mt-1 text-meta text-slate-500">
                    Sent {formatDateTime(r.createdAt)}
                    {r.decidedAt ? ` · answered ${formatDateTime(r.decidedAt)}` : ''}
                  </p>
                  {/*
                    * The end of the flow, where the partner can see it.
                    * "Approved" on its own left them to work out which
                    * cooperatives had appeared in their directory as a
                    * result. Cooperative-level only — the farmers behind
                    * the numbers are a conversation with the cooperative,
                    * not something an approval hands over.
                    */}
                  {(r.cooperatives || []).length > 0 && (
                    <div className="mt-3 rounded-md border border-forest-200 bg-forest-50/60 p-3">
                      <p className="text-meta font-medium text-forest-800">
                        {r.cooperatives.length} cooperative
                        {r.cooperatives.length === 1 ? '' : 's'} released to you
                      </p>
                      <ul className="mt-1.5 space-y-1">
                        {r.cooperatives.map((c) => (
                          <li key={c.id} className="text-base text-ink">
                            <span className="font-medium">{c.name}</span>
                            <span className="text-slate-600">
                              {' · '}
                              {[c.lga, c.state].filter(Boolean).join(', ')}
                              {c.commodity ? ` · ${c.commodity}` : ''}
                              {` · ${formatNumber(c.totalMembers)} members`}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <Link
                        to="/partner/cooperatives"
                        className="mt-2 inline-block text-base font-medium text-forest-700 hover:underline"
                      >
                        Open them in your directory
                      </Link>
                    </div>
                  )}

                  {r.decisionNote && (
                    <p className="mt-2 rounded-md bg-slate-50 px-3 py-2 text-base text-slate-700">
                      {r.decisionNote}
                    </p>
                  )}
                </div>
                <StatusPill
                  status={r.status}
                  label={
                    {
                      pending: 'With Heabron',
                      approved: 'Released',
                      partially_approved: 'Partly released',
                      declined: 'Declined',
                      cancelled: 'Withdrawn',
                    }[r.status]
                  }
                />
              </Card>
            </li>
          ))}
        </ul>
      )}

      {asking && (
        <RequestDialog
          onClose={() => setAsking(false)}
          onSent={() => {
            setAsking(false);
            qc.invalidateQueries({ queryKey: ['partner-data-requests'] });
          }}
        />
      )}
    </>
  );
}

/**
 * What a partner asks Heabron for.
 *
 * Five answers, four of them required, because an administrator cannot
 * act on anything less. "Do you have farmers in Nasarawa?" has no answer.
 * "Do you have 200 Grade A Soya Bean farmers in Nasarawa?" has one, and
 * it is the question the matcher on the other side is built to answer.
 *
 * There is no "Farmers or Cooperatives" choice any more. A request is
 * always answered with cooperatives and the number of matching farmers
 * each holds — never with a list of named farmers, which used to put
 * people's names in front of an administrator before any decision had
 * been made.
 */
/**
 * "200 Soya Bean farmers, Grade A or better, in Nasarawa."
 *
 * Reads the old request shape too (`crops`, `minTier`, `maxRecords`), so
 * requests made before this screen changed do not render as a blank line.
 */
function criteriaLine(c = {}) {
  const needed = c.farmersNeeded || c.maxRecords;
  const commodity = c.commodity || (c.crops || [])[0];
  const grade = c.grade || c.minTier;
  const where = (c.states || []).join(', ');

  const parts = [
    needed ? `${formatNumber(needed)} farmers` : 'Farmers',
    commodity || null,
    grade ? `Grade ${grade}${grade === 'A' ? '' : ' or better'}` : null,
    where || null,
  ].filter(Boolean);

  return parts.join(' · ');
}

function RequestDialog({ onClose, onSent }) {
  const [form, setForm] = useState({
    purpose: '',
    farmersNeeded: '',
    commodity: '',
    grade: '',
    state: '',
  });

  const send = useMutation({
    mutationFn: () =>
      api.post('/partner/data-requests', {
        purpose: form.purpose.trim(),
        farmersNeeded: Number(form.farmersNeeded),
        commodity: form.commodity.trim(),
        grade: form.grade,
        states: [form.state],
      }),
    onSuccess: () => {
      toast.success('Request sent to Heabron.');
      onSent();
    },
    onError: (e) => toast.error(e?.message || 'Could not send the request.'),
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const needed = Number(form.farmersNeeded);
  const incomplete =
    form.purpose.trim().length < 10
    || !Number.isFinite(needed) || needed < 1
    || form.commodity.trim().length < 2
    || !form.grade
    || !form.state;

  return (
    <Modal open onClose={onClose} title="Request farmer data" size="md">
      <p className="mb-4 max-w-prose text-base text-slate-600">
        Heabron will match your request against cooperatives and send you the
        ones that fit. You will see each cooperative, where it is, and how many
        of its farmers match — not individual farmers.
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="How many farmers do you need?" required>
          <Input
            type="number"
            min="1"
            value={form.farmersNeeded}
            onChange={set('farmersNeeded')}
            placeholder="200"
          />
        </Field>
        <Field label="Commodity" required>
          <Input
            value={form.commodity}
            onChange={set('commodity')}
            placeholder="Soya Bean"
          />
        </Field>
        <Field
          label="Grade needed"
          required
          hint="A floor, not an exact match — a better-graded farmer still counts."
        >
          <Select value={form.grade} onChange={set('grade')}>
            <option value="">Choose a grade</option>
            <option value="A">Grade A</option>
            <option value="B">Grade B or better</option>
            <option value="C">Grade C or better</option>
            <option value="D">Grade D or better</option>
          </Select>
        </Field>
        <Field label="Location" required>
          <Select value={form.state} onChange={set('state')}>
            <option value="">Choose a state</option>
            {NIGERIAN_STATES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <div className="mt-4">
        <Field
          label="What do you need them for?"
          required
          hint="An administrator reads this and decides on it. Be specific — it is the only thing they have to go on."
        >
          <Textarea
            rows={3}
            value={form.purpose}
            onChange={set('purpose')}
            placeholder="Underwriting an input financing programme for the 2027 soya season."
          />
        </Field>
      </div>

      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={incomplete} loading={send.isPending} onClick={() => send.mutate()}>
          Send request
        </Button>
      </div>
    </Modal>
  );
}

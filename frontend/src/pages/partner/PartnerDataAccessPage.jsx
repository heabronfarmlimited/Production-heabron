import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, EmptyState, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input, Select, Textarea } from '@/components/ui/Input';
import { formatDateTime } from '@/lib/utils';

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
                  <p className="text-base text-ink">{r.purpose}</p>
                  <p className="mt-1 text-meta text-slate-500">
                    Sent {formatDateTime(r.createdAt)}
                    {r.decidedAt ? ` · answered ${formatDateTime(r.decidedAt)}` : ''}
                  </p>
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

function RequestDialog({ onClose, onSent }) {
  const [form, setForm] = useState({
    purpose: '',
    scope: 'farmer',
    state: '',
    crop: '',
    minTier: '',
    maxRecords: '',
  });

  const send = useMutation({
    mutationFn: () =>
      api.post('/partner/data-requests', {
        purpose: form.purpose.trim(),
        scope: form.scope,
        states: form.state ? [form.state] : [],
        crops: form.crop.trim() ? [form.crop.trim()] : [],
        minTier: form.minTier || undefined,
        maxRecords: form.maxRecords ? Number(form.maxRecords) : undefined,
      }),
    onSuccess: () => {
      toast.success('Request sent to Heabron.');
      onSent();
    },
    onError: (e) => toast.error(e?.message || 'Could not send the request.'),
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const tooShort = form.purpose.trim().length < 10;

  return (
    <Modal open onClose={onClose} title="Request records" size="md">
      <Field
        label="What do you need these records for?"
        hint="An administrator reads this and decides on it. Be specific — it is the only thing they have to go on."
      >
        <Textarea
          rows={3}
          value={form.purpose}
          onChange={set('purpose')}
          placeholder="Assessing maize farmers in Benue for the 2027 input financing programme."
        />
      </Field>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Records">
          <Select value={form.scope} onChange={set('scope')}>
            <option value="farmer">Farmers</option>
            <option value="cooperative">Cooperatives</option>
          </Select>
        </Field>
        <Field label="State">
          <Select value={form.state} onChange={set('state')}>
            <option value="">Anywhere</option>
            {NIGERIAN_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Crop">
          <Input value={form.crop} onChange={set('crop')} placeholder="Any crop" />
        </Field>
        <Field label="Minimum grade">
          <Select value={form.minTier} onChange={set('minTier')}>
            <option value="">Any grade</option>
            <option value="A">A only</option>
            <option value="B">B or better</option>
            <option value="C">C or better</option>
          </Select>
        </Field>
        <Field label="How many at most" hint="Up to 500.">
          <Input
            type="number"
            min="1"
            max="500"
            value={form.maxRecords}
            onChange={set('maxRecords')}
            placeholder="50"
          />
        </Field>
      </div>

      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={tooShort} loading={send.isPending} onClick={() => send.mutate()}>
          Send request
        </Button>
      </div>
    </Modal>
  );
}

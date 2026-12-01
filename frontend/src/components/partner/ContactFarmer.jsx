import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Textarea } from '@/components/ui/Input';
import { formatDateTime, humanize, relativeTime } from '@/lib/utils';

/**
 * Reaching a farmer, without a phone number changing hands.
 *
 * A farmer has no account on Heabron — the mobile app belongs to the
 * field agent — and their phone number is deliberately masked from
 * partners, after an earlier endpoint handed out NIN, BVN, phone and
 * address together. So there is no inbox to message and no number to
 * dial, and the honest version of "contact farmer" is this: the message
 * goes to the field agent who holds that farmer's record, and the agent
 * delivers it on their next visit.
 *
 * That is slower than a phone call and the screen says so rather than
 * implying otherwise. What it gives back is a record — what was asked,
 * when it was passed on, and what the farmer said — which a phone call
 * does not leave.
 */
export function ContactFarmer({ subject, lpoId, orderId, variant = 'secondary', label }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');

  const key = ['partner-messages', subject?.id || null, lpoId || null, orderId || null];

  // What has already been asked about this farmer. Shown before the box,
  // because the commonest thing on this screen is a second message about
  // something that is already with an agent.
  const { data: history } = useQuery({
    queryKey: key,
    queryFn: () =>
      api.list('/partner/messages', {
        params: {
          farmerId: subject?.kind === 'farmer' ? subject.id : undefined,
          lpoId: lpoId || undefined,
          orderId: orderId || undefined,
          pageSize: 5,
        },
      }),
    enabled: open && Boolean(subject?.id),
  });

  const send = useMutation({
    mutationFn: () =>
      api.post('/partner/messages', {
        [subject?.kind === 'farmer' ? 'farmerId' : 'cooperativeId']: subject?.id,
        body: body.trim(),
        lpoId: lpoId || undefined,
        orderId: orderId || undefined,
      }),
    onSuccess: (row) => {
      toast.success(
        row?.status === 'unrouted'
          ? 'Saved. No field agent holds this record yet — Heabron will assign it.'
          : `Sent to ${row?.agent?.name || 'the field agent'}.`
      );
      setBody('');
      qc.invalidateQueries({ queryKey: ['partner-messages'] });
    },
    onError: (e) => toast.error(e?.message || 'Could not send the message'),
  });

  const rows = history?.data || [];

  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)} disabled={!subject?.id}>
        {label || 'Contact farmer'}
      </Button>

      <Modal open={open} onClose={() => setOpen(false)} title="Contact farmer" size="lg">
        <p className="text-base text-slate-700">
          Your message goes to the Heabron field agent who looks after{' '}
          <span className="font-medium text-ink">{subject?.name || 'this record'}</span>. They pass
          it on in person. Phone numbers stay with Heabron.
        </p>

        {rows.length > 0 && (
          <div className="mt-4 border-t border-slate-200 pt-4">
            <p className="text-base font-medium text-ink">Already sent</p>
            <ul className="mt-2 space-y-2">
              {rows.map((m) => (
                <li key={m.id} className="rounded-md bg-slate-50 px-3 py-2">
                  <p className="text-base text-ink">{m.body}</p>
                  <p className="mt-1 text-meta text-slate-600">
                    {relativeTime(m.created_at)} ·{' '}
                    {m.status === 'delivered'
                      ? `Delivered ${m.delivered_at ? formatDateTime(m.delivered_at) : ''}`
                      : m.status === 'unrouted'
                        ? 'Waiting for Heabron to assign an agent'
                        : `With ${m.agent?.name || 'the field agent'}`}
                  </p>
                  {/* What the agent reported back is the answer the
                      partner actually wanted, so it is not buried. */}
                  {m.delivery_note && (
                    <p className="mt-1 text-base text-forest-800">{m.delivery_note}</p>
                  )}
                  {m.status !== 'delivered' && m.status !== 'closed' && (
                    <p className="mt-0.5 text-meta text-slate-500">{humanize(m.status)}</p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <form
          className="mt-4 border-t border-slate-200 pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            send.mutate();
          }}
        >
          <Field label="Message" hint="Keep it to what the agent needs to say.">
            <Textarea
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="The delivery failed twice — when can the driver come?"
              maxLength={2000}
              required
            />
          </Field>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Close
            </Button>
            <Button type="submit" loading={send.isPending} disabled={body.trim().length < 2}>
              Send to field agent
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

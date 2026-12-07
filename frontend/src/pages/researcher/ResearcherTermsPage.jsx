import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { formatDateTime } from '@/lib/utils';

/**
 * The terms, and the record that they were accepted.
 *
 * Acceptance is per version. Publishing a new version stands the old one
 * down and every researcher is asked again, because "they accepted the
 * terms" is not a useful record a year later — "they accepted v2 on this
 * date" is the one that answers a dispute.
 *
 * The accept button is disabled until the text has been scrolled to the
 * end. That is not a legal nicety: it is the difference between a record
 * saying somebody agreed and a record saying somebody could have read it.
 */
export default function ResearcherTermsPage() {
  const qc = useQueryClient();
  const [read, setRead] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['researcher-terms'],
    queryFn: () => api.get('/researcher/terms'),
  });

  const accept = useMutation({
    mutationFn: () => api.post('/researcher/terms/accept'),
    onSuccess: () => {
      toast.success('Terms accepted.');
      qc.invalidateQueries({ queryKey: ['researcher-terms'] });
      qc.invalidateQueries({ queryKey: ['researcher-me'] });
    },
    onError: (e) => toast.error(e?.message || 'Could not record your acceptance'),
  });

  if (isLoading) return <p className="p-8 text-center text-base text-slate-500">Loading…</p>;

  if (!data?.current) {
    return (
      <>
        <PageHeader title="Research terms" />
        <Card>
          <p className="text-base text-slate-600">
            Heabron has not published research terms yet. You will be asked to accept them before
            requesting data.
          </p>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Research terms"
        description={`Version ${data.current.version}. Data use, privacy, permitted use, export, retention, publication and fees.`}
      />

      {data.accepted && (
        <Card className="mb-5 border-forest-200 bg-forest-50/50">
          <p className="text-base text-ink">
            You accepted version {data.current.version}
            {data.acceptedAt ? ` on ${formatDateTime(data.acceptedAt)}` : ''}.
          </p>
        </Card>
      )}

      <Card>
        <div
          className="max-h-[28rem] overflow-y-auto whitespace-pre-wrap pr-2 text-base leading-relaxed text-ink"
          onScroll={(e) => {
            const el = e.currentTarget;
            // 24px of slack: a trackpad rarely lands exactly at the bottom
            // and demanding it would leave the button permanently disabled.
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 24) setRead(true);
          }}
        >
          {data.current.body}
        </div>

        {!data.accepted && (
          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-whisper pt-4">
            <Button onClick={() => accept.mutate()} loading={accept.isPending} disabled={!read}>
              I accept these terms
            </Button>
            {!read && (
              <p className="text-meta text-slate-500">Scroll to the end to continue.</p>
            )}
          </div>
        )}
      </Card>
    </>
  );
}

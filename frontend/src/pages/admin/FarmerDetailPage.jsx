import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import api from '@/lib/api';
import toast from 'react-hot-toast';
import { Card, Skeleton } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ExportButton } from '@/components/shared/ExportButton';
import { FarmerProfile } from '@/pages/partner/PartnerCreditReportPage';

/**
 * One farmer's full record, for an administrator.
 *
 * WHY THERE IS NOTHING BELOW `FarmerProfile` ANY MORE
 *
 * This page used to render the profile and then three more cards — seasonal
 * yield, market access, field notes — fetched from three further endpoints.
 * They were the same three datasets the profile's own tabs already show, out
 * of the one report call: the same rows, fetched twice, drawn twice.
 *
 * On a farmer early in their first season that meant a tab strip of four
 * "nothing yet" messages followed by three more cards each saying nothing
 * yet, which is what made this screen look unfinished.
 *
 * The comment that used to sit here claimed the three cards were admin-only
 * because a lender has no business reading a field agent's notes. The
 * instinct was right and the implementation was not: the partner report
 * returned `fieldNotes` and the partner rendered the same `NotesTab`, so
 * the separation it described did not exist. It does now — the server
 * leaves field notes out of a partner's report entirely, and the notes tab
 * on this page is the admin's alone.
 */
export default function FarmerDetailPage() {
  const { farmerId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const { data: report, isLoading, isError, error } = useQuery({
    queryKey: ['admin-farmer-report', farmerId],
    queryFn: () => api.get(`/admin/credit/farmers/${farmerId}/report`),
  });

  const recalc = useMutation({
    mutationFn: () => api.post(`/admin/credit/farmers/${farmerId}/recalculate`),
    // FIXED — no success/error feedback at all: the button spun and stopped,
    // with nothing to say whether the score had been recomputed.
    onSuccess: () => {
      toast.success('Credit score recalculated');
      qc.invalidateQueries({ queryKey: ['admin-farmer-report', farmerId] });
    },
    onError: (e) => toast.error(e?.message || 'Could not recalculate the score'),
  });

  if (isLoading) return <Skeleton className="h-72" />;
  if (isError || !report?.subject) {
    return (
      <Card padded>
        <p className="py-10 text-center text-smoke">
          {isError
            ? `Could not load this farmer${error?.message ? `: ${error.message}` : ''}.`
            : 'This farmer no longer exists.'}
        </p>
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => navigate('/admin/farmers')}>Back to farmers</Button>
        </div>
      </Card>
    );
  }

  const farmerName = report.subject?.full_name;

  return (
    <FarmerProfile
      report={report}
      backLabel="All farmers"
      onBack={() => navigate('/admin/farmers')}
      extraActions={
        <>
          <ExportButton
            url={`/admin/exports/farmer/${farmerId}`}
            kind="farmer"
            label={farmerName}
            title={`Farmer export — ${farmerName || farmerId}`}
          />
          <Button variant="secondary" onClick={() => recalc.mutate()} disabled={recalc.isPending} className="no-print">
            <RefreshCw className={`size-4 ${recalc.isPending ? 'animate-spin' : ''}`} /> Recalculate
          </Button>
        </>
      }
    />
  );
}

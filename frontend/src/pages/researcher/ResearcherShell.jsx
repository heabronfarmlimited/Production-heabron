import { useQuery } from '@tanstack/react-query';

import api from '@/lib/api';
import { AppShell } from '@/components/layout/AppShell';
import { researcherNav } from '@/lib/brand';

/**
 * The researcher shell, with a nav that reflects where they are.
 *
 * An application still under review gets one item, because there is one
 * thing to do. Showing the catalogue, the query builder and billing to
 * somebody the API will refuse is a menu of dead ends, and a researcher
 * clicking through four of them learns less than a single honest link.
 *
 * The server decides regardless — every endpoint re-checks approval and
 * the dataset grant. This only keeps the interface from promising what
 * the API will not give.
 */
export default function ResearcherShell() {
  const { data } = useQuery({
    queryKey: ['researcher-me'],
    queryFn: () => api.get('/researcher/me'),
    // Approval happens elsewhere and does not re-issue a session, so the
    // shell re-asks rather than trusting what it was told at sign-in.
    refetchOnWindowFocus: true,
  });

  const approved = data?.profile?.status === 'approved';
  return <AppShell nav={researcherNav(approved)} audience="researcher" />;
}

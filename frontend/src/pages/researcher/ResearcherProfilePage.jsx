import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Mail, Phone, KeyRound, Lock } from 'lucide-react';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { formatDate } from '@/lib/utils';

/**
 * Profile & Support — the brief's section 17.
 *
 * Split into what a researcher may change and what they may not, with
 * the reason shown rather than the second half simply being absent.
 *
 * The research title, objective and intended use are read-only here.
 * They are what the approval was granted against, so editing them would
 * leave a live grant attached to a purpose nobody reviewed. Changing
 * them means a new application, and the link to do that is right beside
 * them. The API refuses them too — this page is not the enforcement.
 */
export default function ResearcherProfilePage() {
  const qc = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ['researcher-me'],
    queryFn: () => api.get('/researcher/me'),
  });
  const { data: support } = useQuery({
    queryKey: ['researcher-support'],
    queryFn: () => api.get('/researcher/support'),
  });

  const profile = data?.profile;
  const account = data?.account;

  const [form, setForm] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  // Seeded once the request lands, and again if it is refetched after a
  // save, so the form never shows a value the server has not accepted.
  useEffect(() => {
    if (!profile && !account) return;
    setForm({
      fullName: account?.full_name || '',
      phone: account?.phone || '',
      institution: profile?.institution || '',
      department: profile?.department || '',
      designation: profile?.designation || '',
      country: profile?.country || 'Nigeria',
    });
  }, [profile, account]);

  const save = useMutation({
    mutationFn: () =>
      api.patch('/researcher/profile', {
        fullName: form.fullName.trim(),
        phone: form.phone.trim(),
        institution: form.institution.trim(),
        department: form.department.trim(),
        designation: form.designation.trim(),
        country: form.country.trim(),
      }),
    onSuccess: () => {
      toast.success('Profile updated.');
      qc.invalidateQueries({ queryKey: ['researcher-me'] });
    },
    onError: (e) => toast.error(e?.message || 'Could not save your profile'),
  });

  if (isLoading || !form) {
    return (
      <>
        <PageHeader title="Profile and support" />
        <Card padded>
          <p className="text-base text-slate-500">Loading your profile…</p>
        </Card>
      </>
    );
  }

  const canSave = form.fullName.trim().length > 1 && form.institution.trim().length > 1;

  return (
    <>
      <PageHeader
        title="Profile and support"
        description="How to reach you, who you work for, and where to get help."
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card padded>
            <form
              className="grid gap-4 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (canSave) save.mutate();
              }}
            >
              <Field label="Full name" required className="sm:col-span-2">
                <Input
                  value={form.fullName}
                  onChange={(e) => set('fullName', e.target.value)}
                  autoComplete="name"
                />
              </Field>

              <Field label="Email" hint="Your sign-in address. Contact support to change it.">
                <Input value={account?.email || ''} readOnly disabled />
              </Field>

              <Field label="Phone">
                <Input
                  value={form.phone}
                  onChange={(e) => set('phone', e.target.value)}
                  autoComplete="tel"
                  placeholder="+234…"
                />
              </Field>

              <Field label="Institution" required className="sm:col-span-2">
                <Input
                  value={form.institution}
                  onChange={(e) => set('institution', e.target.value)}
                />
              </Field>

              <Field label="Department">
                <Input
                  value={form.department}
                  onChange={(e) => set('department', e.target.value)}
                />
              </Field>

              <Field label="Designation">
                <Input
                  value={form.designation}
                  onChange={(e) => set('designation', e.target.value)}
                  placeholder="Senior lecturer, PhD candidate…"
                />
              </Field>

              <Field label="Country">
                <Input value={form.country} onChange={(e) => set('country', e.target.value)} />
              </Field>

              <div className="flex items-center gap-3 sm:col-span-2">
                <Button type="submit" loading={save.isPending} disabled={!canSave}>
                  Save changes
                </Button>
                <Link
                  to="/change-password"
                  className="inline-flex items-center gap-1.5 text-base font-medium text-forest-700 hover:underline"
                >
                  <KeyRound className="size-4" /> Change password
                </Link>
              </div>
            </form>
          </Card>

          {/* What the approval was granted against. Shown, not editable. */}
          <Card padded className="mt-5">
            <div className="mb-3 flex items-center gap-2">
              <Lock className="size-4 text-slate-400" />
              <h2 className="text-lg font-semibold text-ink">Your approved research</h2>
            </div>
            <p className="mb-4 max-w-prose text-base text-slate-600">
              Heabron reviewed and approved this specific piece of work. Changing
              it needs a fresh review, so it cannot be edited here — your access
              would otherwise stay attached to a purpose nobody has read.
            </p>

            <dl className="grid gap-4 border-t border-slate-100 pt-4">
              <div>
                <dt className="text-meta font-medium text-slate-600">Title</dt>
                <dd className="mt-0.5 text-base text-ink">{profile?.research_title || '—'}</dd>
              </div>
              <div>
                <dt className="text-meta font-medium text-slate-600">Objective</dt>
                <dd className="mt-0.5 whitespace-pre-line text-base text-ink">
                  {profile?.research_objective || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-meta font-medium text-slate-600">Intended use</dt>
                <dd className="mt-0.5 whitespace-pre-line text-base text-ink">
                  {profile?.intended_use || '—'}
                </dd>
              </div>
            </dl>

            <Link
              to="/researcher/application"
              className="mt-4 inline-block text-base font-medium text-forest-700 hover:underline"
            >
              Submit a revised application
            </Link>
          </Card>
        </div>

        <div className="grid content-start gap-5">
          <Card padded>
            <h2 className="mb-3 text-lg font-semibold text-ink">Your account</h2>
            <dl className="grid gap-3">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-base text-slate-600">Status</dt>
                <dd><StatusPill status={profile?.status} /></dd>
              </div>
              {profile?.public_id && (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-base text-slate-600">Researcher ID</dt>
                  <dd className="font-mono text-base text-ink">{profile.public_id}</dd>
                </div>
              )}
              {profile?.reviewed_at && (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-base text-slate-600">Reviewed</dt>
                  <dd className="text-base text-ink">{formatDate(profile.reviewed_at)}</dd>
                </div>
              )}
            </dl>
          </Card>

          <Card padded>
            <h2 className="mb-1 text-lg font-semibold text-ink">Support</h2>
            <p className="mb-4 text-base text-slate-600">
              Questions about access, a dataset, an invoice or a query that did
              not finish.
            </p>
            <div className="grid gap-2.5">
              {support?.email && (
                <a
                  href={`mailto:${support.email}`}
                  className="flex items-center gap-2.5 text-base font-medium text-forest-700 hover:underline"
                >
                  <Mail className="size-4 shrink-0" />
                  {support.email}
                </a>
              )}
              {support?.phone && (
                <a
                  href={`tel:${String(support.phone).replace(/\s+/g, '')}`}
                  className="flex items-center gap-2.5 text-base font-medium text-forest-700 hover:underline"
                >
                  <Phone className="size-4 shrink-0" />
                  {support.phone}
                </a>
              )}
              {!support?.email && !support?.phone && (
                <p className="text-base text-slate-500">
                  No support contact has been published yet.
                </p>
              )}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

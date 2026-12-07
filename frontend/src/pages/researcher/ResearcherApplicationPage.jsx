import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { CheckCircle2, Clock, FileQuestion, XCircle } from 'lucide-react';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { formatDateTime } from '@/lib/utils';

/**
 * The application, and its status — one page.
 *
 * They are the same thing at different moments. While it is a draft this
 * is a form; once it is submitted it is a receipt; if it comes back for
 * more information it is a form again with the reviewer's question at
 * the top. Splitting them across two routes would mean a researcher
 * reading "more information required" on one screen and hunting for the
 * form on another.
 */

/** What each status means, and what the researcher does about it. */
const STATES = {
  draft: {
    Icon: FileQuestion,
    tone: 'text-slate-600 bg-slate-100',
    title: 'Not submitted yet',
    blurb: 'Complete the form below and submit it for review.',
    editable: true,
  },
  submitted: {
    Icon: Clock,
    tone: 'text-amber-700 bg-amber-100',
    title: 'Submitted',
    blurb: 'With Heabron for review. You will be emailed when there is a decision.',
    editable: false,
  },
  pending_review: {
    Icon: Clock,
    tone: 'text-amber-700 bg-amber-100',
    title: 'Under review',
    blurb: 'A reviewer is looking at your application.',
    editable: false,
  },
  more_info: {
    Icon: FileQuestion,
    tone: 'text-amber-700 bg-amber-100',
    title: 'More information needed',
    blurb: 'Answer the point below and submit again.',
    editable: true,
  },
  approved: {
    Icon: CheckCircle2,
    tone: 'text-forest-800 bg-forest-100',
    title: 'Approved',
    blurb: 'You can browse the catalogue and request access to datasets.',
    editable: false,
  },
  rejected: {
    Icon: XCircle,
    tone: 'text-rust-700 bg-rust-100',
    title: 'Not approved',
    blurb: 'The reason is below. You may revise your application and submit it again.',
    editable: true,
  },
  suspended: {
    Icon: XCircle,
    tone: 'text-rust-700 bg-rust-100',
    title: 'Suspended',
    blurb: 'Your access has been withdrawn. Contact Heabron if you believe this is a mistake.',
    editable: false,
  },
};

const EMPTY = {
  fullName: '',
  phone: '',
  institution: '',
  department: '',
  designation: '',
  country: 'Nigeria',
  discipline: '',
  researchTitle: '',
  researchObjective: '',
  intendedUse: '',
  supportingDocUrl: '',
};

export default function ResearcherApplicationPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const { data, isLoading } = useQuery({
    queryKey: ['researcher-me'],
    queryFn: () => api.get('/researcher/me'),
  });

  // Fill the form from whatever is already on file, once it arrives.
  useEffect(() => {
    if (!data) return;
    const p = data.profile;
    const a = data.account;
    setForm({
      fullName: a?.full_name || '',
      phone: a?.phone || '',
      institution: p?.institution || '',
      department: p?.department || '',
      designation: p?.designation || '',
      country: p?.country || 'Nigeria',
      discipline: p?.discipline || '',
      researchTitle: p?.research_title || '',
      researchObjective: p?.research_objective || '',
      intendedUse: p?.intended_use || '',
      supportingDocUrl: p?.supporting_doc_url || '',
    });
  }, [data]);

  const save = useMutation({
    mutationFn: (submit) =>
      api.put('/researcher/application', {
        ...form,
        department: form.department || undefined,
        designation: form.designation || undefined,
        supportingDocUrl: form.supportingDocUrl || undefined,
        submit,
      }),
    onSuccess: (row, submit) => {
      toast.success(submit ? 'Application submitted for review.' : 'Saved.');
      qc.invalidateQueries({ queryKey: ['researcher-me'] });
    },
    onError: (e) => toast.error(e?.message || 'Could not save'),
  });

  if (isLoading) {
    return <p className="p-8 text-center text-base text-slate-500">Loading…</p>;
  }

  const status = data?.profile?.status || 'draft';
  const state = STATES[status] || STATES.draft;
  const { Icon } = state;

  return (
    <>
      <PageHeader
        title="Your researcher application"
        description="Heabron reviews the institution you belong to and what you intend to do with the data."
      />

      <Card className="mb-5">
        <div className="flex items-start gap-3">
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${state.tone}`}>
            <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-lead font-semibold text-ink">{state.title}</p>
            <p className="mt-0.5 text-base text-slate-600">{state.blurb}</p>
            {data?.profile?.submitted_at && (
              <p className="mt-1 text-meta text-slate-500">
                Submitted {formatDateTime(data.profile.submitted_at)}
                {data.profile.reviewed_at && ` · reviewed ${formatDateTime(data.profile.reviewed_at)}`}
              </p>
            )}
            {/* The reviewer's words, not a paraphrase. This is the next
                action and it should not be summarised away. */}
            {data?.profile?.decision_reason && (
              <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-base text-ink">
                {data.profile.decision_reason}
              </p>
            )}
            {status === 'approved' && (
              <Button className="mt-3" onClick={() => navigate('/researcher')}>
                Go to the portal
              </Button>
            )}
          </div>
        </div>
      </Card>

      <fieldset disabled={!state.editable || save.isPending} className="grid gap-5">
        <Card>
          <h2 className="text-lead font-semibold text-ink">About you</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Full name" required>
              <Input value={form.fullName} onChange={(e) => set('fullName', e.target.value)} required />
            </Field>
            <Field label="Phone">
              <Input value={form.phone} onChange={(e) => set('phone', e.target.value)} />
            </Field>
            <Field label="Institution" required hint="University, research institute or organisation.">
              <Input value={form.institution} onChange={(e) => set('institution', e.target.value)} required />
            </Field>
            <Field label="Department">
              <Input value={form.department} onChange={(e) => set('department', e.target.value)} />
            </Field>
            <Field label="Designation" hint="Lecturer, PhD candidate, research fellow…">
              <Input value={form.designation} onChange={(e) => set('designation', e.target.value)} />
            </Field>
            <Field label="Country" required>
              <Input value={form.country} onChange={(e) => set('country', e.target.value)} required />
            </Field>
          </div>
        </Card>

        <Card>
          <h2 className="text-lead font-semibold text-ink">Your research</h2>
          <div className="mt-4 grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Discipline" required hint="Agricultural economics, soil science, development studies…">
                <Input value={form.discipline} onChange={(e) => set('discipline', e.target.value)} required />
              </Field>
              <Field label="Research title" required>
                <Input value={form.researchTitle} onChange={(e) => set('researchTitle', e.target.value)} required />
              </Field>
            </div>
            <Field
              label="Objective"
              required
              hint="What question are you answering? A reviewer reads this first."
            >
              <Textarea
                rows={4}
                value={form.researchObjective}
                onChange={(e) => set('researchObjective', e.target.value)}
                required
              />
            </Field>
            <Field
              label="How the data will be used"
              required
              hint="Publication, thesis, policy advice — and who else will see it."
            >
              <Textarea
                rows={4}
                value={form.intendedUse}
                onChange={(e) => set('intendedUse', e.target.value)}
                required
              />
            </Field>
            <Field
              label="Supporting document"
              hint="Optional. A link to an ethics approval, supervisor letter or project page."
            >
              <Input
                type="url"
                placeholder="https://"
                value={form.supportingDocUrl}
                onChange={(e) => set('supportingDocUrl', e.target.value)}
              />
            </Field>
          </div>
        </Card>
      </fieldset>

      {state.editable && (
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button onClick={() => save.mutate(true)} loading={save.isPending}>
            Submit for review
          </Button>
          <Button variant="secondary" onClick={() => save.mutate(false)} disabled={save.isPending}>
            Save and finish later
          </Button>
          <p className="text-meta text-slate-500">
            You can edit this until it is submitted.
          </p>
        </div>
      )}
    </>
  );
}

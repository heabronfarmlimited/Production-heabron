import { useEffect, useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, Code, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { PARTNER_TYPE_LABELS } from '@/lib/brand';
import { initials, formatDate } from '@/lib/utils';

/**
 * The organisation's own record.
 *
 * Split out of the old settings page, which put the organisation's registered
 * identity and the signed-in person's password on one screen under a stock
 * photograph. They are not the same thing and they do not belong to the same
 * person: this page is the organisation's, and only its administrator opens
 * it.
 *
 * The division down the page is what Heabron set at onboarding versus what
 * the organisation maintains itself. Registration details are read-only here
 * — a CAC number that an institution can edit at will is not a CAC number —
 * and the page says who to write to instead of leaving the field greyed out
 * with no explanation.
 */
const REGISTERED_FIELDS = [
  ['Organisation type', (o) => PARTNER_TYPE_LABELS[o.org_type] || 'Not set'],
  ['Registered name', (o) => o.legal_name],
  ['CAC registration', (o) => o.cac_number],
  ['Regulator licence', (o) => o.regulator_licence],
  ['Licence expires', (o) => (o.licence_expires_on ? formatDate(o.licence_expires_on) : null)],
  [
    'Agreement',
    (o) =>
      o.agreement_starts_on
        ? `${formatDate(o.agreement_starts_on)} – ${
            o.agreement_ends_on ? formatDate(o.agreement_ends_on) : 'open-ended'
          }`
        : null,
  ],
];

export default function PartnerOrganisationPage() {
  const { refreshMe } = useAuth();

  const { data: org, refetch, isLoading, isError, error } = useQuery({
    queryKey: ['partner-organization'],
    queryFn: () => api.get('/partner/organization'),
  });

  const [form, setForm] = useState({
    organizationName: '',
    contactName: '',
    contactPhone: '',
    website: '',
    address: '',
    taxId: '',
    logoUrl: '',
  });

  useEffect(() => {
    if (!org) return;
    setForm({
      organizationName: org.organization_name || '',
      contactName: org.contact_name || '',
      contactPhone: org.contact_phone || '',
      website: org.website || '',
      address: org.address || '',
      taxId: org.tax_id || '',
      logoUrl: org.logo_url || '',
    });
  }, [org]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = useMutation({
    // Blank optional fields are omitted rather than sent: `website` and
    // `logoUrl` are validated as URIs, so '' would 422, and sending '' for
    // every untouched field would wipe the record.
    mutationFn: (body) =>
      api.patch(
        '/partner/organization',
        Object.fromEntries(
          Object.entries(body)
            .map(([k, val]) => [k, typeof val === 'string' ? val.trim() : val])
            .filter(([, val]) => val !== '' && val != null)
        )
      ),
    onSuccess: () => {
      toast.success('Organisation updated');
      refetch();
      refreshMe();
    },
    onError: (e) =>
      toast.error(e?.response?.data?.error?.message || e?.message || 'Could not save'),
  });

  const [uploading, setUploading] = useState(false);
  async function uploadLogo(file) {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const result = await api.post('/partner/uploads/partner_logo', fd, { silentError: true });
      const url = result?.url;
      if (!url) throw new Error('Upload returned no file URL');
      await api.patch('/partner/organization', { logoUrl: url });
      setForm((f) => ({ ...f, logoUrl: url }));
      toast.success('Logo updated');
      refetch();
      refreshMe();
    } catch (e) {
      toast.error(e?.response?.data?.error?.message || e?.message || 'Logo upload failed');
    } finally {
      setUploading(false);
    }
  }

  const registered = org ? REGISTERED_FIELDS.map(([label, read]) => [label, read(org)]) : [];

  return (
    <>
      <PageHeader
        title="Organisation"
        description="Your organisation as Heabron holds it. Keep the contact details current — this is where loan decisions and data releases are sent."
      />

      {isError && (
        <p className="mb-4 rounded-md border border-rust-200 bg-rust-50 px-4 py-3 text-base text-rust-700">
          Could not load your organisation{error?.message ? `: ${error.message}` : ''}. Do not save
          until it loads, or you may overwrite your details.
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        {/* What Heabron holds. */}
        <Card className="lg:order-2">
          <div className="flex items-center gap-3">
            <div className="size-14 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-surface">
              {form.logoUrl ? (
                <img
                  src={form.logoUrl}
                  alt=""
                  className="size-full object-cover"
                />
              ) : (
                <div className="flex size-full items-center justify-center bg-forest-50 text-lead font-semibold text-forest-700">
                  {initials(form.organizationName || 'P')}
                </div>
              )}
            </div>
            <div className="min-w-0">
              <p className="truncate text-lead font-semibold text-ink">
                {org?.organization_name || '—'}
              </p>
              {org?.status && <StatusPill status={org.status} className="mt-1" />}
            </div>
          </div>

          <label className="mt-4 inline-flex cursor-pointer items-center gap-2 text-base font-medium text-forest-700 underline">
            <Upload className="size-4" aria-hidden="true" />
            {uploading ? 'Uploading…' : 'Replace logo'}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              disabled={uploading}
              aria-label="Upload organisation logo"
              onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])}
            />
          </label>

          <dl className="mt-5 space-y-2.5 border-t border-slate-200 pt-4">
            <div className="flex justify-between gap-3 text-base">
              <dt className="text-slate-500">Organisation ID</dt>
              {/* HB-ORG-0007, derived server-side from org_number. This
                  printed the bare integer — "7" — beside colleagues carrying
                  HB-FI-0003-U02. */}
              <dd>{org?.org_public_id ? <Code value={org.org_public_id} /> : <span className="text-slate-400">—</span>}</dd>
            </div>
            <div className="flex justify-between gap-3 text-base">
              <dt className="text-slate-500">Login email</dt>
              <dd className="truncate text-right text-ink">{org?.organization_email || '—'}</dd>
            </div>
            {registered.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3 text-base">
                <dt className="text-slate-500">{label}</dt>
                <dd className="text-right text-ink">
                  {value || <span className="text-slate-400">Not recorded</span>}
                </dd>
              </div>
            ))}
          </dl>

          <p className="mt-4 text-meta text-slate-500">
            Heabron records these at onboarding. Email{' '}
            <a className="underline" href="mailto:info@heabron.com">
              info@heabron.com
            </a>{' '}
            to correct any of them.
          </p>
        </Card>

        {/* What the organisation maintains. */}
        <Card className="lg:order-1 lg:col-span-2">
          <p className="text-lead font-semibold text-ink">Contact details</p>
          <p className="mt-1 text-base text-slate-600">
            Used on your credit reports and when Heabron needs to reach you about a request.
          </p>

          <form
            className="mt-5 grid gap-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(form);
            }}
          >
            <Field label="Organisation name" required>
              <Input value={form.organizationName} onChange={set('organizationName')} required />
            </Field>
            <Field label="Main contact">
              <Input
                value={form.contactName}
                onChange={set('contactName')}
                placeholder="Who Heabron should ask for"
              />
            </Field>
            <Field label="Phone">
              <Input value={form.contactPhone} onChange={set('contactPhone')} placeholder="+234…" />
            </Field>
            <Field label="Website">
              <Input value={form.website} onChange={set('website')} placeholder="https://…" />
            </Field>
            <Field label="Tax identification number">
              <Input value={form.taxId} onChange={set('taxId')} placeholder="TIN" />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Address">
                <Input
                  value={form.address}
                  onChange={set('address')}
                  placeholder="Street, city, state"
                />
              </Field>
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <Button
                type="submit"
                loading={save.isPending}
                disabled={isLoading || isError || form.organizationName.trim().length < 2}
              >
                Save changes
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}

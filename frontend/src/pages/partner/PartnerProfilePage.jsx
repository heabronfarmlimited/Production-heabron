import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, Code } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { ORG_ROLE_LABELS, PARTNER_TYPE_LABELS } from '@/lib/brand';

/**
 * Your own account.
 *
 * This page used to be the organisation's registered details, the signed-in
 * person's password, a sign-out button and a "Delete My Account" panel, all
 * under a hot-linked stock photograph of a wheat field. Four unrelated jobs
 * on one screen, and the most destructive of them the easiest to reach.
 *
 * The organisation moved to its own page, which only its administrator opens.
 * What is left is what belongs to the person: who they are, what they can do,
 * their password, and the way out.
 *
 * The deletion panel is gone. A partner user cannot delete the organisation's
 * account — the records, decisions and audit trail behind it are Heabron's to
 * keep — and a button that promises otherwise is worse than no button. Closing
 * an account is a request to Heabron, and this says so.
 */
export default function PartnerProfilePage() {
  const { user, partner, logout } = useAuth();
  const navigate = useNavigate();
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirm: '' });

  const changePw = useMutation({
    mutationFn: () => {
      if (pw.newPassword !== pw.confirm) throw new Error('The two new passwords do not match');
      return api.post('/auth/change-password', {
        currentPassword: pw.currentPassword,
        newPassword: pw.newPassword,
      });
    },
    onSuccess: () => {
      toast.success('Password changed');
      setPw({ currentPassword: '', newPassword: '', confirm: '' });
    },
    onError: (e) =>
      toast.error(
        e?.response?.data?.error?.message || e?.message || 'Could not change the password'
      ),
  });

  async function signOut() {
    await logout();
    navigate('/login');
  }

  const setPwField = (k) => (e) => setPw((p) => ({ ...p, [k]: e.target.value }));
  const ready =
    pw.currentPassword.length > 0 && pw.newPassword.length >= 8 && pw.confirm.length >= 8;

  return (
    <>
      <PageHeader title="Your account" description="Who you are on CoopScore, and your password." />

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:order-2">
          <dl className="space-y-2.5">
            <div className="flex justify-between gap-3 text-base">
              <dt className="text-slate-500">Name</dt>
              <dd className="text-right text-ink">{user?.fullName || '—'}</dd>
            </div>
            <div className="flex justify-between gap-3 text-base">
              <dt className="text-slate-500">Email</dt>
              <dd className="truncate text-right text-ink">{user?.email || '—'}</dd>
            </div>
            <div className="flex justify-between gap-3 text-base">
              <dt className="text-slate-500">Your ID</dt>
              <dd>
                {user?.publicId ? (
                  <Code value={user.publicId} />
                ) : (
                  <span className="text-slate-400">—</span>
                )}
              </dd>
            </div>
            <div className="flex justify-between gap-3 text-base">
              <dt className="text-slate-500">Organisation</dt>
              <dd className="truncate text-right text-ink">
                {partner?.organizationName || '—'}
              </dd>
            </div>
            <div className="flex justify-between gap-3 text-base">
              <dt className="text-slate-500">Type</dt>
              <dd className="text-right text-ink">
                {PARTNER_TYPE_LABELS[partner?.orgType] || 'Not set'}
              </dd>
            </div>
            <div className="flex justify-between gap-3 text-base">
              <dt className="text-slate-500">Your role</dt>
              <dd className="text-right text-ink">
                {ORG_ROLE_LABELS[partner?.orgRole] || 'Full access'}
              </dd>
            </div>
          </dl>

          <p className="mt-4 border-t border-slate-200 pt-4 text-meta text-slate-500">
            Your name, email and role are set by Heabron. Email{' '}
            <a className="underline" href="mailto:info@heabron.com">
              info@heabron.com
            </a>{' '}
            to change any of them, or to close this account.
          </p>
        </Card>

        <div className="space-y-5 lg:order-1 lg:col-span-2">
          <Card>
            <p className="text-lead font-semibold text-ink">Password</p>
            <p className="mt-1 text-base text-slate-600">
              If you are still using the temporary password you were emailed, change it now.
            </p>

            <form
              className="mt-5 grid gap-4 sm:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                changePw.mutate();
              }}
            >
              <Field label="Current password" required>
                <Input
                  type="password"
                  autoComplete="current-password"
                  value={pw.currentPassword}
                  onChange={setPwField('currentPassword')}
                  required
                />
              </Field>
              <Field label="New password" required hint="At least 8 characters.">
                <Input
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={pw.newPassword}
                  onChange={setPwField('newPassword')}
                  required
                />
              </Field>
              <Field label="New password again" required>
                <Input
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={pw.confirm}
                  onChange={setPwField('confirm')}
                  required
                />
              </Field>
              <div className="sm:col-span-3 flex justify-end">
                <Button type="submit" disabled={!ready} loading={changePw.isPending}>
                  Change password
                </Button>
              </div>
            </form>
          </Card>

          <Card>
            <p className="text-lead font-semibold text-ink">Sign out</p>
            <p className="mt-1 text-base text-slate-600">
              Ends this session on this device. Everything you have been granted is still there
              when you come back.
            </p>
            <div className="mt-4">
              <Button variant="secondary" onClick={() => setSignOutOpen(true)}>
                Sign out
              </Button>
            </div>
          </Card>
        </div>
      </div>

      {signOutOpen && (
        <Modal
          open
          onClose={() => setSignOutOpen(false)}
          title="Sign out?"
          description="You can sign back in with the same email and password."
          footer={
            <>
              <Button variant="secondary" onClick={() => setSignOutOpen(false)}>
                Stay signed in
              </Button>
              <Button onClick={signOut}>Sign out</Button>
            </>
          }
        />
      )}
    </>
  );
}

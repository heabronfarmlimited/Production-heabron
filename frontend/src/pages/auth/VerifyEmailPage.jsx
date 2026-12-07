import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { MailCheck } from 'lucide-react';

import api from '@/lib/api';
import { BRAND } from '@/lib/brand';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { useAuth } from '@/lib/auth';

/**
 * Confirm an email address, on its own.
 *
 * Registration already verifies in place — two steps on one page, because
 * the gap between them is a minute and a redirect in the middle loses
 * anyone whose code arrives while they are still on the first screen.
 * This page is for everyone that flow drops: the tab closed before the
 * code arrived, the code that expired overnight, the address typed with
 * a letter wrong.
 *
 * Without it the only way back is to register again, which fails because
 * the account already exists — a dead end that reads as a broken sign-up.
 */
export default function VerifyEmailPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const setSession = useAuth((s) => s.setSession);

  const [email, setEmail] = useState(params.get('email') || '');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const send = async () => {
    if (!email.trim()) {
      toast.error('Enter the address you registered with.');
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/resend-otp', { email: email.trim(), purpose: 'signup' });
      setSent(true);
      toast.success('A code is on its way.');
    } catch (err) {
      toast.error(err?.message || 'Could not send a code to that address');
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const session = await api.post('/auth/verify-otp', {
        email: email.trim(),
        code: code.trim(),
        purpose: 'signup',
      });
      if (session?.accessToken) setSession(session);
      toast.success('Email confirmed.');
      // The session says which portal they belong to. Sending everyone to
      // the researcher application would be wrong for an agent who landed
      // here from a stale link.
      navigate(session?.user?.role === 'researcher' ? '/researcher/application' : '/', {
        replace: true,
      });
    } catch (err) {
      toast.error(err?.message || 'That code did not work');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-canvas">
      <div className="mx-auto w-full max-w-md px-4 py-12 sm:py-16">
        <img src={BRAND.logoUrl} alt={BRAND.name} className="mb-10 h-9 w-auto" />

        <span className="mb-4 grid size-11 place-items-center rounded-xl bg-forest-50 text-forest-700">
          <MailCheck className="size-5" />
        </span>

        <h1 className="text-2xl font-semibold text-ink">Confirm your email</h1>
        <p className="mt-2 max-w-prose text-base text-slate-600">
          {sent
            ? `We sent a six-digit code to ${email}. It expires in ten minutes.`
            : 'Enter the address you registered with and we will send a fresh six-digit code.'}
        </p>

        <form onSubmit={verify} className="mt-7 grid gap-4">
          <Field label="Email address">
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              placeholder="you@university.edu.ng"
              required
            />
          </Field>

          {sent && (
            <Field label="Six-digit code">
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                required
              />
            </Field>
          )}

          {sent ? (
            <>
              <Button type="submit" loading={busy} disabled={code.length !== 6}>
                Confirm email
              </Button>
              <button
                type="button"
                onClick={send}
                className="justify-self-start text-base font-medium text-forest-700 hover:underline"
              >
                Send another code
              </button>
            </>
          ) : (
            <Button type="button" onClick={send} loading={busy}>
              Send me a code
            </Button>
          )}
        </form>

        <p className="mt-8 text-base text-slate-600">
          Already confirmed?{' '}
          <Link to="/login" className="font-medium text-forest-700 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}

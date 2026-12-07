import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { BRAND } from '@/lib/brand';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { useAuth } from '@/lib/auth';

/**
 * Create the account, then verify the address.
 *
 * Two steps on one page rather than two pages, because the gap between
 * them is sixty seconds and a redirect in the middle loses anyone whose
 * code arrives while they are still looking at the first screen.
 *
 * The account is not the application. All this produces is a sign-in;
 * the research application — institution, discipline, purpose — comes
 * next and is what an administrator actually reviews. Saying so here
 * stops a researcher believing they have applied when they have only
 * registered.
 */
export default function ResearcherRegisterPage() {
  const navigate = useNavigate();
  const setSession = useAuth((s) => s.setSession);

  const [step, setStep] = useState('account');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const createAccount = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/auth/signup', { email: email.trim(), password, role: 'researcher' });
      toast.success('Check your email for a six-digit code.');
      setStep('verify');
    } catch (err) {
      toast.error(err?.message || 'Could not create the account');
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
      navigate('/researcher/application');
    } catch (err) {
      toast.error(err?.message || 'That code did not work');
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    try {
      await api.post('/auth/resend-otp', { email: email.trim(), purpose: 'signup' });
      toast.success('A new code is on its way.');
    } catch (err) {
      toast.error(err?.message || 'Could not send another code');
    }
  };

  return (
    <main className="min-h-screen bg-canvas">
      <div className="mx-auto w-full max-w-md px-4 py-12 sm:py-16">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex items-center gap-3 text-left"
        >
          <img src={BRAND.logoUrl} alt="" className="h-11 w-auto max-w-[140px] object-contain object-left" />
        </button>

        <h1 className="mt-8 text-display font-semibold text-ink">
          {step === 'account' ? 'Researcher account' : 'Confirm your email'}
        </h1>
        <p className="mt-2 text-base text-slate-600">
          {step === 'account'
            ? 'This creates your sign-in. You will describe your research on the next step — that is what Heabron reviews.'
            : `We sent a six-digit code to ${email}.`}
        </p>

        {step === 'account' ? (
          <form onSubmit={createAccount} className="mt-7 grid gap-4">
            <Field label="Email" hint="Use your institutional address where you have one.">
              <Input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </Field>
            <Field label="Password" hint="At least 8 characters.">
              <Input
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </Field>
            <Button type="submit" loading={busy} className="mt-1">
              Create account
            </Button>
          </form>
        ) : (
          <form onSubmit={verify} className="mt-7 grid gap-4">
            <Field label="Six-digit code">
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                className="text-center text-lead tracking-[0.4em]"
                required
              />
            </Field>
            <Button type="submit" loading={busy}>
              Confirm email
            </Button>
            <div className="flex items-center justify-between text-base">
              <button type="button" onClick={resend} className="text-forest-700 hover:underline">
                Send another code
              </button>
              <p className="text-meta text-slate-500">
                Closed this page before the code arrived?{' '}
                <Link
                  to={`/verify-email?email=${encodeURIComponent(email.trim())}`}
                  className="font-medium text-forest-700 hover:underline"
                >
                  Confirm your email here
                </Link>
                .
              </p>
              <button
                type="button"
                onClick={() => setStep('account')}
                className="text-slate-600 hover:underline"
              >
                Change email
              </button>
            </div>
          </form>
        )}

        <p className="mt-8 border-t border-whisper pt-5 text-base text-slate-600">
          Already registered?{' '}
          <button
            type="button"
            onClick={() => navigate('/login')}
            className="font-medium text-forest-700 hover:underline"
          >
            Sign in
          </button>
        </p>
      </div>
    </main>
  );
}

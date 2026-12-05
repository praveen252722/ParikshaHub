import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, type Role } from '../lib/api';
import { homeFor, useAuth } from '../lib/auth';
import { Shell } from '../components/ui';

const DEMOS: Array<{ label: string; email: string; password: string; role: Role }> = [
  { label: 'Admin (quick login)', email: 'admin', password: 'admin', role: 'ADMIN' },
  { label: 'Admin (email)', email: 'admin@pariksha.gov.in', password: 'Admin@12345', role: 'ADMIN' },
  { label: 'Candidate', email: 'candidate@example.com', password: 'Candidate@123', role: 'CANDIDATE' },
  { label: 'Scanner', email: 'scanner@pariksha.gov.in', password: 'Scanner@123', role: 'SCANNER' },
  { label: 'Department', email: 'department@pariksha.gov.in', password: 'Department@123', role: 'DEPARTMENT' },
];

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nextParam = searchParams.get('next');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await api.login({ email, password });
      const user = response.user as Record<string, unknown>;
      const role = String(user.role) as Role;
      login({
        token: response.token,
        role,
        name: typeof user.name === 'string' ? user.name : undefined,
        email: typeof user.email === 'string' ? user.email : email,
        applicationId:
          typeof user.applicationId === 'string' ? user.applicationId : undefined,
        departmentId:
          typeof user.departmentId === 'string' ? user.departmentId : undefined,
      });
      const canUseNext =
        nextParam !== null &&
        nextParam.startsWith('/') &&
        !nextParam.startsWith('//') &&
        ((role === 'CANDIDATE' && nextParam.startsWith('/candidate')) ||
          ((role === 'ADMIN' || role === 'SUPER_ADMIN') && nextParam.startsWith('/admin')));
      navigate(canUseNext ? nextParam : homeFor(role));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign in failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <div className="mx-auto grid max-w-5xl gap-6 md:grid-cols-2">
        <div className="card">
          <h1 className="text-xl font-bold text-ink">Sign in</h1>
          <p className="mt-1 text-sm text-slate-500">
            Candidates sign in with their email. Staff can use their email or username. The demo
            administrator shortcut is <strong>admin / admin</strong>.
          </p>
          {nextParam !== null && nextParam.startsWith('/admin') ? (
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              The admin console requires a staff account. Sign in with the administrator username
              or email to continue.
            </div>
          ) : null}
          <form className="mt-5 space-y-4" onSubmit={submit}>
            <label className="block">
              <span className="label">Email or username</span>
              <input
                className="input"
                type="text"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com or admin"
                required
              />
            </label>
            <label className="block">
              <span className="label">Password</span>
              <input
                className="input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </label>
            {error === null ? null : (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                {error}
              </div>
            )}
            <button className="btn-primary w-full" disabled={busy}>
              {busy ? 'Signing in...' : 'Sign in'}
            </button>
          </form>
          <p className="mt-4 text-sm text-slate-500">
            New candidate?{' '}
            <Link
              className="font-semibold text-brand-600"
              to={nextParam ? `/register?next=${encodeURIComponent(nextParam)}` : '/register'}
            >
              Create an account
            </Link>
          </p>
        </div>

        <div className="card">
          <h2 className="text-lg font-bold text-ink">Demo accounts</h2>
          <p className="mt-1 text-sm text-slate-500">
            Seeded by <code className="rounded bg-slate-100 px-1">npm run seed</code>. Click to fill
            the form.
          </p>
          <div className="mt-4 space-y-2">
            {DEMOS.map((demo) => (
              <button
                key={demo.email}
                type="button"
                className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-left hover:border-brand-300 hover:bg-brand-50"
                onClick={() => {
                  setEmail(demo.email);
                  setPassword(demo.password);
                }}
              >
                <span>
                  <span className="block text-sm font-semibold text-ink">{demo.label}</span>
                  <span className="block text-xs text-slate-500">{demo.email}</span>
                </span>
                <span className="text-xs font-semibold text-brand-600">{demo.password}</span>
              </button>
            ))}
          </div>
          <p className="mt-4 text-xs text-slate-400">
            Administrator credentials are for the assessment demo only and must be rotated before any
            real deployment.
          </p>
        </div>
      </div>
    </Shell>
  );
}

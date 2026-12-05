import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Shell } from '../components/ui';

export function RegisterPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nextParam = searchParams.get('next');
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    mobile: '',
    password: '',
    dob: '2000-01-01',
    gender: 'FEMALE',
    category: 'GENERAL',
    pwdType: '',
  });
  const [isPwd, setIsPwd] = useState(false);
  const [scribeRequired, setScribeRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function update(key: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await api.register({
        ...form,
        pwdType: isPwd && form.pwdType.length > 0 ? form.pwdType : undefined,
        isPwd,
        scribeRequired,
      });
      const candidate = response.candidate as Record<string, unknown>;
      login({
        token: response.token,
        role: 'CANDIDATE',
        name: String(candidate.fullName ?? form.fullName),
        email: form.email,
        applicationId:
          typeof candidate.applicationId === 'string' ? candidate.applicationId : undefined,
      });
      const destination =
        nextParam !== null &&
        nextParam.startsWith('/candidate') &&
        !nextParam.startsWith('//')
          ? nextParam
          : '/candidate';
      navigate(destination);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Registration failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <div className="mx-auto max-w-2xl">
        <div className="card">
          <h1 className="text-xl font-bold text-ink">Create candidate account</h1>
          <p className="mt-1 text-sm text-slate-500">
            This is step one. You will choose district preferences and submit the application next.
          </p>
          <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={submit}>
            <label className="block sm:col-span-2">
              <span className="label">Full name</span>
              <input
                className="input"
                value={form.fullName}
                onChange={(e) => update('fullName', e.target.value)}
                required
                minLength={2}
              />
            </label>
            <label className="block">
              <span className="label">Email</span>
              <input
                className="input"
                type="email"
                value={form.email}
                onChange={(e) => update('email', e.target.value)}
                required
              />
            </label>
            <label className="block">
              <span className="label">Mobile</span>
              <input
                className="input"
                inputMode="numeric"
                pattern="[0-9]{10,15}"
                value={form.mobile}
                onChange={(e) => update('mobile', e.target.value)}
                required
              />
            </label>
            <label className="block">
              <span className="label">Password</span>
              <input
                className="input"
                type="password"
                value={form.password}
                onChange={(e) => update('password', e.target.value)}
                required
                minLength={8}
              />
            </label>
            <label className="block">
              <span className="label">Date of birth</span>
              <input
                className="input"
                type="date"
                value={form.dob}
                onChange={(e) => update('dob', e.target.value)}
                required
              />
            </label>
            <label className="block">
              <span className="label">Category</span>
              <select
                className="input"
                value={form.category}
                onChange={(e) => update('category', e.target.value)}
              >
                {['GENERAL', 'OBC', 'SC', 'ST', 'EWS', 'PWD', 'ESM'].map((category) => (
                  <option key={category}>{category}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="label">Gender</span>
              <select
                className="input"
                value={form.gender}
                onChange={(e) => update('gender', e.target.value)}
              >
                {['FEMALE', 'MALE', 'OTHER'].map((gender) => (
                  <option key={gender}>{gender}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={isPwd}
                onChange={(e) => setIsPwd(e.target.checked)}
              />
              Person with disability
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={scribeRequired}
                onChange={(e) => setScribeRequired(e.target.checked)}
              />
              Scribe required
            </label>
            {isPwd ? (
              <label className="block sm:col-span-2">
                <span className="label">Disability type</span>
                <input
                  className="input"
                  value={form.pwdType}
                  onChange={(e) => update('pwdType', e.target.value)}
                  placeholder="e.g. Locomotor"
                />
              </label>
            ) : null}
            {error === null ? null : (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-2">
                {error}
              </div>
            )}
            <div className="sm:col-span-2">
              <button className="btn-primary w-full" disabled={busy}>
                {busy ? 'Creating account...' : 'Create account'}
              </button>
            </div>
          </form>
          <p className="mt-4 text-sm text-slate-500">
            Already registered?{' '}
            <Link
              className="font-semibold text-brand-600"
              to={nextParam ? `/login?next=${encodeURIComponent(nextParam)}` : '/login'}
            >
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </Shell>
  );
}

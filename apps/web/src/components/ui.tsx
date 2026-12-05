import { useEffect, useRef, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { homeFor, useAuth } from '../lib/auth';

const STATUS_COLORS: Record<string, string> = {
  DRAFT: 'bg-slate-100 text-slate-700',
  OPEN: 'bg-emerald-100 text-emerald-800',
  UPCOMING: 'bg-sky-100 text-sky-800',
  CLOSED: 'bg-slate-100 text-slate-600',
  CLOSING_SOON: 'bg-amber-100 text-amber-800',
  NOT_GENERATED: 'bg-slate-100 text-slate-600',
  WAIVED: 'bg-sky-100 text-sky-800',
  INITIATED: 'bg-amber-100 text-amber-800',
  FEE_PENDING: 'bg-amber-100 text-amber-800',
  FEE_WAIVED: 'bg-sky-100 text-sky-800',
  FEE_PAID: 'bg-emerald-100 text-emerald-800',
  SUCCEEDED: 'bg-emerald-100 text-emerald-800',
  SENT: 'bg-emerald-100 text-emerald-800',
  READY: 'bg-emerald-100 text-emerald-800',
  PUBLISHED: 'bg-emerald-100 text-emerald-800',
  COMPLETED: 'bg-emerald-100 text-emerald-800',
  DELIVERED: 'bg-emerald-100 text-emerald-800',
  PENDING: 'bg-amber-100 text-amber-800',
  QUEUED: 'bg-amber-100 text-amber-800',
  RUNNING: 'bg-sky-100 text-sky-800',
  SENDING: 'bg-sky-100 text-sky-800',
  GENERATING: 'bg-sky-100 text-sky-800',
  FAILED: 'bg-rose-100 text-rose-800',
  REJECTED: 'bg-rose-100 text-rose-800',
  UPHELD: 'bg-amber-100 text-amber-800',
  REFUNDED: 'bg-emerald-100 text-emerald-800',
  SUPERSEDED: 'bg-slate-200 text-slate-600',
  ABSENT: 'bg-rose-100 text-rose-800',
  PRESENT: 'bg-emerald-100 text-emerald-800',
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`badge ${STATUS_COLORS[status] ?? 'bg-slate-100 text-slate-700'}`}>
      {status.replaceAll('_', ' ')}
    </span>
  );
}

export function ErrorBox({ error }: { error: string | null }) {
  if (error === null) {
    return null;
  }
  return (
    <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
      {error}
    </div>
  );
}

export function SuccessBox({ message }: { message: string | null }) {
  if (message === null) {
    return null;
  }
  return (
    <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
      {message}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  busy = false,
  tone = 'primary',
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  tone?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, busy, onCancel]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onCancel();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl"
      >
        <h2 id="confirm-dialog-title" className="text-lg font-bold text-ink">
          {title}
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">{message}</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={tone === 'danger' ? 'btn-danger' : 'btn-primary'}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'Please wait...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function MessageDialog({
  open,
  title,
  message,
  tone = 'info',
  onClose,
}: {
  open: boolean;
  title: string;
  message: string;
  tone?: 'info' | 'error' | 'success';
  onClose: () => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    buttonRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const titleTone =
    tone === 'error'
      ? 'text-rose-700'
      : tone === 'success'
        ? 'text-emerald-700'
        : 'text-ink';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="message-dialog-title"
        className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl"
      >
        <h2 id="message-dialog-title" className={`text-lg font-bold ${titleTone}`}>
          {title}
        </h2>
        <p className="mt-2 whitespace-pre-line text-sm leading-6 text-slate-600">{message}</p>
        <div className="mt-5 flex justify-end">
          <button ref={buttonRef} type="button" className="btn-primary" onClick={onClose}>
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-bold text-ink">{value}</p>
    </div>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint === undefined ? null : <span className="mt-1 block text-xs text-slate-400">{hint}</span>}
    </label>
  );
}

interface NavItem {
  to: string;
  label: string;
}

export function Shell({
  children,
  nav = [],
}: {
  children: ReactNode;
  nav?: NavItem[];
}) {
  const { session, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-4 px-4 py-3">
          <Link to="/" className="flex items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-600 text-sm font-bold text-white">
              PH
            </span>
            <span>
              <span className="block text-sm font-bold leading-4 text-ink">ParikshaHub</span>
              <span className="block text-[11px] text-slate-500">Saptagiri State Recruitment Board</span>
            </span>
          </Link>

          <nav className="flex flex-1 flex-wrap items-center gap-1">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/admin'}
                className={({ isActive }) =>
                  `rounded-lg px-3 py-2 text-sm font-medium ${
                    isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          {session === null ? (
            <div className="flex items-center gap-2">
              <Link to="/results" className="btn-secondary">
                Check result
              </Link>
              <Link to="/login" className="btn-primary">
                Sign in
              </Link>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <div className="text-right">
                <p className="text-sm font-semibold text-ink">{session.name ?? session.email}</p>
                <p className="text-[11px] uppercase tracking-wide text-slate-500">{session.role}</p>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  logout();
                  navigate('/login');
                }}
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
      <footer className="mx-auto max-w-7xl px-4 pb-8 pt-2 text-xs text-slate-400">
        ParikshaHub demo environment. Payment, SMS, WhatsApp, scanning and department systems are
        simulators.
      </footer>
    </div>
  );
}

export function roleHome(): string {
  return '/login';
}

export function useRoleHome(): string {
  const { session } = useAuth();
  return session === null ? roleHome() : homeFor(session.role);
}

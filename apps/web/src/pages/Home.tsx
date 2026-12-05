import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  api,
  type RecruitmentNotification,
  type Session,
} from '../lib/api';
import { homeFor, useAuth } from '../lib/auth';

const ICONS = {
  book: (
    <>
      <path d="M3 5.5A2.5 2.5 0 0 1 5.5 3H11v16H5.5A2.5 2.5 0 0 0 3 21.5V5.5Z" />
      <path d="M21 5.5A2.5 2.5 0 0 0 18.5 3H13v16h5.5a2.5 2.5 0 0 1 2.5 2.5V5.5Z" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  user: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </>
  ),
  register: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </>
  ),
  admit: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="8" cy="11" r="2" />
      <path d="M8 15h.01M13 10h5M13 14h5" />
    </>
  ),
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9a2.5 2.5 0 1 1 4.5 1.5c-.8.8-1.5 1.3-1.5 2.5" />
      <path d="M12 17h.01" />
    </>
  ),
  chevronRight: <path d="m9 18 6-6-6-6" />,
  arrowRight: <path d="M4 12h16M14 6l6 6-6 6" />,
  building: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="1" />
      <path d="M9 7h.01M15 7h.01M9 11h.01M15 11h.01M9 15h.01M15 15h.01M10 21v-3h4v3" />
    </>
  ),
  health: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M12 8v8M8 12h8" />
    </>
  ),
  leaf: (
    <>
      <path d="M20 4c-8 0-14 4-14 11a5 5 0 0 0 5 5c7 0 9-8 9-16Z" />
      <path d="M4 20c3-4 7-7 12-9" />
    </>
  ),
  briefcase: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18M10 12v2h4v-2" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20a6 6 0 0 1 12 0" />
      <path d="M16 5a3 3 0 0 1 0 6M17 14a5 5 0 0 1 4 5" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 10h18" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  check: <path d="m5 12 4 4L19 6" />,
  bell: (
    <>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
      <path d="M10 21h4" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 4 6v5c0 5 3.5 8 8 10 4.5-2 8-5 8-10V6l-8-3Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
  phone: (
    <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z" />
  ),
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  download: (
    <>
      <path d="M12 3v12M7 10l5 5 5-5" />
      <path d="M5 21h14" />
    </>
  ),
} as const;

type IconName = keyof typeof ICONS;

function Icon({ name, className = 'h-5 w-5' }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {ICONS[name]}
    </svg>
  );
}

const NAV_LINK =
  'rounded-lg px-3 py-2 text-[13px] font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatWindow(item: RecruitmentNotification): string {
  return `${formatDate(item.applicationStartAt)} – ${formatDate(item.applicationEndAt)}`;
}

function formatVacancies(value: number): string {
  return value.toLocaleString('en-IN');
}

type StatusTone = 'open' | 'closing' | 'upcoming' | 'closed';

function statusMeta(item: RecruitmentNotification): {
  label: string;
  className: string;
  icon: IconName;
  tone: StatusTone;
} {
  if (item.applicationStatus === 'OPEN' && item.closingSoon) {
    return {
      label: 'Closing soon',
      className: 'bg-amber-100 text-amber-800 ring-amber-200',
      icon: 'clock',
      tone: 'closing',
    };
  }
  switch (item.applicationStatus) {
    case 'OPEN':
      return {
        label: 'Applications open',
        className: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
        icon: 'check',
        tone: 'open',
      };
    case 'UPCOMING':
      return {
        label: 'Opening soon',
        className: 'bg-sky-100 text-sky-800 ring-sky-200',
        icon: 'clock',
        tone: 'upcoming',
      };
    case 'CLOSED':
      return {
        label: 'Applications closed',
        className: 'bg-slate-100 text-slate-600 ring-slate-200',
        icon: 'calendar',
        tone: 'closed',
      };
    default:
      return {
        label: 'Draft',
        className: 'bg-slate-100 text-slate-600 ring-slate-200',
        icon: 'calendar',
        tone: 'closed',
      };
  }
}

function departmentVisual(item: RecruitmentNotification): {
  icon: IconName;
  className: string;
} {
  const value = `${item.department} ${item.title}`.toLowerCase();
  if (value.includes('health')) {
    return { icon: 'health', className: 'bg-rose-50 text-rose-600' };
  }
  if (value.includes('forest')) {
    return { icon: 'leaf', className: 'bg-emerald-50 text-emerald-600' };
  }
  if (value.includes('revenue')) {
    return { icon: 'chart', className: 'bg-amber-50 text-amber-600' };
  }
  if (value.includes('public works')) {
    return { icon: 'briefcase', className: 'bg-violet-50 text-violet-600' };
  }
  return { icon: 'building', className: 'bg-brand-50 text-brand-600' };
}

function LogoMark({ className = 'h-11 w-11' }: { className?: string }) {
  return (
    <span
      className={`grid ${className} shrink-0 place-items-center rounded-xl bg-brand-600 text-white shadow-sm`}
    >
      <Icon name="book" className="h-6 w-6" />
    </span>
  );
}

function HeroIllustration() {
  return (
    <svg viewBox="0 0 440 340" className="h-auto w-full max-w-lg" aria-hidden="true">
      <defs>
        <linearGradient id="heroGlow" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0.04" />
        </linearGradient>
        <linearGradient id="heroCard" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#eff6ff" />
        </linearGradient>
        <linearGradient id="heroCap" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0f172a" />
          <stop offset="100%" stopColor="#1e3a8a" />
        </linearGradient>
      </defs>
      <circle cx="230" cy="170" r="150" fill="url(#heroGlow)" />
      <circle cx="355" cy="75" r="18" fill="#93c5fd" opacity="0.5" />
      <circle cx="95" cy="105" r="10" fill="#bfdbfe" opacity="0.6" />
      <path
        d="M70 250c40-30 90-45 150-45s110 15 150 45"
        fill="none"
        stroke="#93c5fd"
        strokeWidth="2"
        strokeDasharray="6 8"
        opacity="0.5"
      />
      <g transform="rotate(-4 220 180)">
        <rect
          x="105"
          y="80"
          width="230"
          height="170"
          rx="18"
          fill="url(#heroCard)"
          stroke="#bfdbfe"
          strokeWidth="2"
        />
        <rect x="125" y="100" width="190" height="130" rx="10" fill="#f8fbff" stroke="#dbeafe" />
        {[0, 1, 2, 3].map((row) => (
          <g key={row}>
            <rect
              x="143"
              y={120 + row * 26}
              width="16"
              height="16"
              rx="4"
              fill={row < 3 ? '#2563eb' : '#dbeafe'}
            />
            {row < 3 ? (
              <path
                d={`M147 ${128 + row * 26}l3 3 5-6`}
                stroke="#fff"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            ) : null}
            <rect
              x="170"
              y={124 + row * 26}
              width={row === 0 ? 110 : row === 1 ? 90 : row === 2 ? 118 : 70}
              height="7"
              rx="3.5"
              fill={row === 3 ? '#dbeafe' : '#bfdbfe'}
            />
          </g>
        ))}
      </g>
      <g transform="translate(275 55) rotate(8)">
        <path d="M0 35 55 10l55 25-55 25L0 35Z" fill="url(#heroCap)" />
        <path d="M20 47v16c0 8 18 14 35 14s35-6 35-14V47l-35 16-35-16Z" fill="#1e40af" />
        <path d="M110 35v38" stroke="#fbbf24" strokeWidth="3" strokeLinecap="round" />
        <circle cx="110" cy="76" r="5" fill="#fbbf24" />
      </g>
      <g transform="translate(68 235)">
        <rect x="0" y="14" width="70" height="14" rx="6" fill="#93c5fd" />
        <rect x="10" y="0" width="58" height="14" rx="6" fill="#bfdbfe" />
        <rect x="4" y="28" width="80" height="16" rx="7" fill="#60a5fa" />
      </g>
      <path
        d="m355 210 8-16 8 16 16 8-16 8-8 16-8-16-16-8 16-8Z"
        fill="#fbbf24"
        opacity="0.9"
      />
    </svg>
  );
}

function HeaderNavLink({
  label,
  href,
  onClick,
  className = '',
}: {
  label: string;
  href: string;
  onClick?: () => void;
  className?: string;
}) {
  const classes = `${NAV_LINK} text-slate-600 hover:bg-brand-50 hover:text-brand-700 ${className}`;
  if (href.startsWith('#')) {
    return (
      <a href={href} className={classes} onClick={onClick}>
        {label}
      </a>
    );
  }
  return (
    <Link to={href} className={classes} onClick={onClick}>
      {label}
    </Link>
  );
}

function PortalHeader({
  session,
  menuOpen,
  setMenuOpen,
  onLogout,
}: {
  session: Session | null;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  onLogout: () => void;
}) {
  const navItems = [
    { label: 'Recruitment Notifications', href: '#notifications' },
    { label: 'Apply Online', href: '#notifications' },
    {
      label: 'Admit Card',
      href: session?.role === 'CANDIDATE' ? '/candidate' : '/login?next=/candidate',
    },
    { label: 'Results', href: '/results' },
    { label: 'Helpdesk', href: '#helpdesk' },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 shadow-sm backdrop-blur">
      <div className="bg-brand-900 text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-1.5 text-[11px]">
          <span className="flex items-center gap-1.5">
            <Icon name="shield" className="h-3.5 w-3.5 text-blue-200" />
            An official portal of the Saptagiri State Recruitment Board
          </span>
          <span className="hidden text-blue-100 sm:inline">
            Helpline 1800-123-4567 · Mon–Sat, 9:30 AM–6:00 PM
          </span>
        </div>
      </div>

      <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3">
        <Link
          to="/"
          className="flex min-w-0 items-center gap-3 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          aria-label="ParikshaHub home"
        >
          <LogoMark />
          <span className="min-w-0">
            <span className="block truncate text-lg font-bold leading-5 tracking-tight text-ink">
              ParikshaHub
            </span>
            <span className="block truncate text-[11px] font-medium text-slate-500">
              Online Recruitment &amp; Examination Portal
            </span>
          </span>
        </Link>

        <nav className="hidden flex-1 items-center justify-center gap-0.5 xl:flex" aria-label="Primary">
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              `${NAV_LINK} ${
                isActive
                  ? 'bg-brand-50 text-brand-700'
                  : 'text-slate-600 hover:bg-brand-50 hover:text-brand-700'
              }`
            }
          >
            Home
          </NavLink>
          {navItems.map((item) => (
            <HeaderNavLink key={item.label} label={item.label} href={item.href} />
          ))}
        </nav>

        <div className="hidden items-center gap-2 xl:flex">
          {session === null ? (
            <>
              <Link to="/login" className="btn-secondary">
                <Icon name="user" className="h-4 w-4" />
                Candidate Login
              </Link>
              <Link to="/register" className="btn-primary">
                New Registration
              </Link>
            </>
          ) : (
            <>
              <Link to={homeFor(session.role)} className="btn-primary">
                Open portal
              </Link>
              <button type="button" className="btn-secondary" onClick={onLogout}>
                Sign out
              </button>
            </>
          )}
        </div>

        <button
          type="button"
          className="ml-auto inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 xl:hidden"
          aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={menuOpen}
          aria-controls="mobile-navigation"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <Icon name={menuOpen ? 'close' : 'menu'} className="h-5 w-5" />
        </button>
      </div>

      {menuOpen ? (
        <div id="mobile-navigation" className="border-t border-slate-200 bg-white px-4 py-3 xl:hidden">
          <nav className="mx-auto flex max-w-7xl flex-col gap-1" aria-label="Mobile">
            <NavLink
              to="/"
              end
              onClick={() => setMenuOpen(false)}
              className={({ isActive }) =>
                `rounded-lg px-3 py-2.5 text-sm font-semibold ${
                  isActive
                    ? 'bg-brand-50 text-brand-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`
              }
            >
              Home
            </NavLink>
            {navItems.map((item) => (
              <HeaderNavLink
                key={item.label}
                label={item.label}
                href={item.href}
                onClick={() => setMenuOpen(false)}
                className="block px-3 py-2.5 text-sm"
              />
            ))}
          </nav>
          <div className="mx-auto mt-3 flex max-w-7xl flex-col gap-2 border-t border-slate-100 pt-3">
            {session === null ? (
              <>
                <Link
                  to="/login"
                  className="btn-secondary w-full"
                  onClick={() => setMenuOpen(false)}
                >
                  <Icon name="user" className="h-4 w-4" />
                  Candidate Login
                </Link>
                <Link
                  to="/register"
                  className="btn-primary w-full"
                  onClick={() => setMenuOpen(false)}
                >
                  New Registration
                </Link>
              </>
            ) : (
              <>
                <Link
                  to={homeFor(session.role)}
                  className="btn-primary w-full"
                  onClick={() => setMenuOpen(false)}
                >
                  Open portal
                </Link>
                <button type="button" className="btn-secondary w-full" onClick={onLogout}>
                  Sign out
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}
    </header>
  );
}

function StatusPill({ item }: { item: RecruitmentNotification }) {
  const meta = statusMeta(item);
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ring-inset ${meta.className}`}
      title={
        item.closingSoon && item.daysUntilClose !== null
          ? `Closes in ${item.daysUntilClose} day${item.daysUntilClose === 1 ? '' : 's'}`
          : meta.label
      }
    >
      <Icon name={meta.icon} className="h-3.5 w-3.5" />
      {meta.label}
    </span>
  );
}

function Meta({
  icon,
  label,
  value,
}: {
  icon: IconName;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-2">
      <Icon name={icon} className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
      <span className="min-w-0">
        <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-400">
          {label}
        </span>
        <span className="mt-0.5 block text-xs font-semibold leading-5 text-slate-700">{value}</span>
      </span>
    </div>
  );
}

function ApplyAction({
  item,
  session,
  compact = false,
  onApply,
}: {
  item: RecruitmentNotification;
  session: Session | null;
  compact?: boolean;
  onApply: (item: RecruitmentNotification) => void;
}) {
  const base = compact
    ? 'btn px-3 py-2 text-xs'
    : 'btn px-4 py-2.5 text-sm';
  const staffBlocked = session !== null && session.role !== 'CANDIDATE';

  if (!item.isAcceptingApplications || staffBlocked) {
    const label = !item.isAcceptingApplications
      ? item.applicationStatus === 'UPCOMING'
        ? `Opens ${formatDate(item.applicationStartAt)}`
        : 'Applications closed'
      : 'Candidate login required';
    return (
      <button
        type="button"
        className={`${base} cursor-not-allowed bg-slate-100 text-slate-500`}
        disabled
        title={
          staffBlocked
            ? 'Sign in with a candidate account to apply for this recruitment.'
            : label
        }
      >
        {label}
      </button>
    );
  }

  if (session === null) {
    return (
      <button
        type="button"
        className={`${base} bg-brand-600 text-white hover:bg-brand-700`}
        onClick={() => onApply(item)}
      >
        Apply Now
        <Icon name="arrowRight" className="h-4 w-4" />
      </button>
    );
  }

  return (
    <Link
      to={`/candidate/apply/${encodeURIComponent(item.id)}`}
      className={`${base} bg-brand-600 text-white hover:bg-brand-700`}
    >
      Apply Now
      <Icon name="arrowRight" className="h-4 w-4" />
    </Link>
  );
}

function RecruitmentCard({
  item,
  session,
  onView,
  onApply,
}: {
  item: RecruitmentNotification;
  session: Session | null;
  onView: () => void;
  onApply: (item: RecruitmentNotification) => void;
}) {
  const visual = departmentVisual(item);
  return (
    <article className="group rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-brand-200 hover:shadow-md sm:p-5">
      <div className="flex gap-3 sm:gap-4">
        <span
          className={`hidden h-14 w-14 shrink-0 place-items-center rounded-2xl sm:grid ${visual.className}`}
        >
          <Icon name={visual.icon} className="h-7 w-7" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-base font-bold leading-snug text-ink sm:text-lg">
                {item.title}
              </h3>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                <span className="font-medium text-slate-600">
                  Notification No. {item.notificationNumber}
                </span>
                <span className="hidden text-slate-300 sm:inline">|</span>
                <span>{item.department}</span>
              </p>
            </div>
            <StatusPill item={item} />
          </div>

          <div className="mt-4 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3">
            <Meta icon="users" label="Vacancies" value={formatVacancies(item.totalVacancies)} />
            <Meta icon="calendar" label="Application window" value={formatWindow(item)} />
            <Meta icon="calendar" label="Examination" value={formatDate(item.examDate)} />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-secondary px-3 py-2 text-xs"
              onClick={onView}
            >
              View Details
            </button>
            <ApplyAction item={item} session={session} compact onApply={onApply} />
            {item.closingSoon && item.applicationStatus === 'OPEN' ? (
              <span className="ml-auto hidden text-[11px] font-semibold text-amber-700 sm:inline">
                Last date {formatDate(item.applicationEndAt)}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}

function RecruitmentModal({
  item,
  session,
  onClose,
  onApply,
}: {
  item: RecruitmentNotification;
  session: Session | null;
  onClose: () => void;
  onApply: (item: RecruitmentNotification) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [onClose]);

  const meta = statusMeta(item);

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
        aria-labelledby="recruitment-modal-title"
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ring-inset ${meta.className}`}
            >
              <Icon name={meta.icon} className="h-3.5 w-3.5" />
              {meta.label}
            </span>
            <h2
              id="recruitment-modal-title"
              className="mt-3 text-xl font-bold leading-snug text-ink sm:text-2xl"
            >
              {item.title}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Notification No. {item.notificationNumber} · {item.department}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            onClick={onClose}
            aria-label="Close recruitment details"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 grid gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
          <Meta icon="building" label="Department" value={item.department} />
          <Meta icon="users" label="Total vacancies" value={formatVacancies(item.totalVacancies)} />
          <Meta icon="calendar" label="Application window" value={formatWindow(item)} />
          <Meta icon="calendar" label="Examination date" value={formatDate(item.examDate)} />
          {item.postId === null ? null : (
            <Meta icon="briefcase" label="Post ID" value={item.postId} />
          )}
          <Meta icon="clock" label="Application status" value={meta.label} />
        </div>

        <div className="mt-5">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
            About this recruitment
          </h3>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            {item.description ??
              'No additional description has been published for this notification.'}
          </p>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          <ApplyAction item={item} session={session} onApply={onApply} />
          {session === null ? (
            <Link to="/register" className="btn-secondary" onClick={onClose}>
              New registration
            </Link>
          ) : null}
          <button type="button" className="btn-secondary sm:ml-auto" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="mt-3 text-xs text-slate-400">
          Always read the official notification and verify eligibility before applying.
        </p>
      </div>
    </div>
  );
}

function ApplyAuthModal({
  item,
  onClose,
}: {
  item: RecruitmentNotification;
  onClose: () => void;
}) {
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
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
  }, [onClose]);

  const next = encodeURIComponent(`/candidate/apply/${item.id}`);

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
        aria-labelledby="apply-auth-title"
        className="w-full max-w-lg rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-1 text-[11px] font-bold text-brand-700">
              <Icon name="shield" className="h-3.5 w-3.5" />
              Secure candidate access
            </span>
            <h2 id="apply-auth-title" className="mt-3 text-xl font-bold text-ink">
              Sign in to apply
            </h2>
            <p className="mt-1 text-sm leading-6 text-slate-600">
              You need a candidate account to apply for{' '}
              <strong className="text-ink">{item.title}</strong>. Your selected recruitment will be
              preserved after registration or login.
            </p>
          </div>
          <button
            type="button"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            onClick={onClose}
            aria-label="Close sign-in options"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <Link
            to={`/register?next=${next}`}
            className="group rounded-xl border border-brand-200 bg-brand-50/60 p-4 transition hover:border-brand-300 hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            onClick={onClose}
          >
            <span className="grid h-10 w-10 place-items-center rounded-lg bg-white text-brand-600 shadow-sm">
              <Icon name="register" className="h-5 w-5" />
            </span>
            <span className="mt-3 block text-sm font-bold text-ink">
              New Candidate Registration
            </span>
            <span className="mt-1 block text-xs leading-5 text-slate-500">
              Create a candidate account, then continue to this application.
            </span>
          </Link>
          <Link
            to={`/login?next=${next}`}
            className="group rounded-xl border border-slate-200 p-4 transition hover:border-brand-200 hover:bg-brand-50/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            onClick={onClose}
          >
            <span className="grid h-10 w-10 place-items-center rounded-lg bg-slate-100 text-slate-600 group-hover:bg-white">
              <Icon name="user" className="h-5 w-5" />
            </span>
            <span className="mt-3 block text-sm font-bold text-ink">Existing Candidate Login</span>
            <span className="mt-1 block text-xs leading-5 text-slate-500">
              Sign in with your registered email and continue the application.
            </span>
          </Link>
        </div>

        <div className="mt-5 flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <p className="text-xs text-slate-400">
            Your application is saved against your candidate account.
          </p>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Continue browsing
          </button>
        </div>
      </div>
    </div>
  );
}

function QuickLinks({ session }: { session: Session | null }) {
  const links: Array<{ label: string; icon: IconName; to?: string; href?: string }> = [
    { label: 'Candidate Login', icon: 'user', to: '/login' },
    { label: 'New Registration', icon: 'register', to: '/register' },
    {
      label: 'Download Admit Card',
      icon: 'admit',
      to: session?.role === 'CANDIDATE' ? '/candidate' : '/login?next=/candidate',
    },
    { label: 'Check Results', icon: 'chart', to: '/results' },
    { label: 'Helpdesk / Support', icon: 'help', href: '#helpdesk' },
  ];

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="flex items-center gap-2 text-base font-bold text-ink">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-50 text-brand-600">
          <Icon name="grid" className="h-4 w-4" />
        </span>
        Quick Links
      </h2>
      <div className="mt-2 divide-y divide-slate-100">
        {links.map((link) => {
          const content = (
            <>
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 transition group-hover:bg-brand-100">
                <Icon name={link.icon} className="h-4 w-4" />
              </span>
              <span className="flex-1 text-sm font-semibold text-slate-700 group-hover:text-brand-700">
                {link.label}
              </span>
              <Icon
                name="chevronRight"
                className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-500"
              />
            </>
          );
          const className =
            'group flex items-center gap-3 rounded-xl px-1 py-2.5 transition hover:bg-brand-50/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';
          return link.to !== undefined ? (
            <Link key={link.label} to={link.to} className={className}>
              {content}
            </Link>
          ) : (
            <a key={link.label} href={link.href} className={className}>
              {content}
            </a>
          );
        })}
      </div>
    </div>
  );
}

type AnnouncementTone = 'warning' | 'info' | 'success' | 'muted';

function buildAnnouncements(items: RecruitmentNotification[]): Array<{
  text: string;
  tone: AnnouncementTone;
}> {
  const now = Date.now();
  const sorted = [...items].sort(
    (a, b) => new Date(a.applicationEndAt).getTime() - new Date(b.applicationEndAt).getTime(),
  );
  const announcements: Array<{ text: string; tone: AnnouncementTone }> = [];

  for (const item of sorted) {
    if (item.applicationStatus === 'OPEN' && item.closingSoon) {
      announcements.push({
        tone: 'warning',
        text: `Last date for ${item.title} is ${formatDate(item.applicationEndAt)}.`,
      });
    }
  }
  for (const item of sorted) {
    if (item.applicationStatus === 'UPCOMING') {
      announcements.push({
        tone: 'info',
        text: `Applications for ${item.title} open on ${formatDate(item.applicationStartAt)}.`,
      });
    }
  }
  for (const item of sorted) {
    if (item.applicationStatus === 'OPEN' && !item.closingSoon) {
      announcements.push({
        tone: 'success',
        text: `${item.title}: applications are open until ${formatDate(item.applicationEndAt)}.`,
      });
    }
  }
  for (const item of sorted) {
    if (item.applicationStatus === 'CLOSED') {
      announcements.push({
        tone: 'muted',
        text: `${item.title}: applications closed on ${formatDate(item.applicationEndAt)}.`,
      });
    }
  }

  const exam = sorted
    .filter(
      (item) =>
        item.applicationStatus !== 'CLOSED' && new Date(item.examDate).getTime() > now,
    )
    .sort((a, b) => new Date(a.examDate).getTime() - new Date(b.examDate).getTime())[0];
  if (exam !== undefined) {
    announcements.push({
      tone: 'info',
      text: `${exam.title} examination is scheduled for ${formatDate(exam.examDate)}.`,
    });
  }

  return announcements.slice(0, 4);
}

const TONE_DOT: Record<AnnouncementTone, string> = {
  warning: 'bg-amber-500',
  info: 'bg-sky-500',
  success: 'bg-emerald-500',
  muted: 'bg-slate-300',
};

function Announcements({
  items,
  loading,
}: {
  items: RecruitmentNotification[];
  loading: boolean;
}) {
  const announcements = useMemo(() => buildAnnouncements(items), [items]);

  return (
    <div className="rounded-2xl border border-brand-100 bg-brand-50/70 p-5">
      <h2 className="flex items-center gap-2 text-base font-bold text-ink">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-white text-brand-600 shadow-sm">
          <Icon name="bell" className="h-4 w-4" />
        </span>
        Important Announcements
      </h2>
      {loading ? (
        <div className="mt-4 space-y-3" aria-hidden="true">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-4 animate-pulse rounded bg-brand-100" />
          ))}
        </div>
      ) : announcements.length === 0 ? (
        <p className="mt-4 text-sm leading-6 text-slate-600">
          No announcements at this time. Published recruitment updates will appear here.
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {announcements.map((announcement, index) => (
            <li key={`${announcement.text}-${index}`} className="flex gap-2.5 text-sm leading-6 text-slate-700">
              <span
                className={`mt-2 h-2 w-2 shrink-0 rounded-full ${TONE_DOT[announcement.tone]}`}
                aria-hidden="true"
              />
              <span>{announcement.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HelpdeskSection() {
  return (
    <section
      id="helpdesk"
      className="mt-8 scroll-mt-28 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8"
    >
      <div className="grid gap-6 md:grid-cols-[1.15fr_1fr] md:items-center">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-600">
            Helpdesk
          </p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-ink">
            Need help with your application?
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-6 text-slate-600">
            For registration, fee payment, admit card or result queries, contact the official
            helpdesk with your application number and registered mobile number.
          </p>
          <p className="mt-3 text-xs font-medium text-slate-500">
            Monday–Saturday, 9:30 AM–6:00 PM · Excluding public holidays
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <a
            href="mailto:helpdesk@pariksha.gov.in"
            className="group rounded-xl border border-slate-200 p-4 transition hover:border-brand-200 hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-50 text-brand-600 group-hover:bg-white">
              <Icon name="mail" className="h-4 w-4" />
            </span>
            <span className="mt-3 block text-[10px] font-bold uppercase tracking-wide text-slate-400">
              Email
            </span>
            <span className="mt-0.5 block text-sm font-semibold text-ink">
              helpdesk@pariksha.gov.in
            </span>
          </a>
          <a
            href="tel:18001234567"
            className="group rounded-xl border border-slate-200 p-4 transition hover:border-brand-200 hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-50 text-brand-600 group-hover:bg-white">
              <Icon name="phone" className="h-4 w-4" />
            </span>
            <span className="mt-3 block text-[10px] font-bold uppercase tracking-wide text-slate-400">
              Helpline
            </span>
            <span className="mt-0.5 block text-sm font-semibold text-ink">1800-123-4567</span>
          </a>
        </div>
      </div>
    </section>
  );
}

function PortalFooter() {
  return (
    <footer className="border-t border-brand-800 bg-brand-900 text-blue-100">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-9 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/10 text-white">
              <Icon name="book" className="h-5 w-5" />
            </span>
            <span>
              <span className="block text-base font-bold text-white">ParikshaHub</span>
              <span className="block text-xs text-blue-200">
                Online Recruitment &amp; Examination Portal
              </span>
            </span>
          </div>
          <p className="mt-4 max-w-sm text-xs leading-6 text-blue-200">
            A unified portal for government recruitment notifications, online applications, admit
            cards, examinations and published results.
          </p>
        </div>
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wide text-blue-200">Portal</h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li><a href="#notifications" className="hover:text-white">Recruitment notifications</a></li>
            <li><Link to="/results" className="hover:text-white">Results</Link></li>
            <li><a href="#helpdesk" className="hover:text-white">Helpdesk</a></li>
            <li><Link to="/login" className="hover:text-white">Candidate login</Link></li>
          </ul>
        </div>
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wide text-blue-200">Contact</h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li className="flex items-center gap-2"><Icon name="mail" className="h-4 w-4 text-blue-300" /> helpdesk@pariksha.gov.in</li>
            <li className="flex items-center gap-2"><Icon name="phone" className="h-4 w-4 text-blue-300" /> 1800-123-4567</li>
            <li className="flex items-center gap-2"><Icon name="shield" className="h-4 w-4 text-blue-300" /> Official government portal</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-[11px] text-blue-200/80">
          <span>© 2026 Saptagiri State Recruitment Board. All rights reserved.</span>
          <span>Demonstration environment — payment, SMS, WhatsApp and scanning are simulators.</span>
        </div>
      </div>
    </footer>
  );
}

function NotificationSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <div
          key={index}
          className="animate-pulse rounded-2xl border border-slate-200 bg-white p-5"
        >
          <div className="h-5 w-2/3 rounded bg-slate-100" />
          <div className="mt-3 h-4 w-1/2 rounded bg-slate-100" />
          <div className="mt-5 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3">
            <div className="h-9 rounded bg-slate-100" />
            <div className="h-9 rounded bg-slate-100" />
            <div className="h-9 rounded bg-slate-100" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function HomePage() {
  const { session, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [items, setItems] = useState<RecruitmentNotification[]>([]);
  const [allItems, setAllItems] = useState<RecruitmentNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [selected, setSelected] = useState<RecruitmentNotification | null>(null);
  const [authTarget, setAuthTarget] = useState<RecruitmentNotification | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const response = await api.recruitments(submittedQuery);
        if (cancelled) {
          return;
        }
        setItems(response.items);
        if (submittedQuery.length === 0) {
          setAllItems(response.items);
        }
      } catch (cause) {
        if (cancelled) {
          return;
        }
        setError(
          cause instanceof Error
            ? cause.message
            : 'Could not load recruitment notifications. Please try again.',
        );
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [submittedQuery, reloadKey]);

  const visibleItems = useMemo(
    () => (showAll || submittedQuery.length > 0 ? items : items.slice(0, 4)),
    [items, showAll, submittedQuery],
  );

  const countLabel = loading
    ? 'Loading published notifications…'
    : submittedQuery.length > 0
      ? `${items.length} result${items.length === 1 ? '' : 's'} for “${submittedQuery}”`
      : `${items.length} published notification${items.length === 1 ? '' : 's'}`;

  function submitSearch(event: React.FormEvent) {
    event.preventDefault();
    setSubmittedQuery(query.trim());
    setShowAll(false);
    window.setTimeout(() => {
      document
        .getElementById('notifications')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
  }

  function clearSearch() {
    setQuery('');
    setSubmittedQuery('');
    setShowAll(false);
  }

  function handleLogout() {
    logout();
    setMenuOpen(false);
    navigate('/');
  }

  return (
    <div className="min-h-screen bg-slate-50 text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-brand-700 focus:shadow-lg"
      >
        Skip to main content
      </a>

      <PortalHeader
        session={session}
        menuOpen={menuOpen}
        setMenuOpen={setMenuOpen}
        onLogout={handleLogout}
      />

      <section className="relative overflow-hidden bg-gradient-to-br from-[#0b2a6b] via-[#123f9c] to-[#2563eb] text-white">
        <div
          className="pointer-events-none absolute inset-0"
          aria-hidden="true"
          style={{
            backgroundImage:
              'radial-gradient(circle at 20% 20%, rgba(255,255,255,0.12) 0, transparent 28%), radial-gradient(circle at 80% 10%, rgba(96,165,250,0.28) 0, transparent 30%), radial-gradient(circle at 70% 90%, rgba(37,99,235,0.35) 0, transparent 35%)',
          }}
        />
        <div className="relative mx-auto grid max-w-7xl gap-8 px-4 py-10 lg:grid-cols-[1.35fr_1fr] lg:items-center lg:py-14">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-blue-200">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
              Saptagiri State Recruitment Board
            </p>
            <h1 className="mt-3 max-w-3xl text-3xl font-bold leading-tight tracking-tight sm:text-4xl lg:text-[2.7rem]">
              Government Recruitment &amp; Examination Portal
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-blue-100 sm:text-base">
              Discover official recruitment notifications, apply online, download admit cards and
              check published results — all in one secure portal for government and public-sector
              recruitment.
            </p>

            <form
              className="mt-6 flex flex-col gap-2 rounded-2xl bg-white p-2 shadow-2xl shadow-brand-950/25 sm:flex-row"
              onSubmit={submitSearch}
              role="search"
            >
              <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2 sm:px-3">
                <Icon name="search" className="h-5 w-5 shrink-0 text-slate-400" />
                <span className="sr-only">Search recruitment notifications</span>
                <input
                  className="h-11 w-full min-w-0 border-0 bg-transparent text-sm text-ink outline-none placeholder:text-slate-400 focus:ring-0"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search by title, department or notification number..."
                  aria-label="Search recruitment notifications"
                />
                {query.length > 0 ? (
                  <button
                    type="button"
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                    onClick={clearSearch}
                    aria-label="Clear search"
                  >
                    <Icon name="close" className="h-4 w-4" />
                  </button>
                ) : null}
              </label>
              <button
                type="submit"
                className="btn bg-brand-600 px-6 text-white hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-700"
              >
                Search
              </button>
            </form>

            <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium text-blue-100">
              <span className="flex items-center gap-1.5">
                <Icon name="check" className="h-4 w-4 text-emerald-300" />
                Official notifications
              </span>
              <span className="flex items-center gap-1.5">
                <Icon name="shield" className="h-4 w-4 text-blue-200" />
                Secure candidate login
              </span>
              <span className="flex items-center gap-1.5">
                <Icon name="chart" className="h-4 w-4 text-blue-200" />
                Transparent results
              </span>
            </div>
          </div>

          <div className="hidden justify-center lg:flex">
            <HeroIllustration />
          </div>
        </div>
      </section>

      <main id="main-content" className="mx-auto max-w-7xl px-4 py-8 sm:py-10">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
          <section id="notifications" className="scroll-mt-28">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-600">
                  Official notifications
                </p>
                <h2 className="mt-1 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                  Latest Recruitment Notifications
                </h2>
                <p className="mt-1 text-sm text-slate-500" aria-live="polite">
                  {countLabel}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold text-slate-500">
                  {[
                    { label: 'Open', dot: 'bg-emerald-500' },
                    { label: 'Closing soon', dot: 'bg-amber-500' },
                    { label: 'Upcoming', dot: 'bg-sky-500' },
                    { label: 'Closed', dot: 'bg-slate-400' },
                  ].map((item) => (
                    <span key={item.label} className="flex items-center gap-1.5">
                      <span
                        className={`h-2 w-2 rounded-full ${item.dot}`}
                        aria-hidden="true"
                      />
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
              {items.length > 4 && submittedQuery.length === 0 ? (
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 transition hover:text-brand-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  onClick={() => setShowAll(!showAll)}
                >
                  {showAll ? 'Show less' : 'View all'}
                  <Icon
                    name={showAll ? 'chevronRight' : 'arrowRight'}
                    className={`h-4 w-4 transition ${showAll ? '-rotate-90' : ''}`}
                  />
                </button>
              ) : null}
            </div>

            {submittedQuery.length > 0 ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-brand-50 px-3 py-1 font-semibold text-brand-700">
                  Search: “{submittedQuery}”
                </span>
                <button
                  type="button"
                  className="font-semibold text-slate-500 underline-offset-2 hover:text-brand-700 hover:underline"
                  onClick={clearSearch}
                >
                  Clear search
                </button>
              </div>
            ) : null}

            <div className="mt-4 space-y-4">
              {loading ? (
                <NotificationSkeleton />
              ) : error !== null ? (
                <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700">
                  <p className="font-semibold">Could not load recruitment notifications.</p>
                  <p className="mt-1">{error}</p>
                  <button
                    type="button"
                    className="btn-secondary mt-3"
                    onClick={() => setReloadKey((value) => value + 1)}
                  >
                    Try again
                  </button>
                </div>
              ) : visibleItems.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
                  <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-brand-50 text-brand-600">
                    <Icon name="search" className="h-5 w-5" />
                  </div>
                  <h3 className="mt-3 text-base font-bold text-ink">No notifications found</h3>
                  <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-500">
                    {submittedQuery.length > 0
                      ? `No published notification matches “${submittedQuery}”. Try a different title, department or notification number.`
                      : 'The board has not published any recruitment notifications yet. Please check back soon.'}
                  </p>
                  {submittedQuery.length > 0 ? (
                    <button
                      type="button"
                      className="btn-secondary mt-4"
                      onClick={clearSearch}
                    >
                      Clear search
                    </button>
                  ) : null}
                </div>
              ) : (
                visibleItems.map((item) => (
                  <RecruitmentCard
                    key={item.id}
                    item={item}
                    session={session}
                    onView={() => setSelected(item)}
                    onApply={(target) => {
                      setSelected(null);
                      setAuthTarget(target);
                    }}
                  />
                ))
              )}
            </div>
          </section>

          <aside className="space-y-5">
            <QuickLinks session={session} />
            <Announcements
              items={allItems}
              loading={loading && allItems.length === 0}
            />
          </aside>
        </div>

        <HelpdeskSection />
      </main>

      <PortalFooter />

      {selected === null ? null : (
        <RecruitmentModal
          item={selected}
          session={session}
          onClose={() => setSelected(null)}
          onApply={(target) => {
            setSelected(null);
            setAuthTarget(target);
          }}
        />
      )}

      {authTarget === null ? null : (
        <ApplyAuthModal item={authTarget} onClose={() => setAuthTarget(null)} />
      )}
    </div>
  );
}

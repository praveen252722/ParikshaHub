import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  api,
  type CentreOption,
  type CentreSlot,
  type ExamState,
  type SelectionOptions,
} from '../lib/api';
import {
  ConfirmDialog,
  ErrorBox,
  Shell,
  StatusBadge,
  SuccessBox,
} from '../components/ui';

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

function reportingTime(startsAt: string): string {
  return formatDateTime(new Date(new Date(startsAt).getTime() - 30 * 60 * 1000).toISOString());
}

export function CentreSelectionPage() {
  const { applicationId } = useParams<{ applicationId: string }>();
  const location = useLocation();
  const navigationState = location.state as
    | { submitted?: boolean; applicationNumber?: string }
    | null;
  const [exam, setExam] = useState<ExamState | null>(null);
  const [options, setOptions] = useState<SelectionOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(
    navigationState?.submitted === true
      ? `Application ${navigationState.applicationNumber ?? ''} submitted successfully. Choose your examination centre and shift below.`
      : null,
  );
  const [selected, setSelected] = useState<{
    centre: CentreOption['centre'];
    slot: CentreSlot;
  } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reserving, setReserving] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (applicationId === undefined) {
      setError('Application is missing from the address.');
      setLoading(false);
      return;
    }
    let cancelled = false;

    async function load() {
      for (let attempt = 0; attempt < 30; attempt += 1) {
        try {
          const [state, selection] = await Promise.all([
            api.examState(applicationId as string),
            api.selectionOptions(applicationId as string),
          ]);
          if (cancelled) return;
          setExam(state);
          setOptions(selection);
          setLoading(false);
          setError(null);
          return;
        } catch (cause) {
          const status =
            typeof cause === 'object' && cause !== null && 'status' in cause
              ? Number((cause as { status: number }).status)
              : 0;
          if (status === 403 || status === 404) {
            if (!cancelled) {
              setError(cause instanceof Error ? cause.message : 'Could not load examination details');
              setLoading(false);
            }
            return;
          }
          if (attempt === 29) {
            if (!cancelled) {
              setError(
                cause instanceof Error
                  ? cause.message
                  : 'Your examination record is still being prepared. Please refresh in a moment.',
              );
              setLoading(false);
            }
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 900));
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [applicationId]);

  useEffect(() => {
    if (applicationId === undefined || exam?.allocation === null || exam?.allocation === undefined) {
      return;
    }
    if (exam.admitCard.status === 'READY' || exam.admitCard.status === 'FAILED') {
      return;
    }
    const timer = window.setInterval(() => {
      void api
        .examState(applicationId)
        .then((state) => setExam(state))
        .catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [applicationId, exam?.allocation?.id, exam?.admitCard.status]);

  async function refresh() {
    if (applicationId === undefined) return;
    try {
      const [state, selection] = await Promise.all([
        api.examState(applicationId),
        api.selectionOptions(applicationId),
      ]);
      setExam(state);
      setOptions(selection);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not refresh examination details');
    }
  }

  async function reserve() {
    if (applicationId === undefined || selected === null) return;
    setReserving(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.reserveSelection(applicationId, {
        centreId: selected.centre.id,
        shiftId: selected.slot.shiftId,
      });
      setConfirmOpen(false);
      setMessage(
        result.alreadyReserved
          ? 'Your seat was already reserved. The confirmed centre and shift are shown below.'
          : `Seat reserved at ${result.centre.name}. Your admit card is being generated.`,
      );
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reserve the selected seat');
    } finally {
      setReserving(false);
    }
  }

  async function downloadAdmitCard() {
    if (applicationId === undefined) return;
    setDownloading(true);
    setError(null);
    try {
      const response = await api.admitCardUrl(applicationId);
      if (typeof response.url === 'string' && response.url.length > 0) {
        window.open(response.url, '_blank', 'noopener');
      } else {
        setMessage(`Admit card is ${String(response.status ?? 'not ready')}.`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not download the admit card');
    } finally {
      setDownloading(false);
    }
  }

  if (loading) {
    return (
      <Shell nav={[{ to: '/candidate', label: 'Candidate dashboard' }]}>
        <div className="card text-sm text-slate-500">
          Preparing your examination selection. This usually takes a few seconds...
        </div>
      </Shell>
    );
  }

  if (applicationId === undefined || exam === null || options === null) {
    return (
      <Shell nav={[{ to: '/candidate', label: 'Candidate dashboard' }]}>
        <ErrorBox error={error ?? 'Examination selection is not available'} />
        <div className="mt-4 flex gap-2">
          <button type="button" className="btn-secondary" onClick={() => void refresh()}>
            Try again
          </button>
          <Link to="/candidate" className="btn-secondary">
            Back to dashboard
          </Link>
        </div>
      </Shell>
    );
  }

  const allocation = exam.allocation;
  const accessible =
    options.snapshot.groundFloorRequired || options.snapshot.isPwd
      ? 'Ground-floor seating requested'
      : 'No ground-floor request';
  const scribe = options.snapshot.scribeRequired ? 'Scribe required' : 'No scribe';

  const availableCentres = options.centres
    .map((entry) => ({
      ...entry,
      slots: entry.slots.filter((slot) => slot.availableSeats > 0),
    }))
    .filter((entry) => entry.slots.length > 0);

  return (
    <Shell nav={[{ to: '/candidate', label: 'Candidate dashboard' }, { to: '/results', label: 'Results' }]}>
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Link to="/candidate" className="text-sm font-semibold text-brand-600 hover:text-brand-700">
              ← Back to candidate dashboard
            </Link>
            <h1 className="mt-2 text-2xl font-bold text-ink">Examination centre &amp; shift</h1>
            <p className="mt-1 text-sm text-slate-500">
              Application {options.snapshot.applicationNumber} · {options.snapshot.recruitmentTitle ?? 'Recruitment'}
            </p>
          </div>
          <button type="button" className="btn-secondary" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>

        <div aria-live="polite" className="space-y-3">
          <ErrorBox error={error} />
          <SuccessBox message={message} />
        </div>

        <section className="card">
          <div className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Notification</p>
              <p className="mt-1 font-semibold text-slate-700">
                {options.snapshot.notificationNumber ?? '—'}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Accessibility</p>
              <p className="mt-1 font-semibold text-slate-700">{accessible} · {scribe}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Allocation</p>
              <p className="mt-1 font-semibold text-slate-700">
                {allocation === null ? 'Not allocated' : 'Confirmed'}
              </p>
            </div>
          </div>
        </section>

        {allocation === null ? (
          <section className="space-y-4">
            <div>
              <h2 className="text-lg font-bold text-ink">Choose an available centre and shift</h2>
              <p className="mt-1 text-sm text-slate-500">
                Only centres in your three preferred districts are shown. Seats are reserved in
                application-time order and accessibility capacity is checked live.
              </p>
            </div>

            {availableCentres.length === 0 ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-800">
                <p className="font-bold">No examination slots are currently available.</p>
                <p className="mt-1">
                  The board allocation process will assign a centre. Please check again later or
                  contact the helpdesk.
                </p>
              </div>
            ) : (
              availableCentres.map((entry) => (
                <article key={entry.centre.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-ink">{entry.centre.name}</h3>
                      <p className="mt-1 text-xs text-slate-500">
                        Centre code {entry.centre.code} · {entry.centre.districtName}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {entry.centre.address ?? 'Address will be published by the board.'}
                      </p>
                    </div>
                    <span className="badge bg-brand-50 text-brand-700">
                      {entry.slots.length} shift{entry.slots.length === 1 ? '' : 's'} available
                    </span>
                  </div>

                  <div className="mt-4 grid gap-3 md:grid-cols-2">
                    {entry.slots.map((slot) => {
                      const disabled = slot.selectable !== true;
                      const reason =
                        slot.reason ??
                        (slot.priorityEligible === false
                          ? 'Earlier applicants have priority'
                          : slot.accessibilityEligible === false
                            ? 'Accessible seats are full'
                            : null);
                      return (
                        <div
                          key={slot.shiftId}
                          className={`rounded-xl border p-3 ${
                            disabled ? 'border-slate-200 bg-slate-50' : 'border-brand-200 bg-brand-50/40'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-sm font-bold text-ink">
                                {slot.code} · Day {slot.examDay} / Shift {slot.number}
                              </p>
                              <p className="mt-1 text-xs text-slate-600">
                                {formatDate(slot.startsAt)} · {formatDateTime(slot.startsAt)} –{' '}
                                {formatDateTime(slot.endsAt)}
                              </p>
                            </div>
                            <span
                              className={`badge ${
                                disabled
                                  ? 'bg-slate-100 text-slate-500'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {slot.availableSeats} seats
                            </span>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                            <span>Capacity {slot.capacity}</span>
                            <span>Ground floor {slot.groundFloorAvailable}</span>
                            <span>Scribe {slot.scribeAvailable}</span>
                            <span>Reporting {reportingTime(slot.startsAt)}</span>
                          </div>
                          {reason === null ? null : (
                            <p className="mt-2 text-[11px] font-semibold text-amber-700">{reason}</p>
                          )}
                          <button
                            type="button"
                            className={`btn mt-3 w-full ${disabled ? 'cursor-not-allowed bg-slate-200 text-slate-500' : 'bg-brand-600 text-white hover:bg-brand-700'}`}
                            disabled={disabled}
                            onClick={() => {
                              setSelected({ centre: entry.centre, slot });
                              setConfirmOpen(true);
                            }}
                          >
                            Select this slot
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </article>
              ))
            )}
          </section>
        ) : (
          <section className="card space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Confirmed allocation</p>
                <h2 className="mt-1 text-xl font-bold text-ink">{allocation.centre.name}</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Centre code {allocation.centre.code} · {allocation.centre.address ?? 'Address will be notified'}
                </p>
              </div>
              <span className="badge bg-emerald-100 text-emerald-800">Seat reserved</span>
            </div>
            <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Examination date</p>
                <p className="mt-1 font-semibold text-slate-700">{formatDate(allocation.shift.startsAt)}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Shift / timing</p>
                <p className="mt-1 font-semibold text-slate-700">
                  {allocation.shift.code} · {formatDateTime(allocation.shift.startsAt)} –{' '}
                  {formatDateTime(allocation.shift.endsAt)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Reporting time</p>
                <p className="mt-1 font-semibold text-slate-700">{reportingTime(allocation.shift.startsAt)}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Seat number</p>
                <p className="mt-1 font-semibold text-slate-700">{allocation.seatNumber}</p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-ink">Admit card</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Generated by the background worker. The QR code verifies the current card.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={exam.admitCard.status} />
                  {exam.admitCard.status === 'READY' ? (
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => void downloadAdmitCard()}
                      disabled={downloading}
                    >
                      {downloading ? 'Preparing...' : 'Download Admit Card'}
                    </button>
                  ) : (
                    <button type="button" className="btn-secondary" onClick={() => void refresh()}>
                      Refresh status
                    </button>
                  )}
                </div>
              </div>
              {exam.admitCard.status === 'READY' ? (
                <p className="mt-2 text-xs text-slate-500">
                  Version {exam.admitCard.version ?? 1}
                  {exam.admitCard.issuedAt === null || exam.admitCard.issuedAt === undefined
                    ? ''
                    : ` · Issued ${formatDateTime(exam.admitCard.issuedAt)}`}
                </p>
              ) : exam.admitCard.status === 'FAILED' ? (
                <p className="mt-2 text-xs text-rose-700">
                  Admit card generation failed. Please contact the helpdesk with your application number.
                </p>
              ) : (
                <p className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
                  Your admit card is being generated. This page updates automatically.
                </p>
              )}
            </div>
          </section>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Confirm this examination centre and shift?"
        message={
          selected === null
            ? ''
            : `${selected.centre.name} (${selected.centre.code}), ${formatDate(selected.slot.startsAt)}, ${formatDateTime(selected.slot.startsAt)} – ${formatDateTime(selected.slot.endsAt)}. The seat is reserved on a first-come basis within the application-time priority rules.`
        }
        confirmLabel="Reserve seat"
        busy={reserving}
        onConfirm={() => void reserve()}
        onCancel={() => setConfirmOpen(false)}
      />
    </Shell>
  );
}

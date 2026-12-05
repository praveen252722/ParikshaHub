import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  api,
  type ApplicationRecord,
  type CandidateProfile,
  type ExamState,
  type PaymentRecord,
} from '../lib/api';
import { ErrorBox, Shell, StatusBadge, SuccessBox } from '../components/ui';

interface District {
  id: string;
  code: string;
  name: string;
}

type ExamLookup = ExamState | { ready: false; message: string };

function formatDate(value: string | Date): string {
  return new Date(value).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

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

function rupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

function paymentFor(application: ApplicationRecord): PaymentRecord | undefined {
  return application.payments?.find(
    (payment) => payment.purpose === 'EXAM_FEE' && payment.status === 'SUCCEEDED',
  );
}

function applicationPaymentLabel(application: ApplicationRecord): string {
  if (application.status === 'FEE_WAIVED' || application.feePaise === 0) {
    return 'WAIVED';
  }
  const payment = paymentFor(application);
  if (payment !== undefined) {
    return payment.status;
  }
  return application.status === 'DRAFT' ? 'PENDING' : application.status;
}

export function CandidateDashboard() {
  const [me, setMe] = useState<Record<string, any> | null>(null);
  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [examStates, setExamStates] = useState<Record<string, ExamLookup>>({});
  const [districts, setDistricts] = useState<District[]>([]);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const candidate = me?.candidate as (CandidateProfile & { applications?: ApplicationRecord[] }) | null | undefined;

  const loadExamStates = useCallback(async (items: ApplicationRecord[]) => {
    const entries = await Promise.all(
      items.map(async (application) => {
        if (application.submittedAt === null) {
          return [application.id, null] as const;
        }
        try {
          return [application.id, await api.examState(application.id)] as const;
        } catch (cause) {
          return [
            application.id,
            {
              ready: false as const,
              message:
                cause instanceof Error
                  ? cause.message
                  : 'Your examination record is being prepared.',
            },
          ] as const;
        }
      }),
    );
    const next: Record<string, ExamLookup> = {};
    for (const [id, state] of entries) {
      if (state !== null) {
        next[id] = state;
      }
    }
    setExamStates(next);
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [meResponse, applicationResponse, districtResponse] = await Promise.all([
        api.me(),
        api.myApplications(),
        api.districts().catch(() => ({ districts: [] as District[] })),
      ]);
      setMe(meResponse);
      setApplications(applicationResponse.items);
      setDistricts(districtResponse.districts as District[]);
      const profile = (meResponse.candidate as CandidateProfile | null | undefined) ?? null;
      if (profile?.photoKey !== null && profile?.photoKey !== undefined) {
        try {
          const preview = await api.photoDownloadUrl(profile.photoKey);
          setPhotoUrl(preview.url);
        } catch {
          setPhotoUrl(null);
        }
      } else {
        setPhotoUrl(null);
      }
      await loadExamStates(applicationResponse.items);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load your dashboard');
    } finally {
      setLoading(false);
    }
  }, [loadExamStates]);

  useEffect(() => {
    void load();
  }, [load]);

  async function refreshAll() {
    setRefreshing(true);
    setMessage(null);
    try {
      await load();
      setMessage('Dashboard refreshed.');
    } finally {
      setRefreshing(false);
    }
  }

  async function refreshExam(applicationId: string) {
    setError(null);
    try {
      const state = await api.examState(applicationId);
      setExamStates((current) => ({ ...current, [applicationId]: state }));
      setMessage('Examination status refreshed.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not refresh examination status');
    }
  }

  async function downloadAdmitCard(applicationId: string) {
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
    }
  }

  function districtName(id: string): string {
    return districts.find((district) => district.id === id)?.name ?? id.slice(0, 8);
  }

  if (loading) {
    return (
      <Shell nav={[{ to: '/candidate', label: 'Candidate dashboard' }, { to: '/results', label: 'Results' }]}>
        <div className="card text-sm text-slate-500">Loading your candidate dashboard...</div>
      </Shell>
    );
  }

  return (
    <Shell nav={[{ to: '/candidate', label: 'Candidate dashboard' }, { to: '/results', label: 'Results' }]}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-ink">Candidate dashboard</h1>
            <p className="mt-1 text-sm text-slate-500">
              {candidate?.fullName ?? 'Candidate'} · {candidate?.email ?? ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/" className="btn-secondary">
              Browse recruitments
            </Link>
            <button type="button" className="btn-primary" onClick={() => void refreshAll()} disabled={refreshing}>
              {refreshing ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
        </div>

        <div aria-live="polite" className="space-y-3">
          <ErrorBox error={error} />
          <SuccessBox message={message} />
        </div>

        {candidate === null || candidate === undefined ? (
          <div className="card text-sm text-slate-500">Candidate profile not found.</div>
        ) : (
          <section className="card">
            <div className="flex flex-wrap items-start gap-5">
              <div className="grid h-28 w-24 shrink-0 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-center text-xs text-slate-400">
                {photoUrl === null ? (
                  <span>Candidate photo</span>
                ) : (
                  <img src={photoUrl} alt="Candidate" className="h-full w-full object-cover" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-xl font-bold text-ink">{candidate.fullName}</h2>
                    <p className="mt-1 text-sm text-slate-500">{candidate.email}</p>
                  </div>
                  <span className="badge bg-brand-50 text-brand-700">CANDIDATE</span>
                </div>
                <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                  <p className="text-slate-600"><span className="text-xs text-slate-400">Mobile</span><br />{candidate.mobile}</p>
                  <p className="text-slate-600"><span className="text-xs text-slate-400">Date of birth</span><br />{formatDate(candidate.dob)}</p>
                  <p className="text-slate-600"><span className="text-xs text-slate-400">Category</span><br />{candidate.category}</p>
                  <p className="text-slate-600"><span className="text-xs text-slate-400">Father / guardian</span><br />{candidate.fatherName ?? '—'}</p>
                  <p className="text-slate-600"><span className="text-xs text-slate-400">District</span><br />{candidate.district ?? '—'}</p>
                  <p className="text-slate-600"><span className="text-xs text-slate-400">Accessibility</span><br />{candidate.isPwd ? candidate.pwdType ?? 'PwD' : 'None'}{candidate.scribeRequired ? ' · Scribe' : ''}</p>
                </div>
                {candidate.address === null ? null : (
                  <p className="mt-3 text-xs text-slate-500">{candidate.address}</p>
                )}
              </div>
            </div>
          </section>
        )}

        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-ink">My applications</h2>
            <p className="mt-1 text-sm text-slate-500">
              {applications.length} application{applications.length === 1 ? '' : 's'} linked to this candidate account.
            </p>
          </div>
        </div>

        {applications.length === 0 ? (
          <div className="card text-center">
            <h3 className="text-base font-bold text-ink">No applications yet</h3>
            <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-500">
              Browse the published recruitment notifications and use Apply Now to start an application.
            </p>
            <Link to="/" className="btn-primary mt-4">
              Browse recruitment notifications
            </Link>
          </div>
        ) : (
          applications.map((application) => {
            const recruitment = application.recruitment;
            const exam = examStates[application.id];
            const readyExam = exam !== undefined && exam.ready === true ? exam : null;
            const allocation = readyExam?.allocation ?? null;
            const cardStatus = readyExam?.admitCard.status ?? 'NOT_GENERATED';
            const payment = paymentFor(application);
            const isWaived = application.status === 'FEE_WAIVED' || application.feePaise === 0;
            const isSubmitted = application.submittedAt !== null;
            const hasExamRecord = readyExam !== null;
            const recruitmentId = application.recruitmentId ?? recruitment?.id ?? null;

            return (
              <section key={application.id} className="card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      {recruitment?.notificationNumber ?? application.postId}
                    </p>
                    <h3 className="mt-1 text-lg font-bold text-ink">
                      {recruitment?.title ?? `Post ${application.postId}`}
                    </h3>
                    <p className="mt-1 text-sm text-slate-500">
                      {recruitment?.department ?? 'Recruitment'} · Application {application.applicationNumber}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <StatusBadge status={application.status} />
                    <StatusBadge status={applicationPaymentLabel(application)} />
                  </div>
                </div>

                <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Application</p>
                    <p className="mt-1 font-semibold text-slate-700">{application.applicationNumber}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {isSubmitted ? `Submitted ${formatDate(application.submittedAt as string)}` : 'Draft — not submitted'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Fee</p>
                    <p className="mt-1 font-semibold text-slate-700">
                      {isWaived ? 'Waived' : payment === undefined ? rupees(application.feePaise) : rupees(payment.amountPaise)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {payment?.gatewayReference ?? (isWaived ? 'No payment required' : 'Payment pending')}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Centre allocation</p>
                    <p className="mt-1 font-semibold text-slate-700">
                      {allocation === null ? 'Pending' : allocation.centre.name}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {allocation === null ? 'Choose a centre and shift' : `${allocation.centre.code} · ${allocation.shift.code}`}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Admit card</p>
                    <div className="mt-1"><StatusBadge status={cardStatus} /></div>
                    {allocation === null ? null : (
                      <p className="mt-1 text-xs text-slate-500">
                        {formatDate(allocation.shift.startsAt)} · {formatDateTime(allocation.shift.startsAt)}
                      </p>
                    )}
                  </div>
                </div>

                <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <summary className="cursor-pointer text-sm font-semibold text-slate-700">
                    Application details
                  </summary>
                  <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    <p className="text-slate-600"><span className="text-xs text-slate-400">Father / guardian</span><br />{application.fatherName ?? candidate?.fatherName ?? '—'}</p>
                    <p className="text-slate-600"><span className="text-xs text-slate-400">District</span><br />{application.district ?? candidate?.district ?? '—'}</p>
                    <p className="text-slate-600"><span className="text-xs text-slate-400">Qualification</span><br />{application.educationalQualification ?? '—'}</p>
                    <p className="text-slate-600"><span className="text-xs text-slate-400">Address</span><br />{application.address ?? '—'}</p>
                    <p className="text-slate-600"><span className="text-xs text-slate-400">Preferences</span><br />{application.districtPreferences.map(districtName).join(' → ')}</p>
                    <p className="text-slate-600"><span className="text-xs text-slate-400">Accessibility</span><br />{application.groundFloorRequired ? 'Ground floor' : 'Standard'}</p>
                  </div>
                  {application.photoKey === null ? null : (
                    <p className="mt-2 text-xs text-slate-400">Photograph on file</p>
                  )}
                </details>

                {allocation !== null ? (
                  <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                    <p className="font-bold">{allocation.centre.name} ({allocation.centre.code})</p>
                    <p className="mt-1">{allocation.centre.address ?? 'Centre address will be notified.'}</p>
                    <p className="mt-1">
                      {formatDate(allocation.shift.startsAt)} · {allocation.shift.code} ·{' '}
                      {formatDateTime(allocation.shift.startsAt)} – {formatDateTime(allocation.shift.endsAt)} · Seat {allocation.seatNumber}
                    </p>
                  </div>
                ) : null}

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                  {!isSubmitted && recruitmentId !== null ? (
                    <Link to={`/candidate/apply/${encodeURIComponent(recruitmentId)}`} className="btn-primary">
                      Continue application
                    </Link>
                  ) : null}
                  {isSubmitted && allocation === null ? (
                    <Link to={`/candidate/applications/${application.id}/centre`} className="btn-primary">
                      Choose centre &amp; shift
                    </Link>
                  ) : null}
                  {allocation !== null ? (
                    <>
                      <Link to={`/candidate/applications/${application.id}/centre`} className="btn-secondary">
                        View centre &amp; admit card
                      </Link>
                      {cardStatus === 'READY' ? (
                        <button type="button" className="btn-primary" onClick={() => void downloadAdmitCard(application.id)}>
                          Download Admit Card
                        </button>
                      ) : null}
                      <button type="button" className="btn-secondary" onClick={() => void refreshExam(application.id)}>
                        Refresh status
                      </button>
                    </>
                  ) : null}
                  {isSubmitted && !hasExamRecord ? (
                    <>
                      <span className="text-xs text-slate-500">
                        {exam !== undefined && 'message' in exam
                          ? exam.message
                          : 'Preparing examination record...'}
                      </span>
                      <button type="button" className="btn-secondary" onClick={() => void refreshExam(application.id)}>
                        Retry
                      </button>
                    </>
                  ) : null}
                </div>
              </section>
            );
          })
        )}
      </div>
    </Shell>
  );
}

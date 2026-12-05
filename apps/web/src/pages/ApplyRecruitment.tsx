import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  api,
  type ApplicationContext,
  type ApplicationInput,
  type ApplicationRecord,
  type CentreOption,
  type FeeQuote,
  type MockPaymentResult,
} from '../lib/api';
import {
  ConfirmDialog,
  ErrorBox,
  Field,
  MessageDialog,
  Shell,
  StatusBadge,
  SuccessBox,
} from '../components/ui';

interface District {
  id: string;
  code: string;
  name: string;
}

interface FormState {
  mobile: string;
  fatherName: string;
  address: string;
  district: string;
  dob: string;
  gender: string;
  category: string;
  isPwd: boolean;
  pwdType: string;
  scribeRequired: boolean;
  educationalQualification: string;
  groundFloorRequired: boolean;
  preferences: [string, string, string];
  photoKey: string;
}

const EMPTY_FORM: FormState = {
  mobile: '',
  fatherName: '',
  address: '',
  district: '',
  dob: '',
  gender: 'FEMALE',
  category: 'GENERAL',
  isPwd: false,
  pwdType: '',
  scribeRequired: false,
  educationalQualification: '',
  groundFloorRequired: false,
  preferences: ['', '', ''],
  photoKey: '',
};

const CATEGORIES = ['GENERAL', 'OBC', 'SC', 'ST', 'EWS', 'PWD', 'ESM'];
const GENDERS = ['FEMALE', 'MALE', 'OTHER'];

function rupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

function formatDate(value: string | Date): string {
  return new Date(value).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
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

function formFromContext(context: ApplicationContext): FormState {
  const candidate = context.candidate;
  const application = context.application;
  const preferences = application?.districtPreferences ?? ['', '', ''];
  return {
    mobile: candidate.mobile,
    fatherName: application?.fatherName ?? candidate.fatherName ?? '',
    address: application?.address ?? candidate.address ?? '',
    district: application?.district ?? candidate.district ?? '',
    dob: candidate.dob.slice(0, 10),
    gender: candidate.gender ?? 'FEMALE',
    category: candidate.category,
    isPwd: candidate.isPwd,
    pwdType: candidate.pwdType ?? '',
    scribeRequired: candidate.scribeRequired,
    educationalQualification: application?.educationalQualification ?? '',
    groundFloorRequired: application?.groundFloorRequired ?? false,
    preferences: [...preferences] as [string, string, string],
    photoKey: application?.photoKey ?? candidate.photoKey ?? '',
  };
}

function FeeRow({
  label,
  value,
  emphasis = false,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
}) {
  return (
    <div className={`flex items-center justify-between gap-4 ${emphasis ? 'border-t border-slate-200 pt-3' : ''}`}>
      <span className={emphasis ? 'text-sm font-bold text-ink' : 'text-sm text-slate-600'}>
        {label}
      </span>
      <span className={emphasis ? 'text-base font-bold text-brand-700' : 'text-sm font-semibold text-slate-700'}>
        {value}
      </span>
    </div>
  );
}

function PaymentDialog({
  amountPaise,
  mobile,
  applicationId,
  onClose,
  onSuccess,
}: {
  amountPaise: number;
  mobile: string;
  applicationId: string;
  onClose: () => void;
  onSuccess: (result: MockPaymentResult) => void;
}) {
  const [payerMobile, setPayerMobile] = useState(mobile);
  const [method, setMethod] = useState<'UPI' | 'PHONEPE' | 'GOOGLE_PAY'>('UPI');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MockPaymentResult | null>(null);
  const idempotencyKey = useMemo(() => crypto.randomUUID(), []);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [busy, onClose]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await api.mockPayment(applicationId, {
        amountPaise,
        mobile: payerMobile.trim(),
        method,
        idempotencyKey,
      });
      setResult(response);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The simulated payment failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-dialog-title"
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800">
              Demo / simulated payment
            </span>
            <h2 id="payment-dialog-title" className="mt-3 text-xl font-bold text-ink">
              {result === null ? 'Complete application fee' : 'Payment result'}
            </h2>
            <p className="mt-1 text-sm leading-6 text-slate-600">
              No real gateway is connected and no money will be debited.
            </p>
          </div>
          <button
            type="button"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            onClick={onClose}
            disabled={busy}
            aria-label="Close payment dialog"
          >
            ✕
          </button>
        </div>

        {result === null ? (
          <form className="mt-5 space-y-4" onSubmit={submit}>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <FeeRow label="Amount payable" value={rupees(amountPaise)} emphasis />
            </div>
            <Field label="Mobile number">
              <input
                className="input"
                inputMode="numeric"
                pattern="[0-9]{10,15}"
                value={payerMobile}
                onChange={(event) => setPayerMobile(event.target.value)}
                required
              />
            </Field>
            <fieldset>
              <legend className="label">Payment method</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {[
                  { value: 'UPI' as const, label: 'UPI' },
                  { value: 'PHONEPE' as const, label: 'PhonePe' },
                  { value: 'GOOGLE_PAY' as const, label: 'Google Pay' },
                ].map((option) => (
                  <label
                    key={option.value}
                    className={`flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-sm font-semibold ${
                      method === option.value
                        ? 'border-brand-500 bg-brand-50 text-brand-700'
                        : 'border-slate-200 text-slate-600 hover:border-brand-200'
                    }`}
                  >
                    <input
                      type="radio"
                      name="payment-method"
                      value={option.value}
                      checked={method === option.value}
                      onChange={() => setMethod(option.value)}
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <ErrorBox error={error} />
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
              <button type="submit" className="btn-primary" disabled={busy}>
                {busy ? 'Simulating payment...' : `Pay ${rupees(amountPaise)}`}
              </button>
              <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <span className="text-xs text-slate-400">Transaction is generated by the backend.</span>
            </div>
          </form>
        ) : (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
              <p className="font-bold">
                {result.status === 'WAIVED' ? 'Fee waived' : 'Simulated payment successful'}
              </p>
              <p className="mt-1">
                {result.status === 'WAIVED'
                  ? result.message
                  : `Transaction reference: ${result.transactionReference}`}
              </p>
              {result.status === 'SUCCEEDED' ? (
                <p className="mt-2 text-xs">
                  {result.duplicate
                    ? 'This application was already paid; the existing transaction was reused.'
                    : 'No money was debited. This is a demonstration payment.'}
                </p>
              ) : null}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={onClose}>
                Close
              </button>
              <button type="button" className="btn-primary" onClick={() => onSuccess(result)}>
                Continue
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function ApplyRecruitmentPage() {
  const { recruitmentId } = useParams<{ recruitmentId: string }>();
  const navigate = useNavigate();
  const [context, setContext] = useState<ApplicationContext | null>(null);
  const [districts, setDistricts] = useState<District[]>([]);
  const [centresPreview, setCentresPreview] = useState<CentreOption[]>([]);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [fee, setFee] = useState<FeeQuote | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{
    title: string;
    message: string;
    field?: string;
  } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState(0);
  const [paymentApplicationId, setPaymentApplicationId] = useState('');
  const [confirmSubmit, setConfirmSubmit] = useState(false);

  const application = context?.application ?? null;
  const paidPayment = application?.payments?.find(
    (payment) => payment.purpose === 'EXAM_FEE' && payment.status === 'SUCCEEDED',
  );
  const isWaived =
    fee?.waived === true ||
    application?.status === 'FEE_WAIVED' ||
    (application !== null && application.feePaise === 0);
  const isPaid = application?.status === 'FEE_PAID' || paidPayment !== undefined;
  const payable = isWaived ? 0 : fee?.payablePaise ?? context?.fee.payablePaise ?? 0;
  const preferenceKey = form.preferences.join('|');

  useEffect(() => {
    if (recruitmentId === undefined) {
      setLoadError('Recruitment notification is missing from the address.');
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void (async () => {
      try {
        const [ctx, districtResponse] = await Promise.all([
          api.applicationContext(recruitmentId),
          api.districts(),
        ]);
        if (cancelled) return;
        setContext(ctx);
        setDistricts(districtResponse.districts as District[]);
        setForm(formFromContext(ctx));
        setFee(ctx.fee);
        const key = ctx.application?.photoKey ?? ctx.candidate.photoKey;
        if (key !== null && key !== undefined && key.length > 0) {
          try {
            const preview = await api.photoDownloadUrl(key);
            if (!cancelled) setPhotoPreview(preview.url);
          } catch {
            // The preview is optional; the upload control still works.
          }
        }
        if (ctx.application?.submittedAt !== null && ctx.application?.submittedAt !== undefined) {
          navigate(`/candidate/applications/${ctx.application.id}/centre`, { replace: true });
        }
      } catch (cause) {
        if (!cancelled) {
          setLoadError(
            cause instanceof Error ? cause.message : 'Could not load the application form',
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [recruitmentId, navigate]);

  useEffect(() => {
    const ids = form.preferences.filter((value) => value.length > 0);
    if (ids.length === 0) {
      setCentresPreview([]);
      return;
    }
    let cancelled = false;
    void api
      .availableCentres(ids)
      .then((response) => {
        if (!cancelled) setCentresPreview(response.centres);
      })
      .catch(() => {
        if (!cancelled) setCentresPreview([]);
      });
    return () => {
      cancelled = true;
    };
  }, [preferenceKey]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function updatePreference(index: number, value: string) {
    const next = [...form.preferences] as [string, string, string];
    next[index] = value;
    setForm((current) => ({ ...current, preferences: next }));
  }

  function showDialog(title: string, message: string, field?: string) {
    setDialog({ title, message, field });
  }

  function focusField(field: string | undefined) {
    if (field === undefined) return;
    const element = document.getElementById(field);
    if (element === null) return;
    element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (element instanceof HTMLElement) {
      element.focus({ preventScroll: true });
    }
  }

  function closeDialog() {
    const field = dialog?.field;
    setDialog(null);
    if (field !== undefined) {
      window.setTimeout(() => focusField(field), 80);
    }
  }

  function validate(): { field: string; message: string } | null {
    if (!/^[0-9]{10,15}$/.test(form.mobile.trim())) {
      return {
        field: 'application-mobile',
        message: 'Please enter a valid mobile number (10–15 digits).',
      };
    }
    if (form.fatherName.trim().length < 2) {
      return {
        field: 'application-father-name',
        message: "Please enter your father's / guardian's name.",
      };
    }
    if (form.address.trim().length < 5) {
      return {
        field: 'application-address',
        message: 'Please enter your correspondence address.',
      };
    }
    if (form.district.trim().length === 0) {
      return { field: 'application-district', message: 'Please select your district.' };
    }
    if (form.dob.length === 0) {
      return { field: 'application-dob', message: 'Please enter your date of birth.' };
    }
    if (form.gender.length === 0) {
      return { field: 'application-gender', message: 'Please select your gender.' };
    }
    if (form.category.length === 0) {
      return { field: 'application-category', message: 'Please select your category.' };
    }
    if (form.isPwd && form.pwdType.trim().length === 0) {
      return {
        field: 'application-pwd-type',
        message: 'Please describe your PwD / accessibility requirement.',
      };
    }
    if (form.educationalQualification.trim().length === 0) {
      return {
        field: 'application-qualification',
        message: 'Please enter your educational qualification.',
      };
    }
    if (form.preferences.some((value) => value.length === 0)) {
      return {
        field: 'application-preference-1',
        message: 'Please select all three district preferences.',
      };
    }
    if (new Set(form.preferences).size !== 3) {
      return {
        field: 'application-preference-2',
        message: 'Please choose three different district preferences.',
      };
    }
    return null;
  }

  function input(): ApplicationInput {
    return {
      mobile: form.mobile.trim(),
      fatherName: form.fatherName.trim(),
      address: form.address.trim(),
      district: form.district.trim(),
      dob: form.dob,
      gender: form.gender,
      category: form.category,
      isPwd: form.isPwd,
      ...(form.isPwd ? { pwdType: form.pwdType.trim() } : {}),
      scribeRequired: form.scribeRequired,
      educationalQualification: form.educationalQualification.trim(),
      groundFloorRequired: form.groundFloorRequired,
      districtPreferences: form.preferences,
      ...(form.photoKey.length === 0 ? {} : { photoKey: form.photoKey }),
    };
  }

  async function persistDraft(): Promise<{ application: ApplicationRecord; fee: FeeQuote } | null> {
    const validation = validate();
    if (validation !== null) {
      showDialog('Complete the application', validation.message, validation.field);
      setMessage(null);
      return null;
    }
    if (context === null) {
      showDialog('Application not ready', 'The recruitment form is still loading. Please try again.');
      return null;
    }

    setSaving(true);
    setMessage(null);
    try {
      const response =
        application === null
          ? await api.createRecruitmentApplication({
              recruitmentId: context.recruitment.id,
              ...input(),
            })
          : await api.updateRecruitmentApplication(application.id, input());
      const nextContext: ApplicationContext = {
        ...context,
        application: response.application,
        fee: response.fee,
      };
      setContext(nextContext);
      setFee(response.fee);
      if ('alreadySubmitted' in response && response.alreadySubmitted === true) {
        navigate(`/candidate/applications/${response.application.id}/centre`, {
          replace: true,
        });
        return { application: response.application, fee: response.fee };
      }
      setMessage(application === null ? 'Draft saved.' : 'Application details updated.');
      return { application: response.application, fee: response.fee };
    } catch (cause) {
      showDialog(
        'Could not save application',
        cause instanceof Error ? cause.message : 'Please check the form and try again.',
      );
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function refreshContext() {
    if (recruitmentId === undefined) return;
    try {
      const ctx = await api.applicationContext(recruitmentId);
      setContext(ctx);
      setFee(ctx.fee);
    } catch {
      // The page already has the payment result; a manual refresh can retry.
    }
  }

  async function uploadPhoto(file: File) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      showDialog('Photograph not accepted', 'Please upload a JPEG, PNG or WebP image.', 'application-photo');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showDialog('Photograph too large', 'Please upload a photograph that is 2 MB or smaller.', 'application-photo');
      return;
    }
    setUploading(true);
    setMessage(null);
    try {
      const localPreview = URL.createObjectURL(file);
      setPhotoPreview(localPreview);
      const presigned = await api.presign(file.type);
      const response = await fetch(presigned.uploadUrl, {
        method: 'PUT',
        headers: { 'content-type': file.type },
        body: file,
      });
      if (!response.ok) {
        throw new Error(`Photo upload failed with HTTP ${response.status}`);
      }
      setForm((current) => ({ ...current, photoKey: presigned.key }));
      if (application !== null) {
        await api.setPhoto(application.id, presigned.key);
      }
      setMessage(
        application === null
          ? 'Photograph uploaded. Save the application to associate it.'
          : 'Photograph uploaded and associated with the application.',
      );
    } catch (cause) {
      showDialog(
        'Could not upload photograph',
        cause instanceof Error ? cause.message : 'Please try uploading the photograph again.',
        'application-photo',
      );
    } finally {
      setUploading(false);
    }
  }

  async function payNow() {
    const saved = await persistDraft();
    if (saved === null) return;
    if (saved.fee.payablePaise === 0) {
      setMessage('The fee is waived for this candidate. No payment is required.');
      return;
    }
    setPaymentApplicationId(saved.application.id);
    setPaymentAmount(saved.fee.payablePaise);
    setPaymentOpen(true);
  }

  function requestSubmit() {
    if (context === null) {
      showDialog('Application not ready', 'The recruitment form is still loading. Please try again.');
      return;
    }
    if (!context.window.isAcceptingApplications) {
      showDialog(
        'Applications are closed',
        'This recruitment is no longer accepting applications. Please contact the helpdesk if you need assistance.',
      );
      return;
    }
    const validation = validate();
    if (validation !== null) {
      showDialog('Complete the application', validation.message, validation.field);
      return;
    }
    if (form.photoKey.length === 0) {
      showDialog(
        'Photograph required',
        'Please upload your passport-size photograph before submitting the application.',
        'application-photo',
      );
      return;
    }
    if (!isPaid && !isWaived) {
      showDialog(
        'Application fee pending',
        'Please complete the simulated application fee before submitting.',
      );
      return;
    }
    setConfirmSubmit(true);
  }

  async function submitApplication() {
    setSubmitting(true);
    try {
      const saved = await persistDraft();
      if (saved === null) return;
      const response = await api.submitRecruitmentApplication(saved.application.id);
      setConfirmSubmit(false);
      navigate(`/candidate/applications/${response.application.id}/centre`, {
        state: { submitted: true, applicationNumber: response.application.applicationNumber },
      });
    } catch (cause) {
      showDialog(
        'Could not submit application',
        cause instanceof Error ? cause.message : 'Please check the form and try again.',
      );
      setConfirmSubmit(false);
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit =
    application !== null &&
    (isPaid || isWaived) &&
    form.photoKey.length > 0 &&
    context?.window.isAcceptingApplications === true;

  if (loading) {
    return (
      <Shell nav={[{ to: '/candidate', label: 'Candidate dashboard' }]}>
        <div className="card text-sm text-slate-500">Loading application form...</div>
      </Shell>
    );
  }

  if (context === null) {
    return (
      <Shell nav={[{ to: '/candidate', label: 'Candidate dashboard' }]}>
        <ErrorBox error={loadError ?? 'Recruitment notification not found'} />
        <Link to="/" className="btn-secondary mt-4">
          Back to recruitment notifications
        </Link>
      </Shell>
    );
  }

  return (
    <Shell nav={[{ to: '/candidate', label: 'Candidate dashboard' }, { to: '/results', label: 'Results' }]}>
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Link to="/" className="text-sm font-semibold text-brand-600 hover:text-brand-700">
              ← Back to recruitment notifications
            </Link>
            <h1 className="mt-2 text-2xl font-bold text-ink">Application form</h1>
            <p className="mt-1 text-sm text-slate-500">
              {context.recruitment.title} · {context.recruitment.notificationNumber} ·{' '}
              {context.recruitment.department}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {application === null ? null : <StatusBadge status={application.status} />}
            <span
              className={`badge ${
                context.window.isAcceptingApplications
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {context.window.applicationStatus}
            </span>
          </div>
        </div>

        <div className="card">
          <div className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Application window</p>
              <p className="mt-1 font-semibold text-slate-700">
                {formatDate(context.recruitment.applicationStartAt)} –{' '}
                {formatDate(context.recruitment.applicationEndAt)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Examination</p>
              <p className="mt-1 font-semibold text-slate-700">{formatDate(context.recruitment.examDate)}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Vacancies</p>
              <p className="mt-1 font-semibold text-slate-700">
                {context.recruitment.totalVacancies.toLocaleString('en-IN')}
              </p>
            </div>
          </div>
          {context.window.isAcceptingApplications ? null : (
            <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              This recruitment is not currently accepting applications. You can review the form, but
              submission is disabled.
            </p>
          )}
        </div>

        <div aria-live="polite" className="space-y-3">
          <SuccessBox message={message} />
        </div>

        <form
          className="space-y-5"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void persistDraft();
          }}
        >
          <section className="card space-y-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-600">Step 1</p>
              <h2 className="mt-1 text-lg font-bold text-ink">Personal information</h2>
              <p className="mt-1 text-sm text-slate-500">
                Name and email come from your candidate account. Complete the remaining details.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name">
                <input className="input bg-slate-50" value={context.candidate.fullName} readOnly />
              </Field>
              <Field label="Email address">
                <input className="input bg-slate-50" type="email" value={context.candidate.email} readOnly />
              </Field>
              <Field label="Mobile number">
                <input
                  id="application-mobile"
                  className="input"
                  inputMode="numeric"
                  pattern="[0-9]{10,15}"
                  value={form.mobile}
                  onChange={(event) => update('mobile', event.target.value)}
                  required
                />
              </Field>
              <Field label="Father's / guardian's name">
                <input
                  id="application-father-name"
                  className="input"
                  value={form.fatherName}
                  onChange={(event) => update('fatherName', event.target.value)}
                  required
                />
              </Field>
              <Field label="Date of birth">
                <input
                  id="application-dob"
                  className="input"
                  type="date"
                  value={form.dob}
                  onChange={(event) => update('dob', event.target.value)}
                  required
                />
              </Field>
              <Field label="Gender">
                <select
                  id="application-gender"
                  className="input"
                  value={form.gender}
                  onChange={(event) => update('gender', event.target.value)}
                >
                  {GENDERS.map((gender) => (
                    <option key={gender}>{gender}</option>
                  ))}
                </select>
              </Field>
              <Field label="Category">
                <select
                  id="application-category"
                  className="input"
                  value={form.category}
                  onChange={(event) => update('category', event.target.value)}
                >
                  {CATEGORIES.map((category) => (
                    <option key={category}>{category}</option>
                  ))}
                </select>
              </Field>
              <Field label="District">
                <select
                  id="application-district"
                  className="input"
                  value={form.district}
                  onChange={(event) => update('district', event.target.value)}
                >
                  <option value="">Select district</option>
                  {districts.map((district) => (
                    <option key={district.id} value={district.name}>
                      {district.name} ({district.code})
                    </option>
                  ))}
                </select>
              </Field>
              <div className="sm:col-span-2">
                <Field label="Address">
                  <textarea
                    id="application-address"
                    className="input min-h-24"
                    rows={3}
                    value={form.address}
                    onChange={(event) => update('address', event.target.value)}
                    required
                  />
                </Field>
              </div>
            </div>
          </section>

          <section className="card space-y-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-600">Step 2</p>
              <h2 className="mt-1 text-lg font-bold text-ink">Passport-size photograph</h2>
              <p className="mt-1 text-sm text-slate-500">
                JPEG, PNG or WebP. Maximum 2 MB. The photo is stored securely and printed on the admit card.
              </p>
            </div>
            <div className="flex flex-wrap items-start gap-4">
              <div className="grid h-40 w-32 place-items-center overflow-hidden rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center text-xs text-slate-400">
                {photoPreview === null ? (
                  <span>Photo preview</span>
                ) : (
                  <img src={photoPreview} alt="Passport photograph preview" className="h-full w-full object-cover" />
                )}
              </div>
              <div className="space-y-2">
                <label id="application-photo" tabIndex={0} className="btn-secondary cursor-pointer">
                  {uploading ? 'Uploading...' : form.photoKey.length > 0 ? 'Replace photograph' : 'Upload photograph'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    disabled={uploading}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file !== undefined) {
                        void uploadPhoto(file);
                      }
                    }}
                  />
                </label>
                <p className="text-xs text-slate-400">
                  {form.photoKey.length > 0 ? 'Photograph ready.' : 'A photograph is required before submission.'}
                </p>
              </div>
            </div>
          </section>

          <section className="card space-y-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-600">Step 3</p>
              <h2 className="mt-1 text-lg font-bold text-ink">Eligibility &amp; accessibility</h2>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Field label="Educational qualification" hint="Enter the highest qualification relevant to this recruitment.">
                  <input
                    id="application-qualification"
                    className="input"
                    value={form.educationalQualification}
                    onChange={(event) => update('educationalQualification', event.target.value)}
                    placeholder="e.g. Bachelor's Degree"
                    required
                  />
                </Field>
              </div>
              <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 text-sm text-slate-700">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  checked={form.isPwd}
                  onChange={(event) => {
                    update('isPwd', event.target.checked);
                    if (!event.target.checked) update('pwdType', '');
                  }}
                />
                <span>
                  <span className="block font-semibold">PwD / accessibility requirement</span>
                  <span className="mt-0.5 block text-xs text-slate-500">Request an accessibility arrangement.</span>
                </span>
              </label>
              <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 text-sm text-slate-700">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  checked={form.groundFloorRequired}
                  onChange={(event) => update('groundFloorRequired', event.target.checked)}
                />
                <span>
                  <span className="block font-semibold">Ground-floor seating</span>
                  <span className="mt-0.5 block text-xs text-slate-500">Reserve an accessible ground-floor seat.</span>
                </span>
              </label>
              <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 text-sm text-slate-700">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  checked={form.scribeRequired}
                  onChange={(event) => update('scribeRequired', event.target.checked)}
                />
                <span>
                  <span className="block font-semibold">Scribe required</span>
                  <span className="mt-0.5 block text-xs text-slate-500">Yes, I require a scribe.</span>
                </span>
              </label>
              <div>
                <Field label="Accessibility details" hint="Required when PwD is selected.">
                  <input
                    id="application-pwd-type"
                    className="input"
                    value={form.pwdType}
                    onChange={(event) => update('pwdType', event.target.value)}
                    placeholder="e.g. Locomotor disability"
                    disabled={!form.isPwd}
                    required={form.isPwd}
                  />
                </Field>
              </div>
            </div>
          </section>

          <section className="card space-y-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-600">Step 4</p>
              <h2 className="mt-1 text-lg font-bold text-ink">Examination preferences</h2>
              <p className="mt-1 text-sm text-slate-500">
                Choose three districts in preference order. You can select a centre and shift only from
                these districts after submission.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {[0, 1, 2].map((index) => (
                <Field key={index} label={`Preference ${index + 1}`}>
                  <select
                    id={`application-preference-${index + 1}`}
                    className="input"
                    value={form.preferences[index]}
                    onChange={(event) => updatePreference(index, event.target.value)}
                    required
                  >
                    <option value="">Select district</option>
                    {districts.map((district) => (
                      <option
                        key={district.id}
                        value={district.id}
                        disabled={form.preferences.some((value, other) => other !== index && value === district.id)}
                      >
                        {district.name} ({district.code})
                      </option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
            {centresPreview.length === 0 ? (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
                Select districts to preview examination centres. Centre capacity is checked again when you reserve a seat.
              </p>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Available centres in your preferred districts
                </p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {centresPreview.map((entry) => {
                    const availableSlots = entry.slots.filter((slot) => slot.availableSeats > 0);
                    return (
                      <div key={entry.centre.id} className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                        <p className="font-bold text-ink">{entry.centre.name}</p>
                        <p className="mt-0.5 text-slate-500">
                          {entry.centre.code} · {entry.centre.districtName}
                        </p>
                        {entry.centre.address === null ? null : (
                          <p className="mt-1 text-slate-500">{entry.centre.address}</p>
                        )}
                        <p className="mt-2 font-semibold text-emerald-700">
                          {availableSlots.length} shift{availableSlots.length === 1 ? '' : 's'} with seats
                        </p>
                        {availableSlots[0] === undefined ? null : (
                          <p className="mt-0.5 text-slate-500">
                            Next: {formatDateTime(availableSlots[0].startsAt)}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          <section className="card space-y-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-600">Step 5</p>
              <h2 className="mt-1 text-lg font-bold text-ink">Application fee</h2>
              <p className="mt-1 text-sm text-slate-500">
                The fee and waiver are calculated by the backend from this recruitment and your
                candidate eligibility.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="space-y-2">
                <FeeRow label="Examination fee" value={rupees(fee?.examFeePaise ?? context.fee.examFeePaise)} />
                <FeeRow
                  label="Eligible fee waiver"
                  value={`- ${rupees(fee?.waiverAmountPaise ?? context.fee.waiverAmountPaise)}`}
                />
                <FeeRow
                  label="Payable amount"
                  value={rupees(isWaived ? 0 : fee?.payablePaise ?? context.fee.payablePaise)}
                  emphasis
                />
              </div>
              {fee === null ? null : (
                <p className={`mt-3 text-xs font-semibold ${fee.waived ? 'text-emerald-700' : 'text-slate-500'}`}>
                  {fee.reason}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isPaid ? (
                <span className="badge bg-emerald-100 text-emerald-800">
                  Payment successful{paidPayment?.gatewayReference ? ` · ${paidPayment.gatewayReference}` : ''}
                </span>
              ) : isWaived ? (
                <span className="badge bg-sky-100 text-sky-800">Fee waived — no payment required</span>
              ) : (
                <button type="button" className="btn-primary" onClick={() => void payNow()} disabled={saving || uploading}>
                  {saving ? 'Saving...' : `Pay Now ${rupees(payable)}`}
                </button>
              )}
              <span className="text-xs text-slate-400">
                Payment is simulated. No real money is debited.
              </span>
            </div>
          </section>

          <section className="card space-y-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-600">Step 6</p>
              <h2 className="mt-1 text-lg font-bold text-ink">Review &amp; submit</h2>
              <p className="mt-1 text-sm text-slate-500">
                Save the draft, complete the photograph and fee, then submit. Submitted applications
                cannot be edited.
              </p>
            </div>
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <p className="text-slate-600">
                Photograph: <strong className={form.photoKey.length > 0 ? 'text-emerald-700' : 'text-rose-700'}>{form.photoKey.length > 0 ? 'Ready' : 'Required'}</strong>
              </p>
              <p className="text-slate-600">
                Fee: <strong className={isPaid || isWaived ? 'text-emerald-700' : 'text-amber-700'}>{isPaid ? 'Paid' : isWaived ? 'Waived' : 'Pending'}</strong>
              </p>
              <p className="text-slate-600">
                District preferences: <strong>{form.preferences.filter(Boolean).length}/3 selected</strong>
              </p>
              <p className="text-slate-600">
                Application number: <strong>{application?.applicationNumber ?? 'Assigned on first save'}</strong>
              </p>
            </div>
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
              <button type="submit" className="btn-secondary" disabled={saving || uploading || submitting}>
                {saving ? 'Saving...' : application === null ? 'Save draft' : 'Save changes'}
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={submitting || saving || uploading}
                onClick={requestSubmit}
              >
                {submitting ? 'Submitting...' : 'Submit application'}
              </button>
              {!canSubmit ? (
                <span className="text-xs text-slate-500">
                  Complete the photograph and fee, and ensure the application window is open.
                </span>
              ) : null}
            </div>
          </section>
        </form>
      </div>

      {paymentOpen ? (
        <PaymentDialog
          amountPaise={paymentAmount}
          mobile={form.mobile}
          applicationId={paymentApplicationId}
          onClose={() => setPaymentOpen(false)}
          onSuccess={(result) => {
            setPaymentOpen(false);
            setMessage(
              result.status === 'WAIVED'
                ? 'Fee waived. No payment is required.'
                : `Simulated payment successful. Transaction: ${result.transactionReference}`,
            );
            void refreshContext();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirmSubmit}
        title="Submit this application?"
        message="Your application will be sent to the board and cannot be edited after submission. Verify the photograph, district preferences, accessibility details and fee status before continuing."
        confirmLabel="Submit application"
        busy={submitting}
        onConfirm={() => void submitApplication()}
        onCancel={() => setConfirmSubmit(false)}
      />

      <MessageDialog
        open={dialog !== null}
        title={dialog?.title ?? 'Application'}
        message={dialog?.message ?? ''}
        tone="error"
        onClose={closeDialog}
      />
    </Shell>
  );
}

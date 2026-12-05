import { describe, expect, it } from 'vitest';
import {
  allocate,
  buildMeritList,
  hashPlan,
  normalise,
  scoreSheet,
  signAdmitCardQr,
  verifyAdmitCardQr,
  type AllocationCandidate,
  type AllocationCentre,
  type AnswerKeyItem,
} from '@parikshahub/domain';
import { validateEventPayload } from '@parikshahub/event-contracts';

describe('scoring', () => {
  const key: AnswerKeyItem[] = [
    { questionNumber: 1, correctOptions: ['A'], dropped: false },
    { questionNumber: 2, correctOptions: ['B'], dropped: false },
    { questionNumber: 3, correctOptions: ['A', 'C'], dropped: false },
    { questionNumber: 4, correctOptions: [], dropped: true },
  ];

  it('applies +1, -0.25 and blank 0 in centi-marks', () => {
    const score = scoreSheet(key, [
      { questionNumber: 1, selectedOptions: ['A'] },
      { questionNumber: 2, selectedOptions: ['D'] },
      { questionNumber: 3, selectedOptions: [] },
    ]);
    expect(score.correct).toBe(1);
    expect(score.wrong).toBe(1);
    expect(score.blank).toBe(1);
    expect(score.dropped).toBe(1);
    // 100 + (-25) + 0 + 100
    expect(score.rawCenti).toBe(175);
  });

  it('accepts any single listed correct option on a multi-correct question', () => {
    const one = scoreSheet(key, [{ questionNumber: 3, selectedOptions: ['C'] }]);
    expect(one.correct).toBe(1);
  });

  it('accepts the exact full correct set but rejects a partial set', () => {
    const exact = scoreSheet(key, [{ questionNumber: 3, selectedOptions: ['A', 'C'] }]);
    expect(exact.correct).toBe(1);

    const partial = scoreSheet(key, [{ questionNumber: 3, selectedOptions: ['A', 'B'] }]);
    expect(partial.wrong).toBe(1);
  });

  it('treats two answers on a single-answer question as wrong', () => {
    const score = scoreSheet(key, [{ questionNumber: 1, selectedOptions: ['A', 'B'] }]);
    expect(score.wrong).toBe(1);
  });

  it('rejects duplicate or unknown answers', () => {
    expect(() =>
      scoreSheet(key, [
        { questionNumber: 1, selectedOptions: ['A'] },
        { questionNumber: 1, selectedOptions: ['B'] },
      ]),
    ).toThrow(/Duplicate answer/);

    expect(() => scoreSheet(key, [{ questionNumber: 99, selectedOptions: ['A'] }])).toThrow(
      /unknown question/,
    );
  });
});

describe('normalisation', () => {
  it('matches the specified formula', () => {
    const result = normalise([
      { applicationId: 'a', shiftId: 's1', rawCenti: 50_00, wrongCount: 0, dob: '2000-01-01' },
      { applicationId: 'b', shiftId: 's1', rawCenti: 70_00, wrongCount: 0, dob: '2000-01-01' },
      { applicationId: 'c', shiftId: 's2', rawCenti: 60_00, wrongCount: 0, dob: '2000-01-01' },
      { applicationId: 'd', shiftId: 's2', rawCenti: 80_00, wrongCount: 0, dob: '2000-01-01' },
    ]);
    const a = result.records.find((record) => record.applicationId === 'a');
    expect(a).toBeDefined();
    // shift s1 has mean 60 and population SD 10; overall mean 65 and SD ~11.18.
    expect(a!.normalisedCenti).toBe(53_82);
  });

  it('gives the overall mean to a shift whose SD is zero', () => {
    const result = normalise([
      { applicationId: 'a', shiftId: 'flat', rawCenti: 70_00, wrongCount: 0, dob: '2000-01-01' },
      { applicationId: 'b', shiftId: 'flat', rawCenti: 70_00, wrongCount: 0, dob: '2000-01-01' },
      { applicationId: 'c', shiftId: 'spread', rawCenti: 40_00, wrongCount: 0, dob: '2000-01-01' },
      { applicationId: 'd', shiftId: 'spread', rawCenti: 80_00, wrongCount: 0, dob: '2000-01-01' },
    ]);
    const flat = result.shifts.find((shift) => shift.shiftId === 'flat');
    expect(flat?.zeroSd).toBe(true);
    const a = result.records.find((record) => record.applicationId === 'a');
    expect(a!.normalisedCenti).toBe(65_00);
  });

  it('produces a stable version hash regardless of input order', () => {
    const rows = [
      { applicationId: 'a', shiftId: 's1', rawCenti: 10_00, wrongCount: 1, dob: '2000-01-01' },
      { applicationId: 'b', shiftId: 's1', rawCenti: 20_00, wrongCount: 2, dob: '2000-01-02' },
    ];
    expect(normalise(rows).versionHash).toBe(normalise([...rows].reverse()).versionHash);
  });
});

describe('merit', () => {
  it('orders by normalised marks, wrongs, DOB and applicationId', () => {
    const list = buildMeritList([
      { applicationId: 'z', normalisedCenti: 80_00, wrongCount: 1, dob: '2000-01-01' },
      { applicationId: 'a', normalisedCenti: 80_00, wrongCount: 1, dob: '2000-01-01' },
      { applicationId: 'm', normalisedCenti: 80_00, wrongCount: 0, dob: '2001-01-01' },
      { applicationId: 'q', normalisedCenti: 90_00, wrongCount: 5, dob: '1999-01-01' },
    ]);
    expect(list.map((entry) => entry.applicationId)).toEqual(['q', 'm', 'a', 'z']);
    expect(list.map((entry) => entry.rank)).toEqual([1, 2, 3, 4]);
  });
});

const centres: AllocationCentre[] = [
  {
    centreId: 'c1',
    districtId: 'd1',
    active: true,
    capacityByShift: {
      s1: { seats: 2, groundFloorSeats: 1, scribeSeats: 0 },
    },
  },
  {
    centreId: 'c2',
    districtId: 'd2',
    active: true,
    capacityByShift: {
      s1: { seats: 2, groundFloorSeats: 2, scribeSeats: 2 },
    },
  },
];

function candidate(
  applicationId: string,
  preferences: [string, string, string],
  overrides: Partial<AllocationCandidate> = {},
): AllocationCandidate {
  return {
    applicationId,
    applicationTime: '2026-11-01T00:00:00.000Z',
    shiftId: 's1',
    districtPreferences: preferences,
    needsGroundFloor: false,
    needsScribe: false,
    ...overrides,
  };
}

describe('allocation', () => {
  it('honours district preference order and deterministic plan hashing', () => {
    const candidates = [
      candidate('b', ['d1', 'd2', 'd1']),
      candidate('a', ['d1', 'd2', 'd1']),
      candidate('c', ['d1', 'd2', 'd1']),
    ];
    const first = allocate(candidates, centres);
    const second = allocate([...candidates].reverse(), centres);

    expect(first.assignments.map((row) => row.applicationId)).toEqual(['a', 'b', 'c']);
    expect(first.assignments[0]!.centreId).toBe('c1');
    expect(first.assignments[1]!.centreId).toBe('c1');
    expect(first.assignments[2]!.centreId).toBe('c2');
    expect(first.assignments[2]!.preferenceIndex).toBe(2);
    expect(first.planHash).toBe(second.planHash);
    expect(first.planHash).toBe(hashPlan(first.assignments, first.unallocated));
  });

  it('reserves accessible and scribe seats independently', () => {
    const result = allocate(
      [
        candidate('pwd', ['d1', 'd2', 'd1'], { needsGroundFloor: true }),
        candidate('scribe', ['d1', 'd2', 'd1'], { needsScribe: true }),
        candidate('plain', ['d1', 'd2', 'd1']),
      ],
      centres,
    );
    const pwd = result.assignments.find((row) => row.applicationId === 'pwd');
    const scribe = result.assignments.find((row) => row.applicationId === 'scribe');
    const plain = result.assignments.find((row) => row.applicationId === 'plain');
    expect(pwd?.centreId).toBe('c1');
    expect(scribe?.centreId).toBe('c2');
    expect(plain?.centreId).toBe('c1');
    expect(result.stats.assigned).toBe(3);
  });

  it('never assigns more candidates than a centre can hold', () => {
    const candidates = Array.from({ length: 20 }, (_value, index) =>
      candidate(`app-${String(index).padStart(2, '0')}`, ['d1', 'd2', 'd1']),
    );
    const result = allocate(candidates, centres);
    expect(result.assignments.filter((row) => row.centreId === 'c1')).toHaveLength(2);
    expect(result.assignments.filter((row) => row.centreId === 'c2')).toHaveLength(2);
    expect(result.unallocated).toHaveLength(16);
    expect(result.unallocated.every((row) => row.reason === 'NO_CAPACITY')).toBe(true);
  });
});

describe('admit-card QR', () => {
  const secret = 'test-qr-secret-at-least-16-chars';

  it('round-trips a signed payload', () => {
    const token = signAdmitCardQr({ cardId: 'card-1', applicationId: 'app-1', version: 2 }, secret);
    expect(verifyAdmitCardQr(token, secret)).toEqual({
      cardId: 'card-1',
      applicationId: 'app-1',
      version: 2,
    });
  });

  it('rejects tampering and a wrong secret', () => {
    const token = signAdmitCardQr({ cardId: 'card-1', applicationId: 'app-1', version: 2 }, secret);
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    expect(verifyAdmitCardQr(tampered, secret)).toBeNull();
    expect(verifyAdmitCardQr(token, 'another-secret-at-least-16')).toBeNull();
  });
});

describe('event contracts', () => {
  it('accepts a valid application.submitted payload', () => {
    const payload = validateEventPayload('application.submitted', {
      applicationId: '11111111-1111-4111-8111-111111111111',
      candidateId: '22222222-2222-4222-8222-222222222222',
      applicationNumber: 'PSB-2026-0001',
      submittedAt: '2026-11-01T10:00:00.000Z',
      fullName: 'Test Candidate',
      dob: '2000-01-01',
      mobile: '9876543210',
      photoKey: null,
      category: 'GENERAL',
      isPwd: false,
      pwdType: null,
      scribeRequired: false,
      districtPreferences: ['d1', 'd2', 'd3'],
      feePaise: 50000,
      feeStatus: 'PAID',
    });
    expect(payload.applicationNumber).toBe('PSB-2026-0001');
  });

  it('rejects a payload with the wrong fee status', () => {
    expect(() =>
      validateEventPayload('application.submitted', {
        applicationId: '11111111-1111-4111-8111-111111111111',
        candidateId: '22222222-2222-4222-8222-222222222222',
        applicationNumber: 'PSB-2026-0001',
        submittedAt: '2026-11-01T10:00:00.000Z',
        fullName: 'Test Candidate',
        dob: '2000-01-01',
        mobile: '9876543210',
        photoKey: null,
        category: 'GENERAL',
        isPwd: false,
        pwdType: null,
        scribeRequired: false,
        districtPreferences: ['d1', 'd2', 'd3'],
        feePaise: 50000,
        feeStatus: 'MAYBE',
      }),
    ).toThrow();
  });

  it('normalises a v2 admitcard.ready payload to the v1 consumer shape', () => {
    const payload = validateEventPayload(
      'admitcard.ready',
      {
        applicationId: '11111111-1111-4111-8111-111111111111',
        cardId: '33333333-3333-4333-8333-333333333333',
        version: 2,
        storageKey: 'admit-cards/v2.pdf',
        centreCode: 'CTR-1',
      },
      2,
    );
    expect(payload.objectKey).toBe('admit-cards/v2.pdf');
    expect(payload.version).toBe(2);
  });

  it('rejects a v2 admitcard.ready payload missing the renamed field', () => {
    expect(() =>
      validateEventPayload(
        'admitcard.ready',
        {
          applicationId: '11111111-1111-4111-8111-111111111111',
          cardId: '33333333-3333-4333-8333-333333333333',
          version: 2,
          centreCode: 'CTR-1',
        },
        2,
      ),
    ).toThrow();
  });
});

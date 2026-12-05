import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  allocate,
  buildMeritList,
  hashPlan,
  normalise,
  scoreSheet,
  type AllocationCandidate,
  type AllocationCentre,
  type AnswerKeyItem,
} from '@parikshahub/domain';

const districts = ['d1', 'd2', 'd3'] as const;

const centres: AllocationCentre[] = [
  {
    centreId: 'c1',
    districtId: 'd1',
    active: true,
    capacityByShift: {
      s1: { seats: 6, groundFloorSeats: 2, scribeSeats: 2 },
      s2: { seats: 4, groundFloorSeats: 1, scribeSeats: 1 },
    },
  },
  {
    centreId: 'c2',
    districtId: 'd2',
    active: true,
    capacityByShift: {
      s1: { seats: 5, groundFloorSeats: 1, scribeSeats: 0 },
      s2: { seats: 3, groundFloorSeats: 1, scribeSeats: 1 },
    },
  },
  {
    centreId: 'c3',
    districtId: 'd1',
    active: false,
    capacityByShift: {
      s1: { seats: 100, groundFloorSeats: 100, scribeSeats: 100 },
    },
  },
];

const candidateArb: fc.Arbitrary<AllocationCandidate> = fc.record({
  applicationId: fc.uuid(),
  applicationTime: fc.integer({ min: 0, max: 1_000_000 }).map((value) => value),
  shiftId: fc.constantFrom('s1', 's2'),
  districtPreferences: fc.tuple(
    fc.constantFrom(...districts),
    fc.constantFrom(...districts),
    fc.constantFrom(...districts),
  ),
  needsGroundFloor: fc.boolean(),
  needsScribe: fc.boolean(),
});

describe('allocation invariants', () => {
  it('never overfills a centre/shift and never assigns outside preferences', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(candidateArb, { maxLength: 60, selector: (row) => row.applicationId }),
        (candidates) => {
        const result = allocate(candidates, centres);
        expect(result.assignments).toHaveLength(result.stats.assigned);
        expect(new Set(result.assignments.map((row) => row.applicationId)).size).toBe(
          result.assignments.length,
        );
        expect(result.assignments.length + result.unallocated.length).toBe(candidates.length);

        const usage = new Map<string, number>();
        for (const row of result.assignments) {
          const key = `${row.centreId}|${row.shiftId}`;
          usage.set(key, (usage.get(key) ?? 0) + 1);
          const centre = centres.find((item) => item.centreId === row.centreId);
          expect(centre?.active).toBe(true);
          expect(centre?.districtId).toBe(row.districtId);
          const capacity = centre?.capacityByShift[row.shiftId];
          expect(capacity).toBeDefined();
          expect(row.seatNumber).toBeGreaterThanOrEqual(1);
          expect(row.seatNumber).toBeLessThanOrEqual(capacity!.seats);
          expect(row.districtId).toBe(centre!.districtId);
        }

        for (const [key, count] of usage) {
          const [centreId, shiftId] = key.split('|');
          const centre = centres.find((item) => item.centreId === centreId);
          expect(count).toBeLessThanOrEqual(centre!.capacityByShift[shiftId!]!.seats);
        }

        const byApplication = new Map(candidates.map((row) => [row.applicationId, row]));
        for (const row of result.assignments) {
          const candidate = byApplication.get(row.applicationId)!;
          expect(candidate.districtPreferences[row.preferenceIndex - 1]).toBe(row.districtId);
          expect(candidate.shiftId).toBe(row.shiftId);
        }

        // Every candidate is accounted for exactly once.
        expect(
          new Set([
            ...result.assignments.map((row) => row.applicationId),
            ...result.unallocated.map((row) => row.applicationId),
          ]).size,
        ).toBe(candidates.length);
      }),
      { numRuns: 200 },
    );
  });

  it('is deterministic and hash-consistent under input reordering', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(candidateArb, { maxLength: 40, selector: (row) => row.applicationId }),
        (candidates) => {
        const first = allocate(candidates, centres);
        const second = allocate([...candidates].reverse(), centres);
        expect(first.planHash).toBe(second.planHash);
        expect(first.assignments).toEqual(second.assignments);
        expect(first.planHash).toBe(hashPlan(first.assignments, first.unallocated));
      }),
      { numRuns: 100 },
    );
  });
});

describe('scoring invariants', () => {
  it('raw centi-marks equal the arithmetic contributions of every question', () => {
    const keyArb = fc.array(
      fc.record({
        questionNumber: fc.integer({ min: 1, max: 40 }),
        correctOptions: fc.uniqueArray(fc.constantFrom('A', 'B', 'C', 'D'), {
          minLength: 1,
          maxLength: 4,
        }),
        dropped: fc.boolean(),
      }),
      { minLength: 1, maxLength: 40 },
    );

    fc.assert(
      fc.property(keyArb, (rawKey) => {
        // Deduplicate question numbers so the key is valid.
        const seen = new Set<number>();
        const key: AnswerKeyItem[] = [];
        for (const item of rawKey) {
          if (!seen.has(item.questionNumber)) {
            seen.add(item.questionNumber);
            key.push(item);
          }
        }
        const score = scoreSheet(key, []);
        const expected = key.reduce(
          (total, item) => total + (item.dropped ? 100 : 0),
          0,
        );
        expect(score.rawCenti).toBe(expected);
        expect(score.correct + score.wrong + score.blank + score.dropped).toBe(key.length);
      }),
      { numRuns: 150 },
    );
  });
});

describe('normalisation invariants', () => {
  it('returns one record per input, finite values and a stable hash', () => {
    const rowArb = fc.record({
      applicationId: fc.uuid(),
      shiftId: fc.constantFrom('s1', 's2', 's3'),
      rawCenti: fc.integer({ min: -100_00, max: 150_00 }),
      wrongCount: fc.integer({ min: 0, max: 150 }),
      dob: fc.constantFrom('1999-01-01', '2000-06-15', '2001-12-31'),
    });

    fc.assert(
      fc.property(
        fc.uniqueArray(rowArb, {
          minLength: 1,
          maxLength: 80,
          selector: (row) => row.applicationId,
        }),
        (rows) => {
        const result = normalise(rows);
        expect(result.records).toHaveLength(rows.length);
        for (const record of result.records) {
          expect(Number.isFinite(record.normalisedCenti)).toBe(true);
          expect(Number.isInteger(record.normalisedCenti)).toBe(true);
        }
        expect(normalise([...rows].reverse()).versionHash).toBe(result.versionHash);
      }),
      { numRuns: 100 },
    );
  });
});

describe('merit invariants', () => {
  it('is a total order with sequential ranks', () => {
    const meritArb = fc.record({
      applicationId: fc.uuid(),
      normalisedCenti: fc.integer({ min: -50_00, max: 150_00 }),
      wrongCount: fc.integer({ min: 0, max: 150 }),
      dob: fc.constantFrom('1999-01-01', '2000-06-15', '2001-12-31'),
    });

    fc.assert(
      fc.property(fc.array(meritArb, { maxLength: 50 }), (rows) => {
        const list = buildMeritList(rows);
        expect(list).toHaveLength(rows.length);
        expect(list.map((row) => row.rank)).toEqual(rows.map((_row, index) => index + 1));
        for (let index = 1; index < list.length; index += 1) {
          const previous = list[index - 1]!;
          const current = list[index]!;
          expect(previous.normalisedCenti).toBeGreaterThanOrEqual(current.normalisedCenti);
          if (previous.normalisedCenti === current.normalisedCenti) {
            expect(previous.wrongCount).toBeLessThanOrEqual(current.wrongCount);
          }
          if (
            previous.normalisedCenti === current.normalisedCenti &&
            previous.wrongCount === current.wrongCount
          ) {
            expect(previous.dob <= current.dob).toBe(true);
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});

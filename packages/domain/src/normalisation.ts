import { createHash } from 'node:crypto';
import { roundToCenti } from '@parikshahub/shared-types';

/**
 * Shift normalisation, as specified:
 *
 *   normalised = ((raw - shiftMean) / shiftSd) * overallSd + overallMean
 *
 * rounded to two decimal places.
 *
 * Decisions on unspecified edge cases (also asserted in tests):
 *  - Standard deviation is the population SD (divide by N), because the shift
 *    is the whole population being scaled, not a sample.
 *  - If a shift SD is zero (all raw marks identical, or one candidate), there
 *    is no defined z-score; every candidate in that shift receives the overall
 *    mean. This preserves ordering and keeps results finite.
 *  - If the overall SD is zero, all marks are identical and the formula
 *    collapses to the overall mean.
 *  - Raw marks are integer centi-marks; the result is returned as centi-marks
 *    (2 decimal places), never as a binary float.
 */

export interface RawScoreInput {
  applicationId: string;
  shiftId: string;
  rawCenti: number;
  wrongCount: number;
  /** ISO date (YYYY-MM-DD). */
  dob: string;
}

export interface ShiftStatistics {
  shiftId: string;
  count: number;
  meanMarks: number;
  standardDeviationMarks: number;
  zeroSd: boolean;
}

export interface NormalisedRecord extends RawScoreInput {
  normalisedCenti: number;
  shiftMeanMarks: number;
  shiftSdMarks: number;
}

export interface NormalisationResult {
  records: NormalisedRecord[];
  shifts: ShiftStatistics[];
  overall: { count: number; meanMarks: number; standardDeviationMarks: number };
  /** Hash of the full input plus result, for traceability and replay checks. */
  versionHash: string;
}

function mean(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function populationSd(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const average = mean(values);
  const variance =
    values.reduce((sum, value) => sum + (value - average) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

export function normalise(scores: readonly RawScoreInput[]): NormalisationResult {
  // Aggregation order must not depend on caller ordering: floating-point
  // addition is not associative, and the version hash is used to prove that a
  // rerun produced the same result. Sort by the unique application id first.
  const orderedScores = [...scores].sort((a, b) => a.applicationId.localeCompare(b.applicationId));

  const byShift = new Map<string, RawScoreInput[]>();
  for (const score of orderedScores) {
    const list = byShift.get(score.shiftId) ?? [];
    list.push(score);
    byShift.set(score.shiftId, list);
  }

  const allMarks = orderedScores.map((score) => score.rawCenti / 100);
  const overallMean = mean(allMarks);
  const overallSd = populationSd(allMarks);

  const shifts: ShiftStatistics[] = [];
  const shiftStats = new Map<string, ShiftStatistics>();

  for (const [shiftId, list] of byShift) {
    const marksList = list.map((score) => score.rawCenti / 100);
    const shiftMean = mean(marksList);
    const shiftSd = populationSd(marksList);
    const stats: ShiftStatistics = {
      shiftId,
      count: list.length,
      meanMarks: shiftMean,
      standardDeviationMarks: shiftSd,
      zeroSd: shiftSd === 0,
    };
    shifts.push(stats);
    shiftStats.set(shiftId, stats);
  }
  shifts.sort((a, b) => a.shiftId.localeCompare(b.shiftId));

  const records: NormalisedRecord[] = orderedScores.map((score) => {
    const stats = shiftStats.get(score.shiftId);
    if (stats === undefined) {
      throw new Error(`Missing shift statistics for ${score.shiftId}`);
    }
    const rawMarks = score.rawCenti / 100;
    const normalisedMarks =
      stats.zeroSd || overallSd === 0
        ? overallMean
        : ((rawMarks - stats.meanMarks) / stats.standardDeviationMarks) * overallSd +
          overallMean;

    return {
      ...score,
      normalisedCenti: roundToCenti(normalisedMarks),
      shiftMeanMarks: stats.meanMarks,
      shiftSdMarks: stats.standardDeviationMarks,
    };
  });

  // Stable order keeps the hash independent of input ordering.
  records.sort((a, b) => a.applicationId.localeCompare(b.applicationId));

  const versionHash = createHash('sha256')
    .update(
      JSON.stringify({
        shifts: shifts.map((s) => ({
          shiftId: s.shiftId,
          count: s.count,
          mean: s.meanMarks,
          sd: s.standardDeviationMarks,
        })),
        overall: { mean: overallMean, sd: overallSd },
        records: records.map((r) => ({
          applicationId: r.applicationId,
          shiftId: r.shiftId,
          rawCenti: r.rawCenti,
          normalisedCenti: r.normalisedCenti,
        })),
      }),
    )
    .digest('hex');

  return {
    records,
    shifts,
    overall: {
      count: orderedScores.length,
      meanMarks: overallMean,
      standardDeviationMarks: overallSd,
    },
    versionHash,
  };
}

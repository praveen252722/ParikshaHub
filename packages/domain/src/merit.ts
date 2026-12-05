/**
 * Merit ranking.
 *
 * Ordering from the brief:
 *  1. higher normalised marks
 *  2. fewer wrong answers
 *  3. earlier date of birth
 *
 * Final tie-break on applicationId is our own deterministic choice so that two
 * candidates with identical marks, wrong counts and DOB always rank stably and
 * a rebuild of the list produces byte-identical output.
 */

export interface MeritCandidate {
  applicationId: string;
  normalisedCenti: number;
  wrongCount: number;
  /** ISO date (YYYY-MM-DD). */
  dob: string;
}

export interface MeritEntry extends MeritCandidate {
  rank: number;
}

export function compareForMerit(a: MeritCandidate, b: MeritCandidate): number {
  if (a.normalisedCenti !== b.normalisedCenti) {
    return b.normalisedCenti - a.normalisedCenti;
  }
  if (a.wrongCount !== b.wrongCount) {
    return a.wrongCount - b.wrongCount;
  }
  if (a.dob !== b.dob) {
    return a.dob < b.dob ? -1 : 1;
  }
  return a.applicationId.localeCompare(b.applicationId);
}

export function buildMeritList(candidates: readonly MeritCandidate[]): MeritEntry[] {
  return [...candidates]
    .sort(compareForMerit)
    .map((candidate, index) => ({ ...candidate, rank: index + 1 }));
}

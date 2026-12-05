import { marks, roundToCenti } from '@parikshahub/shared-types';

/**
 * Answer-sheet scoring.
 *
 * Rules from the brief:
 *  - correct +1, wrong -0.25, blank 0
 *  - a dropped question gives everyone +1
 *  - a question with more than one correct answer accepts any valid answer.
 *
 * Multiple-correct decision: an OMR response is a set of options. A response is
 * accepted when it is either exactly one of the listed correct options, or the
 * complete set of correct options. Selecting two options on a question that has
 * one correct answer is wrong. This covers "accept any valid answer" without
 * silently rewarding contradictory marks.
 */

export interface AnswerKeyItem {
  questionNumber: number;
  correctOptions: readonly string[];
  dropped: boolean;
}

export interface SheetAnswer {
  questionNumber: number;
  selectedOptions: readonly string[];
}

export interface ScoreBreakdown {
  rawCenti: number;
  correct: number;
  wrong: number;
  blank: number;
  dropped: number;
  questions: number;
}

export class ScoringInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScoringInputError';
  }
}

export function validateScoringInput(
  key: readonly AnswerKeyItem[],
  answers: readonly SheetAnswer[],
  expectedQuestions?: number,
): void {
  const seenQuestions = new Set<number>();
  for (const item of key) {
    if (seenQuestions.has(item.questionNumber)) {
      throw new ScoringInputError(`Duplicate key question ${item.questionNumber}`);
    }
    seenQuestions.add(item.questionNumber);
    if (!item.dropped && item.correctOptions.length === 0) {
      throw new ScoringInputError(
        `Question ${item.questionNumber} has no correct options and is not dropped`,
      );
    }
  }
  if (expectedQuestions !== undefined && key.length !== expectedQuestions) {
    throw new ScoringInputError(
      `Expected ${expectedQuestions} key questions, received ${key.length}`,
    );
  }

  const seenAnswers = new Set<number>();
  for (const answer of answers) {
    if (seenAnswers.has(answer.questionNumber)) {
      throw new ScoringInputError(`Duplicate answer for question ${answer.questionNumber}`);
    }
    seenAnswers.add(answer.questionNumber);
    if (!seenQuestions.has(answer.questionNumber)) {
      throw new ScoringInputError(`Answer for unknown question ${answer.questionNumber}`);
    }
  }
}

function isCorrect(
  selected: readonly string[],
  correct: readonly string[],
): boolean {
  if (selected.length === 0) {
    return false;
  }
  if (selected.length === 1) {
    return correct.includes(selected[0] as string);
  }
  if (selected.length !== correct.length) {
    return false;
  }
  const selectedSet = new Set(selected);
  return correct.every((option) => selectedSet.has(option));
}

export function scoreSheet(
  key: readonly AnswerKeyItem[],
  answers: readonly SheetAnswer[],
  expectedQuestions?: number,
): ScoreBreakdown {
  validateScoringInput(key, answers, expectedQuestions);

  const answerByQuestion = new Map(answers.map((answer) => [answer.questionNumber, answer]));
  let rawCenti = 0;
  let correct = 0;
  let wrong = 0;
  let blank = 0;
  let dropped = 0;

  for (const item of key) {
    if (item.dropped) {
      rawCenti += marks.droppedCenti;
      dropped += 1;
      continue;
    }

    const answer = answerByQuestion.get(item.questionNumber);
    const selected = answer?.selectedOptions ?? [];

    if (selected.length === 0) {
      rawCenti += marks.blankCenti;
      blank += 1;
      continue;
    }

    if (isCorrect(selected, item.correctOptions)) {
      rawCenti += marks.correctCenti;
      correct += 1;
    } else {
      rawCenti += marks.wrongCenti;
      wrong += 1;
    }
  }

  return {
    rawCenti,
    correct,
    wrong,
    blank,
    dropped,
    questions: key.length,
  };
}

/** Convenience for a single-answer key, used by tests and imports. */
export function answerKeyFromMap(
  answers: Readonly<Record<number, string>>,
  droppedQuestions: readonly number[] = [],
): AnswerKeyItem[] {
  const dropped = new Set(droppedQuestions);
  return Object.entries(answers)
    .map(([question, option]) => ({
      questionNumber: Number(question),
      correctOptions: [option],
      dropped: dropped.has(Number(question)),
    }))
    .sort((a, b) => a.questionNumber - b.questionNumber);
}

export { roundToCenti };

import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  scoreSheet,
  type AnswerKeyItem,
  type ScoreBreakdown,
  type SheetAnswer,
} from '@parikshahub/domain';
import type { AnswerKeyVersion } from './generated/prisma/index.js';
import { conflict } from '@parikshahub/service-kit';

export const keyQuestionSchema = z.object({
  questionNumber: z.number().int().positive(),
  correctOptions: z.array(z.string().min(1).max(8)).min(1).max(6),
  dropped: z.boolean().default(false),
});

export type KeyQuestion = z.infer<typeof keyQuestionSchema>;

export const answerItemSchema = z.object({
  questionNumber: z.number().int().positive(),
  selectedOptions: z.array(z.string().min(1).max(8)).max(6).default([]),
});

export const answerSheetInputSchema = z.object({
  sheetCode: z.string().min(1).max(80),
  applicationId: z.string().uuid().optional(),
  answers: z.array(answerItemSchema).max(500).default([]),
  imageKey: z.string().min(1).max(512).optional(),
  /** Set by a scanning hub when OCR could not read the sheet at all. */
  unreadable: z.boolean().default(false),
});

export function normaliseKey(questions: readonly KeyQuestion[]): KeyQuestion[] {
  const seen = new Set<number>();
  const normalised = questions
    .map((question) => ({
      questionNumber: question.questionNumber,
      correctOptions: [...new Set(question.correctOptions.map((option) => option.trim()))].sort(),
      dropped: question.dropped,
    }))
    .sort((a, b) => a.questionNumber - b.questionNumber);

  for (const question of normalised) {
    if (seen.has(question.questionNumber)) {
      throw conflict(`Duplicate question number ${question.questionNumber} in answer key`);
    }
    seen.add(question.questionNumber);
    if (!question.dropped && question.correctOptions.length === 0) {
      throw conflict(`Question ${question.questionNumber} needs a correct option`);
    }
  }
  return normalised;
}

export function keyContentHash(shiftId: string, questions: readonly KeyQuestion[]): string {
  return createHash('sha256')
    .update(JSON.stringify({ shiftId, questions }))
    .digest('hex');
}

export function parseKeyQuestions(value: unknown): KeyQuestion[] {
  return z.array(keyQuestionSchema).parse(value);
}

export function parseSheetAnswers(value: unknown): SheetAnswer[] {
  return z
    .array(answerItemSchema)
    .parse(value)
    .map((answer) => ({
      questionNumber: answer.questionNumber,
      selectedOptions: answer.selectedOptions,
    }));
}

export function toKeyItems(version: Pick<AnswerKeyVersion, 'questions'>): AnswerKeyItem[] {
  return parseKeyQuestions(version.questions).map((question) => ({
    questionNumber: question.questionNumber,
    correctOptions: question.correctOptions,
    dropped: question.dropped,
  }));
}

export interface SheetScore {
  breakdown: ScoreBreakdown;
  keyVersionId: string;
}

export function scoreAnswers(
  version: Pick<AnswerKeyVersion, 'id' | 'questions'>,
  answers: unknown,
): SheetScore {
  const keyItems = toKeyItems(version);
  const sheetAnswers = parseSheetAnswers(answers);
  const breakdown = scoreSheet(keyItems, sheetAnswers, keyItems.length);
  return { breakdown, keyVersionId: version.id };
}

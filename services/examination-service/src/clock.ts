import { clockFromEnv } from '@parikshahub/shared-types';

export const clock = clockFromEnv();

export function now(): Date {
  return clock.now();
}

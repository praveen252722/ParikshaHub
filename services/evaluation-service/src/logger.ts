import { createLogger } from '@parikshahub/logger';
import { env } from './env.js';

export const logger = createLogger({ service: 'evaluation-service', level: env.LOG_LEVEL });

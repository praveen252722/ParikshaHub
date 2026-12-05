import { createLogger } from '@parikshahub/logger';
import { env } from './env.js';

export const logger = createLogger({ service: 'notification-service', level: env.LOG_LEVEL });

import type { z } from 'zod';
import type { WebhookVerificationSchema, WebhookEventSchema } from './schemas.js';

export type WebhookVerification = z.infer<typeof WebhookVerificationSchema>;
export type WebhookEvent = z.infer<typeof WebhookEventSchema>;

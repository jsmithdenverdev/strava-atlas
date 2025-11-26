import { z } from 'zod';

// GET verification
export const WebhookVerificationSchema = z.object({
  'hub.mode': z.literal('subscribe'),
  'hub.verify_token': z.string(),
  'hub.challenge': z.string(),
});

// POST event
export const WebhookEventSchema = z.object({
  aspect_type: z.enum(['create', 'update', 'delete']),
  event_time: z.number(),
  object_id: z.number(),
  object_type: z.enum(['activity', 'athlete']),
  owner_id: z.number(),
  subscription_id: z.number(),
  updates: z.record(z.unknown()).optional(),
});

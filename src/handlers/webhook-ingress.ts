import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { logger as createLogger, type Logger } from '../logger/index.js';
import { WebhookVerificationSchema, WebhookEventSchema } from '../strava/schemas.js';

type Dependencies = {
  logger: Logger;
  verifyToken: string;
};

// Main handler logic (pure function)
export const webhookIngress =
  ({ logger, verifyToken }: Dependencies) =>
  async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
    const method = event.requestContext.http.method;
    logger.info('Webhook request', { method });

    // GET: Verification handshake
    if (method === 'GET') {
      const result = WebhookVerificationSchema.safeParse(event.queryStringParameters);
      if (!result.success) {
        return { statusCode: 400, body: JSON.stringify({ error: 'Invalid params' }) };
      }
      if (result.data['hub.verify_token'] !== verifyToken) {
        logger.warn('Token mismatch');
        return { statusCode: 403, body: JSON.stringify({ error: 'Forbidden' }) };
      }
      logger.info('Verification success');
      return { statusCode: 200, body: JSON.stringify({ 'hub.challenge': result.data['hub.challenge'] }) };
    }

    // POST: Event notification
    if (method === 'POST') {
      if (!event.body) {
        return { statusCode: 400, body: JSON.stringify({ error: 'Empty body' }) };
      }

      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(event.body);
      } catch {
        logger.error('Invalid JSON body');
        return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) };
      }

      const result = WebhookEventSchema.safeParse(parsedBody);
      if (!result.success) {
        logger.error('Invalid event', { errors: result.error.errors });
        return { statusCode: 400, body: JSON.stringify({ error: 'Invalid payload' }) };
      }

      // Filter: Only activity creation
      if (result.data.object_type !== 'activity' || result.data.aspect_type !== 'create') {
        logger.info('Ignoring event', { type: result.data.object_type, aspect: result.data.aspect_type });
        return { statusCode: 200, body: 'OK' };
      }

      logger.info('Activity created', { activityId: result.data.object_id });
      // TODO: Phase 3 will add Step Function trigger here
      return { statusCode: 200, body: 'OK' };
    }

    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  };

// Lambda export with DI
export const handler = webhookIngress({
  logger: createLogger(),
  verifyToken: process.env.STRAVA_WEBHOOK_VERIFY_TOKEN!,
});

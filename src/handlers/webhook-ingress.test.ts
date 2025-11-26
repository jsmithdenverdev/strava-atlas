import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { webhookIngress } from './webhook-ingress.js';

describe('webhook-ingress', () => {
  // Helper to narrow result type (our handler always returns structured results)
  const asStructured = (result: unknown): APIGatewayProxyStructuredResultV2 =>
    result as APIGatewayProxyStructuredResultV2;
  const mockLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };

  const createHandler = (verifyToken = 'test-token') =>
    webhookIngress({ logger: mockLogger, verifyToken });

  const createEvent = (overrides: Partial<APIGatewayProxyEventV2> = {}): APIGatewayProxyEventV2 =>
    ({
      requestContext: {
        http: { method: 'GET', path: '/webhook', protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test' },
        accountId: '123',
        apiId: 'api',
        domainName: 'test',
        domainPrefix: 'test',
        requestId: 'req-1',
        routeKey: 'GET /webhook',
        stage: 'dev',
        time: '2024-01-01T00:00:00Z',
        timeEpoch: 0,
      },
      rawPath: '/webhook',
      rawQueryString: '',
      headers: {},
      isBase64Encoded: false,
      ...overrides,
    }) as APIGatewayProxyEventV2;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('GET verification', () => {
    it('should return challenge on valid verification', async () => {
      const handler = createHandler();
      const event = createEvent({
        queryStringParameters: {
          'hub.mode': 'subscribe',
          'hub.verify_token': 'test-token',
          'hub.challenge': 'challenge-123',
        },
      });

      const result = asStructured(await handler(event));

      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body!)).toEqual({ 'hub.challenge': 'challenge-123' });
      expect(mockLogger.info).toHaveBeenCalledWith('Verification success');
    });

    it('should return 403 on invalid token', async () => {
      const handler = createHandler();
      const event = createEvent({
        queryStringParameters: {
          'hub.mode': 'subscribe',
          'hub.verify_token': 'wrong-token',
          'hub.challenge': 'challenge-123',
        },
      });

      const result = asStructured(await handler(event));

      expect(result.statusCode).toBe(403);
      expect(mockLogger.warn).toHaveBeenCalledWith('Token mismatch');
    });

    it('should return 400 on missing params', async () => {
      const handler = createHandler();
      const event = createEvent({
        queryStringParameters: {},
      });

      const result = asStructured(await handler(event));

      expect(result.statusCode).toBe(400);
    });

    it('should return 400 on invalid hub.mode', async () => {
      const handler = createHandler();
      const event = createEvent({
        queryStringParameters: {
          'hub.mode': 'invalid',
          'hub.verify_token': 'test-token',
          'hub.challenge': 'challenge-123',
        },
      });

      const result = asStructured(await handler(event));

      expect(result.statusCode).toBe(400);
    });
  });

  describe('POST event handling', () => {
    it('should return 200 on activity create event', async () => {
      const handler = createHandler();
      const event = createEvent({
        requestContext: {
          http: { method: 'POST', path: '/webhook', protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test' },
          accountId: '123',
          apiId: 'api',
          domainName: 'test',
          domainPrefix: 'test',
          requestId: 'req-1',
          routeKey: 'POST /webhook',
          stage: 'dev',
          time: '2024-01-01T00:00:00Z',
          timeEpoch: 0,
        },
        body: JSON.stringify({
          aspect_type: 'create',
          event_time: 1234567890,
          object_id: 12345,
          object_type: 'activity',
          owner_id: 67890,
          subscription_id: 1,
        }),
      });

      const result = asStructured(await handler(event));

      expect(result.statusCode).toBe(200);
      expect(result.body).toBe('OK');
      expect(mockLogger.info).toHaveBeenCalledWith('Activity created', { activityId: 12345 });
    });

    it('should ignore non-activity events', async () => {
      const handler = createHandler();
      const event = createEvent({
        requestContext: {
          http: { method: 'POST', path: '/webhook', protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test' },
          accountId: '123',
          apiId: 'api',
          domainName: 'test',
          domainPrefix: 'test',
          requestId: 'req-1',
          routeKey: 'POST /webhook',
          stage: 'dev',
          time: '2024-01-01T00:00:00Z',
          timeEpoch: 0,
        },
        body: JSON.stringify({
          aspect_type: 'update',
          event_time: 1234567890,
          object_id: 67890,
          object_type: 'athlete',
          owner_id: 67890,
          subscription_id: 1,
        }),
      });

      const result = asStructured(await handler(event));

      expect(result.statusCode).toBe(200);
      expect(mockLogger.info).toHaveBeenCalledWith('Ignoring event', { type: 'athlete', aspect: 'update' });
    });

    it('should ignore activity update events', async () => {
      const handler = createHandler();
      const event = createEvent({
        requestContext: {
          http: { method: 'POST', path: '/webhook', protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test' },
          accountId: '123',
          apiId: 'api',
          domainName: 'test',
          domainPrefix: 'test',
          requestId: 'req-1',
          routeKey: 'POST /webhook',
          stage: 'dev',
          time: '2024-01-01T00:00:00Z',
          timeEpoch: 0,
        },
        body: JSON.stringify({
          aspect_type: 'update',
          event_time: 1234567890,
          object_id: 12345,
          object_type: 'activity',
          owner_id: 67890,
          subscription_id: 1,
        }),
      });

      const result = asStructured(await handler(event));

      expect(result.statusCode).toBe(200);
      expect(mockLogger.info).toHaveBeenCalledWith('Ignoring event', { type: 'activity', aspect: 'update' });
    });

    it('should return 400 on empty body', async () => {
      const handler = createHandler();
      const event = createEvent({
        requestContext: {
          http: { method: 'POST', path: '/webhook', protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test' },
          accountId: '123',
          apiId: 'api',
          domainName: 'test',
          domainPrefix: 'test',
          requestId: 'req-1',
          routeKey: 'POST /webhook',
          stage: 'dev',
          time: '2024-01-01T00:00:00Z',
          timeEpoch: 0,
        },
        body: undefined,
      });

      const result = asStructured(await handler(event));

      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body!)).toEqual({ error: 'Empty body' });
    });

    it('should return 400 on invalid JSON', async () => {
      const handler = createHandler();
      const event = createEvent({
        requestContext: {
          http: { method: 'POST', path: '/webhook', protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test' },
          accountId: '123',
          apiId: 'api',
          domainName: 'test',
          domainPrefix: 'test',
          requestId: 'req-1',
          routeKey: 'POST /webhook',
          stage: 'dev',
          time: '2024-01-01T00:00:00Z',
          timeEpoch: 0,
        },
        body: 'not-valid-json{',
      });

      const result = asStructured(await handler(event));

      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body!)).toEqual({ error: 'Invalid JSON' });
    });

    it('should return 400 on invalid payload schema', async () => {
      const handler = createHandler();
      const event = createEvent({
        requestContext: {
          http: { method: 'POST', path: '/webhook', protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test' },
          accountId: '123',
          apiId: 'api',
          domainName: 'test',
          domainPrefix: 'test',
          requestId: 'req-1',
          routeKey: 'POST /webhook',
          stage: 'dev',
          time: '2024-01-01T00:00:00Z',
          timeEpoch: 0,
        },
        body: JSON.stringify({ invalid: 'payload' }),
      });

      const result = asStructured(await handler(event));

      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body!)).toEqual({ error: 'Invalid payload' });
    });
  });

  describe('HTTP method routing', () => {
    it('should return 405 for unsupported methods', async () => {
      const handler = createHandler();
      const event = createEvent({
        requestContext: {
          http: { method: 'DELETE', path: '/webhook', protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test' },
          accountId: '123',
          apiId: 'api',
          domainName: 'test',
          domainPrefix: 'test',
          requestId: 'req-1',
          routeKey: 'DELETE /webhook',
          stage: 'dev',
          time: '2024-01-01T00:00:00Z',
          timeEpoch: 0,
        },
      });

      const result = asStructured(await handler(event));

      expect(result.statusCode).toBe(405);
      expect(JSON.parse(result.body!)).toEqual({ error: 'Method not allowed' });
    });
  });
});

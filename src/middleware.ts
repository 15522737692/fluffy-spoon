// 可观测性/健壮性中间件：requestId、统一错误、简单限流

import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

let reqCounter = 0;

export function requestIdHook(
  req: FastifyRequest,
  _reply: FastifyReply,
  done: (err?: Error) => void,
): void {
  reqCounter += 1;
  const incoming = req.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && incoming.trim() !== ''
      ? incoming.trim()
      : `req-${reqCounter}`;
  req.headers['x-request-id'] = id;
  done();
}

export function setErrorHandler(fastify: FastifyInstance): void {
  fastify.setErrorHandler((err: Error, req: FastifyRequest, reply: FastifyReply) => {
    const requestId = (req.headers['x-request-id'] as string) || 'unknown';
    const message = err.message ?? String(err);

    if (message.startsWith('INVALID_') || message.startsWith('CARD_') || message === 'GAME_NOT_COMPLETED') {
      req.log.warn({ requestId, err: message }, 'bad request');
      return reply.status(400).send({
        error: message,
        requestId,
      });
    }

    req.log.error({ requestId, err: message }, 'internal error');
    return reply.status(500).send({
      error: 'INTERNAL_ERROR',
      requestId,
    });
  });
}

// 简单内存限流：每 IP 窗口内最多 max 次请求
const buckets = new Map<string, { count: number; windowStart: number }>();
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 120;

export function rateLimit(
  req: FastifyRequest,
  reply: FastifyReply,
  done: (err?: Error) => void,
): void {
  const ip = req.ip ?? 'unknown';
  const now = Date.now();
  const bucket = buckets.get(ip);
  if (!bucket || now - bucket.windowStart >= WINDOW_MS) {
    buckets.set(ip, { count: 1, windowStart: now });
    done();
    return;
  }
  bucket.count += 1;
  if (bucket.count > MAX_PER_WINDOW) {
    // 超限：直接响应 429 后 return，不调用 done（reply 已发送，请求链终止）
    reply.status(429).send({ error: 'RATE_LIMITED', requestId: req.headers['x-request-id'] });
    return;
  }
  done();
}

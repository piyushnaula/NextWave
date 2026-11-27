import { Controller, Get, Header, Headers, Injectable, Module, NestMiddleware } from '@nestjs/common';
import { ErrorCode } from '@nextwave/shared';
import type { NextFunction, Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { Public } from '../common/decorators/auth.decorators';
import { AppError } from '../common/errors/app-error';
import { AppConfig } from '../config/config.module';
import { LatencyWindow } from './latency-window';

export const registry = new Registry();
collectDefaultMetrics({ register: registry });

export const httpDuration = new Histogram({
  name: 'nextwave_http_request_duration_seconds',
  help: 'HTTP request latency',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [registry],
});
export const socketsGauge = new Gauge({ name: 'nextwave_sockets', help: 'Connected sockets on this instance', registers: [registry] });
export const canvasDecisions = new Counter({
  name: 'nextwave_canvas_decisions_total',
  help: 'Canvas element decisions',
  labelNames: ['result'],
  registers: [registry],
});
export const chatMessages = new Counter({ name: 'nextwave_chat_messages_total', help: 'Chat messages stored', registers: [registry] });
export const chatSendDuration = new Histogram({
  name: 'nextwave_chat_send_seconds',
  help: 'Chat send latency, request to ack (NFR target p95 < 0.3 s)',
  buckets: [0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1],
  registers: [registry],
});
export const canvasOpDuration = new Histogram({
  name: 'nextwave_canvas_op_seconds',
  help: 'Canvas update latency, receive to ack (NFR target p95 < 0.15 s)',
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.15, 0.3, 1],
  registers: [registry],
});
export const retentionPurged = new Counter({
  name: 'nextwave_retention_purged_total',
  help: 'Rows cleaned by retention jobs',
  labelNames: ['kind'],
  registers: [registry],
});

/** The latencies Admin › System shows, with their targets (02-architecture NFRs). */
export const LATENCY = {
  chat: { histogram: chatSendDuration, window: new LatencyWindow(), targetMs: 300 },
  canvas: { histogram: canvasOpDuration, window: new LatencyWindow(), targetMs: 150 },
} as const;
export type LatencyKind = keyof typeof LATENCY;

/** Starts a timer; calling the result records into the Prometheus histogram and the rolling window. */
export function timeOp(kind: LatencyKind): () => void {
  const started = process.hrtime.bigint();
  return () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    LATENCY[kind].histogram.observe(ms / 1000);
    LATENCY[kind].window.record(ms);
  };
}

export const recentP95 = (): Record<LatencyKind, number | null> => ({
  chat: LATENCY.chat.window.p95(),
  canvas: LATENCY.canvas.window.p95(),
});

@Injectable()
export class HttpMetricsMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const end = httpDuration.startTimer();
    res.on('finish', () => {
      // Use the matched route pattern (not the raw URL) to keep label cardinality bounded.
      const route = (req.route?.path as string | undefined) ?? 'unmatched';
      end({ method: req.method, route: `${req.baseUrl ?? ''}${route}`, status: String(res.statusCode) });
    });
    next();
  }
}

@Controller('metrics')
export class MetricsController {
  constructor(private readonly config: AppConfig) {}

  /**
   * Prometheus scrape. Nginx keeps /metrics off the internet; METRICS_TOKEN adds a bearer check
   * for setups where the scraper is not on the private network.
   */
  @Public()
  @Get()
  @Header('Content-Type', registry.contentType)
  metrics(@Headers('authorization') auth?: string) {
    const token = this.config.env.METRICS_TOKEN;
    if (token) {
      const given = Buffer.from(auth?.startsWith('Bearer ') ? auth.slice(7) : '');
      const want = Buffer.from(token);
      if (given.length !== want.length || !timingSafeEqual(given, want)) throw AppError.unauthorized('Metrics token required.', ErrorCode.UNAUTHENTICATED);
    }
    return registry.metrics();
  }
}

@Module({ controllers: [MetricsController], providers: [HttpMetricsMiddleware] })
export class MetricsModule {}

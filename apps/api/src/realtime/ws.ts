import { Logger } from '@nestjs/common';
import type { SocketAck } from '@nextwave/shared';
import type { Socket } from 'socket.io';
import type { ZodTypeAny, z } from 'zod';
import type { AuthUser } from '../common/decorators/auth.decorators';
import { toErrorResponse } from '../common/filters/all-exceptions.filter';

const logger = new Logger('WsHandler');

export interface SocketData {
  user: AuthUser;
}

export type AuthedSocket = Socket<Record<string, never>, Record<string, never>, Record<string, never>, SocketData>;

/**
 * Wraps a socket handler: validates the payload with a shared Zod schema, runs the handler
 * with the authenticated user, and always answers with a `SocketAck` envelope so clients
 * get the same error codes as REST.
 */
export async function handleWs<S extends ZodTypeAny, R>(
  client: AuthedSocket,
  schema: S,
  payload: unknown,
  fn: (user: AuthUser, input: z.infer<S>) => Promise<R> | R,
): Promise<SocketAck<R>> {
  try {
    const input = schema.parse(payload);
    const data = await fn(client.data.user, input);
    return { ok: true, data };
  } catch (err) {
    const { status, body } = toErrorResponse(err);
    if (status >= 500) logger.error(err instanceof Error ? err.stack : String(err));
    return { ok: false, error: { code: body.error.code, message: body.error.message } };
  }
}

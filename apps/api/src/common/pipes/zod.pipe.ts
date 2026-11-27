import { PipeTransform } from '@nestjs/common';
import type { ZodTypeAny, z } from 'zod';

/**
 * Validates and coerces input with a shared Zod schema.
 * Usage: `@Body(new ZodPipe(loginSchema)) body: LoginInput`.
 * Throws ZodError → mapped to 400 VALIDATION by the global filter.
 */
export class ZodPipe<S extends ZodTypeAny> implements PipeTransform<unknown, z.infer<S>> {
  constructor(private readonly schema: S) {}
  transform(value: unknown): z.infer<S> {
    return this.schema.parse(value);
  }
}

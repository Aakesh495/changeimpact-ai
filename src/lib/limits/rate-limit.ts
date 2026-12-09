import { AppError } from '@/lib/validation';

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Best-effort per-instance sliding-window IP rate limiter.
 * On Vercel serverless, state is isolated per warm function instance and is not
 * globally consistent across cold starts or concurrent instances.
 */
export class InMemoryRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, Bucket>();

  constructor(maxRequests = 20, windowMs = 60_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(clientKey: string): { remaining: number; resetAt: number } {
    const now = Date.now();
    const existing = this.buckets.get(clientKey);
    if (!existing || existing.resetAt <= now) {
      const next: Bucket = { count: 1, resetAt: now + this.windowMs };
      this.buckets.set(clientKey, next);
      return { remaining: this.maxRequests - 1, resetAt: next.resetAt };
    }

    if (existing.count >= this.maxRequests) {
      throw new AppError(
        'RATE_LIMITED',
        'Too many analysis requests from this client. Please retry shortly.',
        429,
        true,
      );
    }

    existing.count += 1;
    return { remaining: this.maxRequests - existing.count, resetAt: existing.resetAt };
  }
}

export const analyzeRateLimiter = new InMemoryRateLimiter(25, 60_000);

export function getClientKeyFromHeaders(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return headers.get('x-real-ip')?.trim() || 'local-client';
}

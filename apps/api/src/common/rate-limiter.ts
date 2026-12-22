import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Minimal in-memory fixed-window rate limiter for public endpoints.
 *
 * Deliberately dependency-free. State is per-process: behind multiple API
 * instances each instance enforces its own window, so the effective limit
 * scales with instance count. That is acceptable as a first line against
 * brute force/flood (complement, not replace, edge/WAF limits); move to a
 * shared store before relying on exact global limits.
 */
export class RateLimiter {
  private readonly buckets = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(private readonly maxKeys = 10_000) {}

  /** Current count for key inside its window (0 when expired/absent). */
  count(key: string, now = Date.now()): number {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) return 0;
    return bucket.count;
  }

  /** True when key already reached limit inside the current window. */
  isBlocked(key: string, limit: number, now = Date.now()): boolean {
    return this.count(key, now) >= limit;
  }

  /** Record one hit; returns the new count inside the window. */
  hit(key: string, windowMs: number, now = Date.now()): number {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.prune(now);
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return 1;
    }
    bucket.count += 1;
    return bucket.count;
  }

  /** Record one hit and throw 429 when it exceeds limit. */
  hitOrThrow(
    key: string,
    limit: number,
    windowMs: number,
    now = Date.now(),
  ): void {
    if (this.hit(key, windowMs, now) > limit) {
      throw tooManyAttempts();
    }
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  private prune(now: number): void {
    if (this.buckets.size < this.maxKeys) return;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
    // Still full of live buckets: drop oldest-inserted to bound memory.
    while (this.buckets.size >= this.maxKeys) {
      const oldest = this.buckets.keys().next().value;
      if (oldest === undefined) break;
      this.buckets.delete(oldest);
    }
  }
}

export function tooManyAttempts(): HttpException {
  return new HttpException(
    'Too many attempts. Try again later.',
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

import { HttpException } from '@nestjs/common';
import { RateLimiter } from './rate-limiter.js';

describe('RateLimiter', () => {
  it('allows up to the limit and blocks beyond it', () => {
    const limiter = new RateLimiter();
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i += 1) {
      limiter.hitOrThrow('k', 5, 60_000, t0 + i);
    }
    expect(limiter.isBlocked('k', 5, t0 + 10)).toBe(true);
    expect(() => limiter.hitOrThrow('k', 5, 60_000, t0 + 11)).toThrow(
      HttpException,
    );
    try {
      limiter.hitOrThrow('k', 5, 60_000, t0 + 12);
    } catch (error) {
      expect((error as HttpException).getStatus()).toBe(429);
    }
  });

  it('expires the window and resets on demand', () => {
    const limiter = new RateLimiter();
    limiter.hit('k', 1_000, 0);
    limiter.hit('k', 1_000, 100);
    expect(limiter.count('k', 500)).toBe(2);
    expect(limiter.count('k', 1_001)).toBe(0);
    limiter.hit('k', 1_000, 2_000);
    limiter.reset('k');
    expect(limiter.count('k', 2_100)).toBe(0);
  });

  it('keeps keys independent', () => {
    const limiter = new RateLimiter();
    limiter.hit('a', 1_000, 0);
    expect(limiter.count('b', 0)).toBe(0);
  });
});

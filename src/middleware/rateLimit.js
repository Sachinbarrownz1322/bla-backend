export function createRateLimiter({ windowMs = 15 * 60 * 1000, maxAttempts = 10, message = 'Too many requests, please try again later.' } = {}) {
  const buckets = new Map();
  return (req, res, next) => {
    const key = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || 'unknown';
    const now = Date.now();
    const record = buckets.get(key);

    if (!record || now > record.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (record.count >= maxAttempts) {
      const retryAfterSeconds = Math.ceil((record.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        success: false,
        message,
        retryAfterSeconds,
      });
    }

    record.count += 1;
    return next();
  };
}

export const loginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxAttempts: 10,
  message: 'Too many authentication attempts. Please try again in 15 minutes.',
});

export const otpRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxAttempts: 25,
  message: 'Too many OTP verification requests. Please try again in 15 minutes.',
});

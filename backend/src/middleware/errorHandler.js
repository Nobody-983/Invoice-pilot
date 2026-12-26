import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(statusCode, message, details = null, code = null, retryAfterSeconds = null) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function validateBody(schema) {
  return (req, _res, next) => {
    try {
      req.validatedBody = schema.parse(req.body);
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        return next(
          new AppError(400, 'Validation failed', {
            issues: err.errors.map((e) => ({
              path: e.path.join('.'),
              message: e.message,
            })),
          })
        );
      }
      next(err);
    }
  };
}

export function notFoundHandler(_req, res) {
  res.status(404).json({ error: 'Endpoint not found' });
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    if (Number.isInteger(err.retryAfterSeconds) && err.retryAfterSeconds >= 0) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
    }
    return res.status(err.statusCode).json({
      error: err.message,
      ...(err.code ? { code: err.code } : {}),
      ...(err.details ? { details: err.details } : {}),
    });
  }

  // PostgreSQL unique violation
  if (err?.code === '23505') {
    return res.status(409).json({
      error: 'Duplicate resource or transaction already recorded',
    });
  }

  if (err?.name === 'AiError') {
    const diag = {
      event: 'ai_error',
      code: err.code,
      statusCode: err.statusCode,
      message: err.message,
    };
    if (err.details && Array.isArray(err.details.issues)) {
      diag.details = {
        issueCount: err.details.issues.length,
        samplePaths: err.details.issues.slice(0, 3).map((i) => i.path),
      };
    }
    console.error(JSON.stringify(diag));
  } else {
    console.error('[API Error]', err);
  }
  res.status(500).json({ error: 'Internal server error' });
}

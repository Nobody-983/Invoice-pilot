import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(statusCode, message, details = null) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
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
    return res.status(err.statusCode).json({
      error: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
  }

  // PostgreSQL unique violation
  if (err?.code === '23505') {
    return res.status(409).json({
      error: 'Duplicate resource or transaction already recorded',
    });
  }

  console.error('[API Error]', err);
  res.status(500).json({ error: 'Internal server error' });
}

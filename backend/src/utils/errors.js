import mongoose from 'mongoose';

export class AppError extends Error {
  constructor(statusCode, message, code = 'ERROR', details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function asyncHandler(fn) {
  return function wrappedHandler(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function parseSchema(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new AppError(400, 'Validation failed', 'VALIDATION_ERROR', result.error.flatten());
  }
  return result.data;
}

export function assertValidObjectId(id, label = 'Resource ID') {
  if (!id || !mongoose.Types.ObjectId.isValid(String(id))) {
    throw new AppError(400, `Invalid ${label}`, 'INVALID_ID');
  }
  return String(id);
}

export type ErrorCode =
  | 'VALIDATION'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'LOCKED'
  | 'BUSINESS_RULE'
  | 'UNEXPECTED';

export const GENERIC_ERROR_MESSAGE = 'حدث خطأ غير متوقع. يرجى المحاولة مرة أخرى.';

/** Errors whose Arabic message is safe to show to the user. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    messageAr: string,
    public readonly details?: Record<string, string>,
  ) {
    super(messageAr);
    this.name = 'AppError';
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: Record<string, string>) {
    super('VALIDATION', message, details);
  }
}
export class UnauthenticatedError extends AppError {
  constructor(message = 'يجب تسجيل الدخول أولاً.') {
    super('UNAUTHENTICATED', message);
  }
}
export class ForbiddenError extends AppError {
  constructor(message = 'ليست لديك صلاحية لتنفيذ هذه العملية.') {
    super('FORBIDDEN', message);
  }
}
export class NotFoundError extends AppError {
  constructor(message = 'العنصر المطلوب غير موجود.') {
    super('NOT_FOUND', message);
  }
}
export class ConflictError extends AppError {
  constructor(message: string) {
    super('CONFLICT', message);
  }
}
export class LockedError extends AppError {
  constructor(message: string) {
    super('LOCKED', message);
  }
}
export class BusinessRuleError extends AppError {
  constructor(message: string) {
    super('BUSINESS_RULE', message);
  }
}

export interface IpcErrorPayload {
  code: ErrorCode;
  message: string;
  details?: Record<string, string>;
}

/** Converts any thrown value into a payload that never leaks stack traces. */
export function toErrorPayload(error: unknown): IpcErrorPayload {
  if (error instanceof AppError) {
    return { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
  }
  return { code: 'UNEXPECTED', message: GENERIC_ERROR_MESSAGE };
}

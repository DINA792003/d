import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import { ZodError } from 'zod';

type ErrorFormat = 'success' | 'ok';

interface ApiError {
  status: number;
  code: string;
  message: string;
  details?: unknown[];
}

interface ErrorResponseOptions extends ApiError {
  format?: ErrorFormat;
}

const STATUS_ERRORS: Record<number, Pick<ApiError, 'code' | 'message'>> = {
  400: { code: 'INVALID_REQUEST', message: 'Request is invalid' },
  401: { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication is required' },
  403: { code: 'FORBIDDEN', message: 'You do not have permission to perform this action' },
  404: { code: 'NOT_FOUND', message: 'Resource not found' },
  409: { code: 'CONFLICT', message: 'Request conflicts with existing data' },
  410: { code: 'RESOURCE_GONE', message: 'Resource is no longer available' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported request content type' },
  422: { code: 'VALIDATION_ERROR', message: 'Request validation failed' },
  429: { code: 'RATE_LIMITED', message: 'Too many requests' },
  502: { code: 'UPSTREAM_FAILURE', message: 'Upstream service failed' },
  503: { code: 'SERVICE_UNAVAILABLE', message: 'Service temporarily unavailable' },
  504: { code: 'UPSTREAM_TIMEOUT', message: 'Upstream service timed out' },
};

const INTERNAL_ERROR: ApiError = {
  status: 500,
  code: 'INTERNAL_SERVER_ERROR',
  message: 'Internal server error',
};

export const requestIdMiddleware: RequestHandler = (_req, res, next) => {
  const requestId = randomUUID();
  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
};

export function sendApiError(req: Request, res: Response, options: ErrorResponseOptions) {
  const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : randomUUID();
  res.setHeader('X-Request-Id', requestId);

  const body = {
    ...(options.format === 'ok' ? { ok: false } : { success: false, error: options.message }),
    statusCode: options.status,
    code: options.code,
    message: options.message,
    details: options.details || [],
    timestamp: new Date().toISOString(),
    path: (req.originalUrl || req.path).split('?', 1)[0],
    requestId,
  };
  return res.status(options.status).json(body);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function mapError(error: unknown): ApiError {
  if (error instanceof ZodError) {
    return {
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        code: issue.code,
      })),
    };
  }

  if (isRecord(error)) {
    const type = error.type;
    if (type === 'entity.parse.failed') {
      return { status: 400, code: 'MALFORMED_JSON', message: 'Malformed JSON request body' };
    }
    if (type === 'entity.too.large') {
      return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' };
    }
    if (type === 'encoding.unsupported' || type === 'charset.unsupported') {
      return { status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported request content type' };
    }

    const prismaCode = typeof error.code === 'string' ? error.code : '';
    if (prismaCode === 'P2002') {
      return { status: 409, code: 'DUPLICATE_RESOURCE', message: 'A resource with these values already exists' };
    }
    if (prismaCode === 'P2003' || prismaCode === 'P2014' || prismaCode === 'P2034') {
      return { status: 409, code: 'RESOURCE_CONFLICT', message: 'Request conflicts with existing data' };
    }
    if (prismaCode === 'P2025') {
      return { status: 404, code: 'NOT_FOUND', message: 'Resource not found' };
    }
    if (prismaCode === 'P2000' || prismaCode === 'P2011' || prismaCode === 'P2012') {
      return { status: 400, code: 'INVALID_REQUEST', message: 'Request contains invalid data' };
    }
    if (['P1001', 'P1002', 'P1008', 'P1017'].includes(prismaCode)) {
      return { status: 503, code: 'DATABASE_UNAVAILABLE', message: 'Service temporarily unavailable' };
    }

    const status = error.status ?? error.statusCode;
    if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599) {
      return {
        status,
        ...(STATUS_ERRORS[status] || { code: 'HTTP_ERROR', message: 'Request could not be completed' }),
      };
    }
  }

  return INTERNAL_ERROR;
}

export const apiErrorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);

  const mapped = mapError(error);
  const errorName = error instanceof Error ? error.name : 'UnknownError';
  console.error('API request failed', {
    requestId: res.locals.requestId,
    statusCode: mapped.status,
    errorName,
  });
  return sendApiError(req, res, mapped);
};

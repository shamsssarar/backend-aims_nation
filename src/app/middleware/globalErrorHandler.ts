import { ErrorRequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import multer from 'multer';
import { ZodError } from 'zod';
import { TErrorSources } from '../interfaces/error.interface.js';
import { handleZodError } from '../errorHelpers/handleZodError.js';
import { handlePrismaError } from '../errorHelpers/handlePrismaError.js';
import AppError from '../errorHelpers/AppError.js';
import { envVars } from '../config/env.js';

const globalErrorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  const isDev = envVars.NODE_ENV === 'development';

  // Default values
  let statusCode = 500;
  let message = 'Something went wrong!';
  let errorSources: TErrorSources[] = [
    {
      path: '',
      message: 'Something went wrong',
    },
  ];

  if (err instanceof ZodError) {
    const simplifiedError = handleZodError(err);
    statusCode = simplifiedError?.statusCode as number;
    message = simplifiedError?.message;
    errorSources = simplifiedError?.errorSources;
  } else if (
    err instanceof Prisma.PrismaClientKnownRequestError ||
    err instanceof Prisma.PrismaClientValidationError
  ) {
    const simplifiedError = handlePrismaError(err);
    statusCode = simplifiedError.statusCode as number;
    message = simplifiedError.message;
    errorSources = simplifiedError.errorSources;
  } else if (err instanceof multer.MulterError) {
    statusCode = 400;
    message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'Uploaded file exceeds the maximum allowed size.'
        : err.code === 'LIMIT_FILE_COUNT'
          ? 'Too many files uploaded.'
          : 'File upload error.';
    errorSources = [{ path: err.field || '', message }];
  } else if (err instanceof AppError) {
    statusCode = err?.statusCode;
    message = err.message;
    errorSources = [
      {
        path: '',
        message: err?.message,
      },
    ];
  } else if (err instanceof Error && isDev) {
    // In production, never leak raw Error messages for unexpected 500s
    message = err.message;
    errorSources = [
      {
        path: '',
        message: err?.message,
      },
    ];
  }

  // Server-side structured logging (always log 5xx; warn on 4xx)
  const logPayload = {
    method: req.method,
    path: req.originalUrl,
    statusCode,
    message: err?.message || message,
    code: (err as any)?.code,
    stack: err?.stack,
  };
  if (statusCode >= 500) {
    console.error('[GlobalErrorHandler]', logPayload);
  } else {
    console.warn('[GlobalErrorHandler]', {
      method: logPayload.method,
      path: logPayload.path,
      statusCode: logPayload.statusCode,
      message: logPayload.message,
      code: logPayload.code,
    });
  }

  // Send the final response (never expose raw `err` object)
  res.status(statusCode).json({
    success: false,
    message,
    errorSources,
    ...(isDev ? { stack: err?.stack } : {}),
  });
};

export default globalErrorHandler;

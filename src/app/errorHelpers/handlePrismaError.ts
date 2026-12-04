import { Prisma } from '@prisma/client';
import { TErrorResponse } from '../interfaces/error.interface.js';

export const handlePrismaError = (
  err: Prisma.PrismaClientKnownRequestError | Prisma.PrismaClientValidationError
): TErrorResponse => {
  if (err instanceof Prisma.PrismaClientValidationError) {
    return {
      success: false,
      statusCode: 400,
      message: 'Invalid request data.',
      errorSources: [{ path: '', message: 'Invalid query or input data.' }],
    };
  }

  switch (err.code) {
    case 'P2002':
      return {
        success: false,
        statusCode: 409,
        message: 'A record with this value already exists.',
        errorSources: [{ path: '', message: 'Duplicate entry.' }],
      };
    case 'P2025':
      return {
        success: false,
        statusCode: 404,
        message: 'Requested record not found.',
        errorSources: [{ path: '', message: 'Record not found.' }],
      };
    case 'P2003':
    case 'P2014':
      return {
        success: false,
        statusCode: 400,
        message: 'Invalid reference to a related resource.',
        errorSources: [{ path: '', message: 'Related resource constraint failed.' }],
      };
    default:
      return {
        success: false,
        statusCode: 400,
        message: 'Database request failed.',
        errorSources: [{ path: '', message: 'Database request failed.' }],
      };
  }
};

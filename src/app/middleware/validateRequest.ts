import { NextFunction, Request, Response } from 'express';
import z from 'zod';
import AppError from '../errorHelpers/AppError.js';

export const validateRequest = (zodSchema: z.ZodType) => {
  return (req: Request, res: Response, next: NextFunction) => {
    let payload = req.body ?? {};

    if (typeof payload === 'object' && payload !== null && typeof payload.data === 'string') {
      try {
        payload = JSON.parse(payload.data);
      } catch {
        return next(new AppError(400, 'Invalid JSON in request data field.'));
      }
    }

    const parsedResult = zodSchema.safeParse(payload);

    if (!parsedResult.success) {
      return next(parsedResult.error);
    }

    // Replace req.body with the validated & sanitized payload
    req.body = parsedResult.data;

    return next();
  };
};

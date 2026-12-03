import { Request, Response } from 'express';
import { catchAsync } from '../../shared/catchAsync.js';
import { StudentServices } from './student.service.js';
import { IQueryParams } from '../../interfaces/query.interface.js';

const getAllStudents = catchAsync(async (req: Request, res: Response) => {
  const result = await StudentServices.getAllStudents(req.query as IQueryParams);

  res.status(200).json({
    success: true,
    message: 'Students retrieved successfully',
    data: result,
  });
});

//update student
const updateStudent = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const authUser = {
    id: req.user?.id as string,
    role: (req.user as any)?.role as string | undefined,
  };
  const result = await StudentServices.updateStudent(id as string, req.body, authUser);

  res.status(200).json({
    success: true,
    message: 'Student updated successfully',
    data: result,
  });
});

export const StudentControllers = { getAllStudents, updateStudent };

import express from 'express';
import { userControllers } from './user.controller.js';
import { validateRequest } from '../../middleware/validateRequest.js';
import { userValidations } from './user.validation.js';
import checkAuth from '../../middleware/checkAuth.js';

const router = express.Router();

router.post(
  '/',
  checkAuth(['ADMIN']),
  validateRequest(userValidations.createUserValidationSchema),
  userControllers.createUser
);

router.get('/', checkAuth(['ADMIN']), userControllers.getAllUsers);

router.get('/:id', checkAuth(['ADMIN']), userControllers.getUserById);

router.patch(
  '/:id',
  checkAuth(['ADMIN']),
  validateRequest(userValidations.updateUserValidationSchema),
  userControllers.updateUser
);

router.patch(
  '/:id/role',
  checkAuth(['ADMIN']),
  validateRequest(userValidations.updateUserRoleValidationSchema),
  userControllers.updateUserRole
);

router.delete('/:id', checkAuth(['ADMIN']), userControllers.deleteUser);

export const UserRoutes = router;

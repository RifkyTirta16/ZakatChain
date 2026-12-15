import express from 'express';
import { register, login, logout, getCurrentUser, changePassword } from '../controllers/authController.js';
import { getCurrentProfile, updateCurrentProfile } from '../controllers/profileController.js';
import { ALLOWED_ROLES, authenticate, authorize, optionalAuthenticate } from '../middleware/auth.js';

import { verifyMfa } from '../controllers/mfaController.js';
import { forgotPassword, resetPassword } from '../controllers/recoveryController.js';

const router = express.Router();
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// No app session exists yet. These endpoints require a pending login ticket
// or a provider recovery code with a browser-bound verifier.
router.post('/mfa/verify', verifyMfa);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);

router.post('/register', register);
router.post('/login', login);
router.post('/logout', optionalAuthenticate, logout);
router.get('/me', authenticate, getCurrentUser);
router.route('/profile')
  .all(authenticate, authorize([...ALLOWED_ROLES]))
  .get(getCurrentProfile)
  .patch(updateCurrentProfile);
router.patch('/password', authenticate, changePassword);

export default router;

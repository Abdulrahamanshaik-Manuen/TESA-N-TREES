import express from 'express';
import { sendOTP, verifyOTP, completeProfile, logout } from '../Controllers/authControllers.js';
import { loginRider } from '../Controllers/riderControllers.js';

const router = express.Router();

router.post('/send-otp', sendOTP);
router.post('/verify-otp', verifyOTP);
router.post('/complete-profile', completeProfile);
router.post('/rider/login', loginRider);
router.post('/logout', logout);

export default router; 

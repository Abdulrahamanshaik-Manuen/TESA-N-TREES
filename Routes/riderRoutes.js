import express from 'express';
import multer from 'multer';
import {
    registerRider,
    loginRider,
    updateRiderProfile,
    toggleOnlineStatus,
    updateLocation,
    deleteRiderAccount,
    getMyOrders,
    getCurrentOrder,
    getAvailableOrders,
    isOrderClaimable,
    acceptOrder,
    rejectOrder,
    pickUpOrder,
    startDelivery,
    verifyOTPAndDeliver,
    getRiderProfile,
    uploadProfilePhoto,
    getProfilePhoto,
    uploadRiderDocuments,
    getDashboardStats,
    getRiderEarnings,
    getRiderDocuments,
    reverseGeocode,
    geocodeAddress,
    getRoute
} from '../Controllers/riderControllers.js';
import { logout } from '../Controllers/authControllers.js';
import { authenticateToken, authenticateRider } from '../Middlewares/authMiddleware.js';

const router = express.Router();

// Multer setup for file uploads (Memory Storage)
const storage = multer.memoryStorage();
const upload = multer({
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 } // 10MB limit
});

// =========================
// PUBLIC ROUTES
// =========================

// Register a new rider (with file uploads)
router.post('/register', upload.fields([
    { name: 'profilePhoto', maxCount: 1 },
    { name: 'selfiePhoto', maxCount: 1 },
    { name: 'Aadhar', maxCount: 1 },
    { name: 'PanCardDetails', maxCount: 1 },
    { name: 'licenseNumber', maxCount: 1 },
    { name: 'Rcnumber', maxCount: 1 }
]), registerRider);

// Login
router.post('/login', loginRider);

// Serve Profile Photo
router.get('/profile/photo/:id', getProfilePhoto);

// =========================
// PROTECTED ROUTES (Require Token)
// =========================
// Apply authentication middleware to all routes below
router.use(authenticateToken);

// Profile Management
router.get('/profile', getRiderProfile);
router.put('/profile', updateRiderProfile);
router.post('/profile/photo', upload.single('profilePhoto'), uploadProfilePhoto);
router.delete('/delete', deleteRiderAccount);

// Document Management
router.get('/documents', getRiderDocuments); // Returns status/details
router.post('/documents', upload.any(), uploadRiderDocuments); // Upload multiple docs

// Status & Availability
router.post('/toggle-online', authenticateRider, toggleOnlineStatus);
router.put('/location', authenticateRider, updateLocation);
router.get('/map/reverse-geocode', authenticateRider, reverseGeocode);
router.get('/map/geocode', authenticateRider, geocodeAddress);
router.get('/map/route', authenticateRider, getRoute);

// Order Management
router.get('/orders', authenticateRider, getMyOrders);
router.get('/current-order', authenticateRider, getCurrentOrder);
router.get('/orders/available', authenticateRider, getAvailableOrders);
router.get('/orders/:orderId/claimable', authenticateRider, isOrderClaimable);
router.post('/orders/:orderId/accept', authenticateRider, acceptOrder);
router.put('/reject/:orderId', authenticateRider, rejectOrder);
router.put('/pickup/:orderId', authenticateRider, pickUpOrder);
router.put('/start-delivery/:orderId', authenticateRider, startDelivery);
router.post('/complete/:orderId', authenticateRider, verifyOTPAndDeliver);

// Dashboard & Stats
router.get('/dashboard-stats', authenticateRider, getDashboardStats);
router.get('/earnings', authenticateRider, getRiderEarnings);

// Logout should work for any authenticated rider session.
router.post('/logout', logout);

export default router;

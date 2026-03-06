import express from 'express';
import multer from 'multer';
import {
    registerRider,
    loginRider,
    updateRiderProfile,
    updateAvailability,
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
    getRiderDocumentImages,
    uploadRiderDocuments,
    getDocumentImage,
    getDashboardStats,
    getRiderEarnings,
    getRiderDocuments,
    riderOnline,
    riderOffline,
    reverseGeocode,
    geocodeAddress,
    getRoute,
    simCreateOrder,
    simGetAvailableOrders,
    simAcceptOrder,
    simPickupOrder,
    simStartDelivery,
    simDeliverOrder,
    simUpdateRiderLocation,
    simGetPhase1Route,
    simGetPhase2Route,
    simGetOrder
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

// Serve Document Image
router.get('/documents/:docType/:id', getDocumentImage);

// In-memory simulation routes (backend testing only)
router.post('/sim/orders', simCreateOrder);
router.get('/sim/orders/available', simGetAvailableOrders);
router.put('/sim/orders/:orderId/accept', simAcceptOrder);
router.put('/sim/orders/:orderId/pickup', simPickupOrder);
router.put('/sim/orders/:orderId/start-delivery', simStartDelivery);
router.put('/sim/orders/:orderId/deliver', simDeliverOrder);
router.put('/sim/riders/:riderId/location', simUpdateRiderLocation);
router.get('/sim/orders/:orderId/route/phase1', simGetPhase1Route);
router.get('/sim/orders/:orderId/route/phase2', simGetPhase2Route);
router.get('/sim/orders/:orderId', simGetOrder);


// =========================
// PROTECTED ROUTES (Require Token)
// =========================
// Apply authentication middleware to all routes below
router.use(authenticateToken);

// Profile Management
router.get('/profile', getRiderProfile);
router.put('/profile', updateRiderProfile);
router.post('/profile/photo', upload.single('profilePhoto'), uploadProfilePhoto);
router.delete('/delete', authenticateRider, deleteRiderAccount);

// Document Management
router.get('/documents', getRiderDocuments); // Returns status/details
router.get('/document-images', getRiderDocumentImages); // Returns URLs
router.post('/documents', upload.any(), uploadRiderDocuments); // Upload multiple docs

// Status & Availability
router.put('/availability', authenticateRider, updateAvailability);
router.post('/toggle-online', authenticateRider, toggleOnlineStatus);
router.post('/online', authenticateRider, riderOnline);
router.post('/offline', authenticateRider, riderOffline);
router.put('/location', authenticateRider, updateLocation);
router.get('/map/reverse-geocode', authenticateRider, reverseGeocode);
router.get('/map/geocode', authenticateRider, geocodeAddress);
router.get('/map/route', authenticateRider, getRoute);

// Order Management
router.get('/orders', authenticateRider, getMyOrders);
router.get('/my-orders', authenticateRider, getMyOrders);
router.get('/current-order', authenticateRider, getCurrentOrder);
router.get('/orders/available', authenticateRider, getAvailableOrders);
router.get('/orders/:orderId/claimable', authenticateRider, isOrderClaimable);
router.get('/available-orders', authenticateRider, getAvailableOrders);
// newly added endpoint for compatibility
router.post('/orders/:orderId/accept', authenticateRider, acceptOrder);
router.put('/accept/:orderId', authenticateRider, acceptOrder);
router.put('/reject/:orderId', authenticateRider, rejectOrder);
router.put('/pickup/:orderId', authenticateRider, pickUpOrder);
router.post('/pickup/:orderId', authenticateRider, pickUpOrder);
router.put('/start-delivery/:orderId', authenticateRider, startDelivery);
router.post('/complete/:orderId', authenticateRider, verifyOTPAndDeliver);
router.post('/verify-otp/:orderId', authenticateRider, verifyOTPAndDeliver);

// Dashboard & Stats
router.get('/dashboard-stats', authenticateRider, getDashboardStats);
router.get('/earnings', authenticateRider, getRiderEarnings);
router.get('/orders/earnings', authenticateRider, getRiderEarnings);

// Logout (uses shared controller)
router.post('/logout', authenticateRider, logout);

export default router;

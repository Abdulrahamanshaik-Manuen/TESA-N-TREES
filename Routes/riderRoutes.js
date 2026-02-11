import express from 'express';
import multer from 'multer';
import Rider from '../models/rider.js';
import {
    registerRider,
    loginRider,
    getMyOrders,
    getAvailableOrders,
    acceptOrder,
    pickUpOrder,
    startDelivery,
    verifyOTPAndDeliver,
    getRiderProfile,
    updateRiderProfile,
    uploadProfilePhoto,
    getProfilePhoto,
    getDashboardStats,
    updateAvailability,
    getRiderEarnings,
    getRiderDocuments,
    getRiderDocumentImages,
    getDocumentImage,
    uploadRiderDocuments,
    seedRiderHistory,
    toggleOnlineStatus
} from '../Controllers/riderControllers.js';
import { authenticateToken, authenticateRider } from '../Middlewares/authMiddleware.js';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

router.post('/register', upload.fields([
    { name: 'profilePhoto', maxCount: 1 },
    { name: 'selfiePhoto', maxCount: 1 },
    { name: 'Aadhar', maxCount: 1 },
    { name: 'PanCardDetails', maxCount: 1 },
    { name: 'licenseNumber', maxCount: 1 },
    { name: 'Rcnumber', maxCount: 1 }
]), registerRider);

router.post('/login', loginRider);

// Protected routes (token required)
router.use(authenticateToken);

router.get('/profile', getRiderProfile);
router.put('/profile', updateRiderProfile);
router.post('/profile/photo', upload.single('profilePhoto'), uploadProfilePhoto);
router.get('/profile/photo/:id', getProfilePhoto);
router.get('/documents', getRiderDocuments);
router.get('/documents/images', getRiderDocumentImages);
router.post('/documents/upload', upload.any(), uploadRiderDocuments);
router.get('/documents/:docType/:id', getDocumentImage);

// Approved rider routes only
router.use(authenticateRider);

router.get('/dashboard-stats', getDashboardStats);
router.put('/availability', updateAvailability);
router.post('/toggle-online', toggleOnlineStatus);
router.get('/orders', getMyOrders);
router.get('/available-orders', getAvailableOrders);
router.put('/accept/:orderId', acceptOrder);
router.get('/earnings', getRiderEarnings);
router.put('/pickup/:orderId', pickUpOrder);
router.put('/start-delivery/:orderId', startDelivery);
router.put('/deliver/:orderId', verifyOTPAndDeliver);
router.post('/seed-history', seedRiderHistory);

export default router;

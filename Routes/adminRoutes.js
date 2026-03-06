import express from 'express';
import {
    loginAdmin,
    getPendingRiders,
    verifyRider,
    getAllRiders,
    getRiderDetails,
    getAdminDashboardStats
} from '../Controllers/adminControllers.js';
import {
    authenticateToken,
    authenticateAdmin,
    requireAdmin
} from '../Middlewares/authMiddleware.js';

const router = express.Router();

router.post('/login', loginAdmin);

// Temporary bypass for development as requested
// router.use(authenticateToken);
// router.use(authenticateAdmin);
// router.use(requireAdmin);

router.get('/stats', getAdminDashboardStats);
router.get('/riders/pending', getPendingRiders);
router.get('/riders', getAllRiders);
router.get('/riders/:riderId/details', getRiderDetails);
router.put('/riders/:riderId/verify', verifyRider);

export default router;

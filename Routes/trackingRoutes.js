import express from 'express';
import {
    createTrackingOrder,
    acceptOrder,
    updateRiderLocation,
    pickupOrder,
    trackOrder,
    listTrackingOrders
} from '../Controllers/trackingControllers.js';

const router = express.Router();

router.post('/create-order', createTrackingOrder);
router.post('/accept-order', acceptOrder);
router.post('/update-rider-location', updateRiderLocation);
router.post('/pickup-order', pickupOrder);
router.get('/track-order/:orderId', trackOrder);
router.get('/orders', listTrackingOrders);

export default router;

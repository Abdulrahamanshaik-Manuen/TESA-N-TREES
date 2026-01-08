const express = require('express');
const router = express.Router();
const riderCtrl = require('../Controllers/riderControllers');

// Rider dashboard
router.get('/orders/:riderId', riderCtrl.getMyOrders);

// Pickup food
router.put('/pickup/:orderId', riderCtrl.pickUpOrder);

// Start delivery (generate OTP)
router.put('/start-delivery/:orderId', riderCtrl.startDelivery);

// Verify OTP & mark delivered
router.put('/deliver/:orderId', riderCtrl.verifyOTPAndDeliver);

module.exports = router;

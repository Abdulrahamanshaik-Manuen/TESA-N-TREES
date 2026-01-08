const Rider = require('../models/rider');
const Order = require('../models/Order');
const generateOTP = require('../utils/otpGenerator');

/**
 * =========================
 * RIDER PROFILE
 * =========================
 */

//  Get Rider Profile
exports.getRiderProfile = async (req, res) => {
    try {
        const rider = await Rider.findById(req.params.riderId).select('-password');
        if (!rider) return res.status(404).json({ message: 'Rider not found' });

        res.json(rider);
    } catch (err) {
        res.status(500).json({ message: 'Server error' });
    }
};

//  Update Rider Availability (Online / Offline)
exports.updateAvailability = async (req, res) => {
    try {
        const { isAvailable } = req.body;

        const rider = await Rider.findByIdAndUpdate(
            req.params.riderId,
            { isAvailable },
            { new: true }
        );

        res.json({ message: 'Availability updated', rider });
    } catch {
        res.status(500).json({ message: 'Error updating availability' });
    }
};

/**
 * =========================
 * RIDER ORDERS
 * =========================
 */

//  Get all orders assigned to rider
exports.getAssignedOrders = async (req, res) => {
    try {
        const orders = await Order.find({ rider: req.params.riderId })
            .populate('customer', 'name phone')
            .sort({ createdAt: -1 });

        res.json(orders);
    } catch {
        res.status(500).json({ message: 'Error fetching orders' });
    }
};

//  Rider picks up order from outlet
exports.pickupOrder = async (req, res) => {
    try {
        const order = await Order.findById(req.params.orderId);

        if (!order) return res.status(404).json({ message: 'Order not found' });

        order.status = 'picked_up';
        await order.save();

        res.json({ message: 'Order picked up successfully' });
    } catch {
        res.status(500).json({ message: 'Pickup failed' });
    }
};

//  Start delivery → generate OTP
exports.startDelivery = async (req, res) => {
    try {
        const order = await Order.findById(req.params.orderId);

        if (!order) return res.status(404).json({ message: 'Order not found' });

        const otp = generateOTP();

        order.deliveryOTP = otp;
        order.status = 'out_for_delivery';

        await order.save();

        //  In real app → send OTP via SMS
        res.json({
            message: 'Delivery started, OTP sent to customer',
            otp // remove in production
        });
    } catch {
        res.status(500).json({ message: 'Failed to start delivery' });
    }
};

//  Verify OTP and mark delivered
exports.verifyDeliveryOTP = async (req, res) => {
    try {
        const { otp } = req.body;
        const order = await Order.findById(req.params.orderId);

        if (!order) return res.status(404).json({ message: 'Order not found' });

        if (order.deliveryOTP !== otp) {
            return res.status(400).json({ message: 'Invalid OTP' });
        }

        order.status = 'delivered';
        order.otpVerified = true;
        order.deliveryOTP = null;

        await order.save();

        // increase rider delivery count
        await Rider.findByIdAndUpdate(order.rider, {
            $inc: { totalDeliveries: 1 }
        });

        res.json({ message: 'Order delivered successfully' });
    } catch {
        res.status(500).json({ message: 'Delivery verification failed' });
    }
};

/**
 * =========================
 * RIDER LOCATION
 * =========================
 */

//  Update rider live location
exports.updateLocation = async (req, res) => {
    try {
        const { lat, lng } = req.body;

        await Rider.findByIdAndUpdate(req.params.riderId, {
            currentLocation: { lat, lng }
        });

        res.json({ message: 'Location updated' });
    } catch {
        res.status(500).json({ message: 'Location update failed' });
    }
};

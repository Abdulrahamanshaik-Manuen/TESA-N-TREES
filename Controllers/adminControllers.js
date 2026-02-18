import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Order from '../models/order.js';
import '../models/customer.js';
import Admin from '../models/admin.js';
import Rider from '../models/rider.js';
import jwtConfig from '../config/jwt.js';
import { addTokenSession } from '../utils/tokenSession.js';
import { getCoordinates, getAddress } from '../services/geoLocation.js';

const setAuthCookie = (res, token) => {
    res.cookie('token', token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 30 * 24 * 60 * 60 * 1000
    });
};

/**
 * Authenticates an admin user and issues a JWT token.
 */
export const loginAdmin = async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) return res.status(400).json({ message: "Email and password required" });

        const admin = await Admin.findOne({ email });
        if (!admin) return res.status(404).json({ message: "Admin not found" });

        const isMatch = await bcrypt.compare(password, admin.password);
        if (!isMatch) return res.status(401).json({ message: "Invalid credentials" });

        admin.lastLogin = new Date();
        await admin.save();

        const token = jwt.sign({ id: String(admin._id), role: 'admin' }, jwtConfig.secret, {
            expiresIn: jwtConfig.expiresIn,
            algorithm: jwtConfig.algorithm
        });
        addTokenSession(admin, token);
        await admin.save();

        setAuthCookie(res, token);

        res.json({
            success: true,
            message: "Login successful",
            token,
            admin: { id: admin._id, name: admin.name, email: admin.email, role: admin.role }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Creates a new order in the system.
 * Emits a 'new_order' socket event to notify connected riders in real-time.
 */
export const createOrder = async (req, res) => {
    try {
        const { pickup, drop, items, amount, pickupCoordinates, dropCoordinates, riderId } = req.body;

        let pCoords = pickupCoordinates;
        let dCoords = dropCoordinates;
        let pAddress = pickup;
        let dAddress = drop;

        // 1. Forward Geocoding: Address -> Coordinates
        if (!pCoords && pAddress) {
            pCoords = await getCoordinates(pAddress);
            console.log(`📍 Generated Pickup Coords:`, pCoords);
        }
        if (!dCoords && dAddress) {
            dCoords = await getCoordinates(dAddress);
            console.log(`📍 Generated Drop Coords:`, dCoords);
        }

        // 2. Reverse Geocoding: Coordinates -> Address
        if (!pAddress && pCoords && pCoords.latitude && pCoords.longitude) {
            pAddress = await getAddress(pCoords.latitude, pCoords.longitude);
            console.log(`📍 Generated Pickup Address:`, pAddress);
        }
        if (!dAddress && dCoords && dCoords.latitude && dCoords.longitude) {
            dAddress = await getAddress(dCoords.latitude, dCoords.longitude);
            console.log(`📍 Generated Drop Address:`, dAddress);
        }

        // Check if a specific rider is being assigned
        let assignedRider = null;
        if (riderId) {
            assignedRider = await Rider.findById(riderId);
            if (!assignedRider) {
                return res.status(404).json({ message: "Assigned rider not found" });
            }
        }

        // Try to find a customer to link, or create a dummy ID
        let customer = null;
        if (mongoose.models.Customer) {
            customer = await mongoose.model('Customer').findOne();
        } else if (mongoose.models.User) {
            customer = await mongoose.model('User').findOne();
        }

        const order = await Order.create({
            orderId: `TNT-${Date.now().toString().slice(-6)}`,
            customer: customer ? customer._id : new mongoose.Types.ObjectId(),
            pickupLocation: pAddress || "Unknown Location",
            dropLocation: dAddress || "Unknown Location",
            pickupCoordinates: pCoords,
            dropCoordinates: dCoords,
            totalAmount: amount || 100,
            items: [{ name: items || 'Package', price: amount || 100, quantity: 1 }],
            status: 'pending',
            rider: assignedRider ? assignedRider._id : null,
            history: [{ status: 'pending', timestamp: new Date(), updatedByModel: 'Admin' }]
        });

        // Populate customer details so the rider frontend receives full info (e.g. for notification display)
        const populatedOrder = await Order.findById(order._id)
            .populate('customer', 'name mobile')
            .populate('rider', 'name mobile');

        const orderPayload = populatedOrder ? populatedOrder.toObject() : order.toObject();

        if (req.io) {
            console.log(`📡 Emitting new_order event for Order #${order.orderId}`);

            // Emit with explicit notification details to ensure rider receives critical info
            req.io.emit('new_order', {
                ...orderPayload,
                type: 'POPUP_NOTIFICATION',
                notificationTitle: "📦 New Order Request!",
                notificationBody: `Pickup: ${order.pickupLocation}\nDrop: ${order.dropLocation}\nAmount: ₹${order.totalAmount}`,
                orderId: order.orderId,
                amount: order.totalAmount,
                items: order.items,
                assignedTo: assignedRider ? assignedRider._id : null,
                pickupCoordinates: order.pickupCoordinates,
                dropCoordinates: order.dropCoordinates
            });
        } else {
            console.error('❌ req.io is not defined in createOrder controller');
        }

        res.json({ success: true, message: 'Order created', order });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Fetches a list of riders who are waiting for verification.
 */
export const getPendingRiders = async (req, res) => {
    try {
        const riders = await Rider.find({ verificationStatus: "pending" })
            .select('-password -documents')
            .sort({ createdAt: -1 });
        res.json({ success: true, count: riders.length, riders });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Verifies (approves or rejects) a rider's application.
 * Emits real-time updates to refresh the admin list and notify the rider.
 */
export const verifyRider = async (req, res) => {
    try {
        const { riderId } = req.params;
        const { status, comments } = req.body;

        if (!["approved", "rejected"].includes(status)) {
            return res.status(400).json({ message: "Invalid status" });
        }

        const rider = await Rider.findById(riderId);
        if (!rider) return res.status(404).json({ message: "Rider not found" });

        rider.verificationStatus = status;
        // Handle case where auth is bypassed
        rider.verifiedBy = req.admin ? req.admin._id : "admin_bypass";
        rider.verifiedAt = new Date();
        rider.adminComments = comments || "";
        rider.isActive = status === "approved";
        await rider.save();

        // Emit real-time update
        if (req.io) {
            req.io.emit('rider_verification_update', { riderId: rider._id, status: rider.verificationStatus });
            req.io.emit('refresh_riders_list'); // Signal to refresh lists
        }

        res.json({
            success: true,
            message: `Rider ${status} successfully`,
            rider: {
                id: rider._id,
                name: rider.name,
                phone: rider.phone,
                verificationStatus: rider.verificationStatus,
                adminComments: rider.adminComments
            }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Fetches all registered riders regardless of status.
 */
export const getAllRiders = async (req, res) => {
    try {
        const riders = await Rider.find({})
            .select('-password -documents')
            .sort({ createdAt: -1 });

        // Transform to include friendly coordinates for the map tracker
        const ridersWithCoords = riders.map(r => {
            const riderObj = r.toObject();
            if (r.currentLocation?.coordinates) {
                riderObj.coordinates = {
                    longitude: r.currentLocation.coordinates[0],
                    latitude: r.currentLocation.coordinates[1]
                };
            }
            return riderObj;
        });

        res.json({ success: true, count: ridersWithCoords.length, riders: ridersWithCoords });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Fetches detailed information for a specific rider.
 */
export const getRiderDetails = async (req, res) => {
    try {
        const { riderId } = req.params;
        // IMPORTANT: Exclude all large binary fields to prevent fetching huge data.
        // Since images are now URLs (strings), we can include them.
        const rider = await Rider.findById(riderId).select('-password');
        if (!rider) return res.status(404).json({ message: "Rider not found" });

        // Create a plain object to modify before sending
        const riderObject = rider.toObject();

        // Map stored Cloudinary URLs to the expected frontend properties
        riderObject.profilePhotoUrl = rider.profilePhoto;
        if (riderObject.documents) {
            riderObject.documents.selfiePhotoUrl = rider.documents.selfiePhoto;
            riderObject.documents.AadharUrl = rider.documents.Aadhar;
            riderObject.documents.PanCardDetailsUrl = rider.documents.PanCardDetails;
            riderObject.documents.licenseNumberUrl = rider.documents.licenseNumber;
            riderObject.documents.RcnumberUrl = rider.documents.Rcnumber;
        }

        res.json({
            success: true,
            // Send the modified object with URLs, not the original Mongoose doc with binary data
            rider: riderObject
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

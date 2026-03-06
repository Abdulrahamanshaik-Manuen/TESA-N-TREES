import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Order from '../models/order.js';
import '../models/customer.js';
import Admin from '../models/admin.js';
import Rider from '../models/rider.js';
import jwtConfig from '../config/jwt.js';
import { addTokenSession } from '../utils/tokenSession.js';
import { getCoordinates } from '../services/geoLocation.js';

const TEAS_N_TREES_PICKUP = {
    name: "Teas'n'Trees",
    latitude: 16.3090654,
    longitude: 80.4309655
};
const LITTLE_H_PICKUP = {
    name: "Little H",
    latitude: 16.314207,
    longitude: 80.4187407,
    address: "https://maps.app.goo.gl/KHMwhcfUi3HTXYdG6"
};
const PICKUP_LOCATIONS = {
    TEAS_N_TREES: TEAS_N_TREES_PICKUP,
    LITTLE_H: LITTLE_H_PICKUP
};

/**
 * Fetches summary statistics for the admin dashboard.
 */
export const getAdminDashboardStats = async (req, res) => {
    try {
        const totalRiders = await Rider.countDocuments();
        const onlineRiders = await Rider.countDocuments({ isOnline: true });
        const pendingRiders = await Rider.countDocuments({ verificationStatus: 'pending' });
        const totalOrders = await Order.countDocuments();
        const activeOrders = await Order.countDocuments({ status: { $in: ['accepted', 'picked_up', 'on_the_way'] } });

        res.json({
            success: true,
            stats: {
                totalRiders,
                onlineRiders,
                pendingRiders,
                totalOrders,
                activeOrders
            },
            mapConfig: {
                defaultLocation: {
                    latitude: TEAS_N_TREES_PICKUP.latitude,
                    longitude: TEAS_N_TREES_PICKUP.longitude
                },
                defaultZoom: 15,
                defaultPickupKey: 'TEAS_N_TREES',
                pickupOptions: [
                    {
                        key: 'TEAS_N_TREES',
                        name: TEAS_N_TREES_PICKUP.name,
                        latitude: TEAS_N_TREES_PICKUP.latitude,
                        longitude: TEAS_N_TREES_PICKUP.longitude
                    },
                    {
                        key: 'LITTLE_H',
                        name: LITTLE_H_PICKUP.name,
                        latitude: LITTLE_H_PICKUP.latitude,
                        longitude: LITTLE_H_PICKUP.longitude,
                        address: LITTLE_H_PICKUP.address
                    }
                ]
            }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const toFiniteNumber = (value) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
};

const normalizeDropCoordinates = (coords) => {
    if (!coords || typeof coords !== 'object') return null;
    const latitude = toFiniteNumber(coords.latitude ?? coords.lat);
    const longitude = toFiniteNumber(coords.longitude ?? coords.lng);
    if (latitude === null || longitude === null) return null;
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
    return { latitude, longitude };
};

const normalizePickupChoice = (payload = {}) => {
    const requestedKey = String(payload.pickupKey || payload.pickupOption || '').trim().toUpperCase();
    const requestedName = String(payload.pickup || payload.pickupLocation || '').trim().toLowerCase();
    const explicitCoords = normalizeDropCoordinates(payload.pickupCoordinates);

    if (explicitCoords) {
        return {
            key: requestedKey || 'CUSTOM',
            name: String(payload.pickup || payload.pickupLocation || 'Custom Pickup').trim() || 'Custom Pickup',
            latitude: explicitCoords.latitude,
            longitude: explicitCoords.longitude
        };
    }

    if (requestedKey && PICKUP_LOCATIONS[requestedKey]) {
        return { key: requestedKey, ...PICKUP_LOCATIONS[requestedKey] };
    }

    if (requestedName.includes('little h')) {
        return { key: 'LITTLE_H', ...LITTLE_H_PICKUP };
    }

    if (requestedName.includes('teas') || requestedName.includes('trees')) {
        return { key: 'TEAS_N_TREES', ...TEAS_N_TREES_PICKUP };
    }

    return { key: 'TEAS_N_TREES', ...TEAS_N_TREES_PICKUP };
};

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
        const { drop, items, amount, dropCoordinates } = req.body;
        const selectedPickup = normalizePickupChoice(req.body);

        const pCoords = {
            latitude: selectedPickup.latitude,
            longitude: selectedPickup.longitude
        };
        let dCoords = normalizeDropCoordinates(dropCoordinates);
        const pAddress = selectedPickup.name;
        let dAddress = typeof drop === 'string' ? drop.trim() : '';

        if (!dCoords && dAddress) {
            dCoords = await getCoordinates(dAddress);
        }

        if (!dAddress) {
            return res.status(400).json({
                success: false,
                message: 'Drop address is required.'
            });
        }

        // Routing requires valid coordinates; resolve them from address when not provided.
        if (!dCoords?.latitude || !dCoords?.longitude) {
            return res.status(400).json({
                success: false,
                message: 'Address not found on map. Please enter a complete drop address (landmark, area, city).'
            });
        }

        // Keep customer/admin provided drop text; do not overwrite it with reverse-geocoded address.
        const finalDropLocation = dAddress || `${dCoords.latitude}, ${dCoords.longitude}`;

        // Try to find a customer to link, or create a dummy ID
        let customer = null;
        if (mongoose.models.Customer) {
            customer = await mongoose.model('Customer').findOne();
        } else if (mongoose.models.User) {
            customer = await mongoose.model('User').findOne();
        }

        // Notify all eligible riders who are online and currently connected via socket.
        const activeStatuses = ['accepted', 'picked_up', 'on_the_way'];
        const candidateRiders = await Rider.find({
            verificationStatus: 'approved',
            isOnline: true
        }).select('_id name').sort({ updatedAt: -1 });

        const hasLiveSocket = (riderId) => {
            const roomName = `rider:${String(riderId)}`;
            const room = req.io?.sockets?.adapter?.rooms?.get(roomName);
            return Boolean(room && room.size > 0);
        };

        let eligibleRiderIds = [];
        if (candidateRiders.length > 0) {
            const candidateIds = candidateRiders.map((r) => r._id);
            const busyRiderIds = await Order.find({
                rider: { $in: candidateIds },
                status: { $in: activeStatuses }
            }).distinct('rider');

            const busySet = new Set(busyRiderIds.map((id) => String(id)));
            eligibleRiderIds = candidateRiders
                .map((r) => String(r._id))
                .filter((riderId) => !busySet.has(riderId) && hasLiveSocket(riderId));
        }

        const order = await Order.create({
            orderId: `TNT-${Date.now().toString().slice(-6)}`,
            customer: customer ? customer._id : new mongoose.Types.ObjectId(),
            pickupLocation: pAddress || "Unknown Location",
            dropLocation: finalDropLocation,
            pickupCoordinates: pCoords,
            dropCoordinates: dCoords,
            totalAmount: amount || 100,
            items: [{ name: items || 'Package', price: amount || 100, quantity: 1 }],
            status: 'pending',
            orderState: 'PENDING',
            rider: null,
            history: [{ status: 'pending', timestamp: new Date(), updatedByModel: 'Admin' }]
        });

        // Populate customer details so the rider frontend receives full info (e.g. for notification display)
        const populatedOrder = await Order.findById(order._id)
            .populate('customer', 'name mobile')
            .populate('rider', 'name mobile');

        const orderPayload = populatedOrder ? populatedOrder.toObject() : order.toObject();

        if (req.io) {

            // Emit with explicit notification details to ensure rider receives critical info
            const socketPayload = {
                ...orderPayload,
                type: 'POPUP_NOTIFICATION',
                notificationTitle: "📦 New Order Request!",
                notificationBody: `Pickup: ${order.pickupLocation}\nDrop: ${order.dropLocation}\nAmount: ₹${order.totalAmount}`,
                dbOrderId: order._id,
                orderCode: order.orderId,
                orderId: order.orderId,
                amount: order.totalAmount,
                items: order.items,
                assignedTo: null,
                notifiedRiderIds: eligibleRiderIds,
                pickupCoordinates: order.pickupCoordinates,
                dropCoordinates: order.dropCoordinates
            };
            eligibleRiderIds.forEach((riderId) => {
                req.io.to(`rider:${riderId}`).emit('rider_order_assigned', socketPayload);
            });
            // Admin feed still receives events; riders do not get global broadcasts.
            req.io.to('admins').emit('new_order', socketPayload);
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
        const {
            minLat,
            maxLat,
            minLng,
            maxLng,
            onlineOnly,
            limit
        } = req.query;

        const filters = {};
        if (String(onlineOnly).toLowerCase() === 'true') {
            filters.isOnline = true;
        }

        const hasBounds = [minLat, maxLat, minLng, maxLng].every((v) => Number.isFinite(Number(v)));
        if (hasBounds) {
            const minLatNum = Number(minLat);
            const maxLatNum = Number(maxLat);
            const minLngNum = Number(minLng);
            const maxLngNum = Number(maxLng);
            filters.currentLocation = {
                $geoWithin: {
                    $box: [
                        [minLngNum, minLatNum],
                        [maxLngNum, maxLatNum]
                    ]
                }
            };
        }

        const parsedLimit = Math.max(1, Math.min(5000, Number(limit) || 1000));
        const onlineFilter = { isOnline: true };
        const [riders, totalCount, onlineRidersCount, totalRidersCount] = await Promise.all([
            Rider.find(filters)
                .select('-password -documents')
                .sort({ updatedAt: -1 })
                .limit(parsedLimit),
            Rider.countDocuments(filters),
            Rider.countDocuments(onlineFilter),
            Rider.countDocuments()
        ]);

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

        res.json({
            success: true,
            count: ridersWithCoords.length,
            totalCount,
            totalRidersCount,
            onlineRidersCount,
            riders: ridersWithCoords,
            mapConfig: {
                defaultLocation: {
                    latitude: TEAS_N_TREES_PICKUP.latitude,
                    longitude: TEAS_N_TREES_PICKUP.longitude
                },
                defaultZoom: 15,
                defaultPickupKey: 'TEAS_N_TREES',
                pickupOptions: [
                    {
                        key: 'TEAS_N_TREES',
                        name: TEAS_N_TREES_PICKUP.name,
                        latitude: TEAS_N_TREES_PICKUP.latitude,
                        longitude: TEAS_N_TREES_PICKUP.longitude
                    },
                    {
                        key: 'LITTLE_H',
                        name: LITTLE_H_PICKUP.name,
                        latitude: LITTLE_H_PICKUP.latitude,
                        longitude: LITTLE_H_PICKUP.longitude,
                        address: LITTLE_H_PICKUP.address
                    }
                ]
            }
        });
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

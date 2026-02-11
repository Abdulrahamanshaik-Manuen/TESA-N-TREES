import mongoose from 'mongoose';
import Rider from '../models/rider.js';
import Order from '../models/order.js';
import '../models/customer.js';
import OTP from '../models/otp.js';
import generateOTP from '../utils/otpGenerator.js';
import jwt from 'jsonwebtoken';
import jwtConfig from '../config/jwt.js';
import { v2 as cloudinary } from 'cloudinary';

cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
});

const uploadToCloudinary = (buffer) => {
    return new Promise((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
            { resource_type: "auto" },
            (error, result) => {
                if (error) return reject(error);
                resolve(result.secure_url);
            }
        );
        uploadStream.end(buffer);
    });
};

export const registerRider = async (req, res) => {
    try {
        const { name, phone, email, Location, direction, vehicleType, aadharNumber, panNumber, licenseNumberText, RcNumber } = req.body;

        if (!name || !phone || !Location || !vehicleType) {
            return res.status(400).json({ message: "All required fields missing" });
        }

        if (email && !email.endsWith('@gmail.com')) {
            return res.status(400).json({ message: "Only @gmail.com email addresses are allowed" });
        }

        const existingRider = await Rider.findOne({ phone });
        if (existingRider) {
            return res.status(409).json({ message: "Rider already exists" });
        }

        // Helper to extract file buffer safely (handles both array and object formats)
        const getFile = (files, field) => {
            if (!files) return undefined;
            if (Array.isArray(files)) {
                return files.find(f => f.fieldname === field)?.buffer;
            }
            return files[field]?.[0]?.buffer;
        };

        const profilePhotoBuffer = getFile(req.files, 'profilePhoto');
        const profilePhoto = profilePhotoBuffer ? await uploadToCloudinary(profilePhotoBuffer) : undefined;

        const documents = {
            selfiePhoto: getFile(req.files, 'selfiePhoto') ? await uploadToCloudinary(getFile(req.files, 'selfiePhoto')) : undefined,
            Aadhar: getFile(req.files, 'Aadhar') ? await uploadToCloudinary(getFile(req.files, 'Aadhar')) : undefined,
            aadharNumber,
            PanCardDetails: getFile(req.files, 'PanCardDetails') ? await uploadToCloudinary(getFile(req.files, 'PanCardDetails')) : undefined,
            panNumber,
            licenseNumber: getFile(req.files, 'licenseNumber') ? await uploadToCloudinary(getFile(req.files, 'licenseNumber')) : undefined,
            licenseNumberText,
            Rcnumber: getFile(req.files, 'Rcnumber') ? await uploadToCloudinary(getFile(req.files, 'Rcnumber')) : undefined,
            rcNumber: RcNumber,
            vehicleType
        };

        if (!documents.selfiePhoto || !documents.Aadhar || !documents.PanCardDetails || !documents.licenseNumber || !documents.Rcnumber) {
            return res.status(400).json({ message: "All document uploads are required" });
        }

        if (!documents.aadharNumber || !documents.panNumber || !documents.licenseNumberText || !documents.rcNumber) {
            return res.status(400).json({ message: "All document numbers are required" });
        }

        const rider = await Rider.create({ name, phone, email, Location, direction, profilePhoto, documents });

        res.status(201).json({
            success: true,
            message: "Rider registered successfully",
            token: jwt.sign({ id: String(rider._id) }, jwtConfig.secret, {
                expiresIn: jwtConfig.expiresIn,
                algorithm: jwtConfig.algorithm
            }),
            rider: { id: rider._id, name: rider.name, phone: rider.phone, role: rider.role }
        });

    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// =========================
// SEED RIDER HISTORY (DEV TOOL)
// POST /api/rider/seed-history
// =========================
export const seedRiderHistory = async (req, res) => {
    try {
        const riderId = req.rider._id;

        const generateOrderId = () => {
            const chars = '1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ';
            let result = '';
            for (let i = 0; i < 8; i++) {
                result += chars.charAt(Math.floor(Math.random() * chars.length));
            }
            return result;
        };

        // Try to find a random customer to assign orders to
        const customer = await mongoose.model('User').findOne();
        const customerId = customer ? customer._id : null;

        const now = new Date();
        const yesterday = new Date(now);
        yesterday.setDate(yesterday.getDate() - 1);

        const lastWeek = new Date(now);
        lastWeek.setDate(lastWeek.getDate() - 4);

        const twoWeeksAgo = new Date(now);
        twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 15);

        const lastMonth = new Date(now);
        lastMonth.setDate(lastMonth.getDate() - 35);

        const dummyOrders = [
            {
                status: 'delivered',
                items: [{ name: 'Masala Chai', quantity: 2, price: 20 }, { name: 'Bun Maska', quantity: 1, price: 30 }],
                totalAmount: 70,
                pickupLocation: 'Tea Stall 1',
                dropLocation: 'Office Complex A',
                createdAt: yesterday,
                deliveredAt: new Date(yesterday.getTime() + 30 * 60000) // 30 mins later
            },
            {
                status: 'delivered',
                items: [{ name: 'Cold Coffee', quantity: 1, price: 80 }],
                totalAmount: 80,
                pickupLocation: 'Cafe Central',
                dropLocation: 'Residential Tower B',
                createdAt: yesterday,
                deliveredAt: new Date(yesterday.getTime() + 45 * 60000)
            },
            {
                status: 'delivered',
                items: [{ name: 'Veg Sandwich', quantity: 2, price: 50 }],
                totalAmount: 100,
                pickupLocation: 'Snack Point',
                dropLocation: 'City Center',
                createdAt: new Date(now.getTime() - 3 * 60 * 60 * 1000),
                deliveredAt: new Date(now.getTime() - 2.5 * 60 * 60 * 1000)
            },
            {
                status: 'delivered',
                items: [{ name: 'Paneer Roll', quantity: 1, price: 90 }],
                totalAmount: 90,
                pickupLocation: 'Rolls King',
                dropLocation: 'Metro Station',
                createdAt: new Date(now.getTime() - 5 * 60 * 60 * 1000),
                deliveredAt: new Date(now.getTime() - 4.5 * 60 * 60 * 1000)
            },
            {
                status: 'delivered',
                items: [{ name: 'Samosa Platter', quantity: 1, price: 120 }],
                totalAmount: 120,
                pickupLocation: 'Indian Snacks',
                dropLocation: 'Tech Park B',
                createdAt: lastWeek,
                deliveredAt: new Date(lastWeek.getTime() + 20 * 60000)
            },
            {
                status: 'delivered',
                items: [{ name: 'Family Pizza', quantity: 1, price: 450 }],
                totalAmount: 450,
                pickupLocation: 'Pizza Hut',
                dropLocation: 'Green Valley Apts',
                createdAt: twoWeeksAgo,
                deliveredAt: new Date(twoWeeksAgo.getTime() + 45 * 60000)
            },
            {
                status: 'delivered',
                items: [{ name: 'Burger Meal', quantity: 2, price: 300 }],
                totalAmount: 300,
                pickupLocation: 'Burger Joint',
                dropLocation: 'Downtown',
                createdAt: lastMonth,
                deliveredAt: new Date(lastMonth.getTime() + 40 * 60000)
            },
            // Active Order (Accepted)
            {
                status: 'accepted',
                items: [{ name: 'Hot Chocolate', quantity: 1, price: 120 }],
                totalAmount: 120,
                pickupLocation: 'Brew House',
                dropLocation: 'IT Park',
                createdAt: new Date(now.getTime() - 20 * 60000),
                acceptedAt: new Date(now.getTime() - 15 * 60000)
            }
        ];

        const createdOrders = [];

        for (const data of dummyOrders) {
            const order = await Order.create({
                orderId: `TNT-${generateOrderId()}`,
                customer: customerId,
                items: data.items,
                totalAmount: data.totalAmount,
                pickupLocation: data.pickupLocation,
                dropLocation: data.dropLocation,
                status: data.status,
                rider: riderId,
                createdAt: data.createdAt,
                acceptedAt: data.createdAt,
                pickedUpAt: data.createdAt,
                onTheWayAt: data.createdAt,
                deliveredAt: data.deliveredAt,
                history: [
                    { status: 'pending', timestamp: data.createdAt, updatedByModel: 'System' },
                    { status: 'accepted', timestamp: data.createdAt, updatedBy: riderId, updatedByModel: 'Rider' },
                    { status: 'delivered', timestamp: data.deliveredAt, updatedBy: riderId, updatedByModel: 'Rider' }
                ]
            });
            createdOrders.push(order);
        }

        res.json({
            success: true,
            message: `Successfully seeded ${createdOrders.length} orders for rider`,
            orders: createdOrders
        });

    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const loginRider = async (req, res) => {
    try {
        const { phone, otp, action } = req.body;

        // 1. Handle Send OTP Request
        if (action === 'send_otp') {
            if (!phone) return res.status(400).json({ message: "Phone number required" });

            const rider = await Rider.findOne({ phone });
            if (!rider) return res.status(404).json({ message: "Rider not found" });

            const generatedOtp = generateOTP();

            // Delete existing OTPs to prevent duplicate key errors
            await OTP.deleteMany({ mobile: phone });

            // Store in dedicated OTP collection
            await OTP.create({
                mobile: phone,
                otp: generatedOtp
            });

            console.log(`--------------------------------`);
            console.log(`🔐 LOGIN OTP for ${phone}: ${generatedOtp}`);
            console.log(`⏳ Expires in: 10 minutes`);
            console.log(`--------------------------------`);

            return res.json({ success: true, message: "OTP sent to console" });
        }

        let rider;

        // 2. Handle Login with OTP
        if (otp) {
            if (!phone) return res.status(400).json({ message: "Phone number required" });

            // Find OTP in dedicated collection
            const otpDoc = await OTP.findOne({ mobile: phone, otp });
            if (!otpDoc) return res.status(400).json({ message: "Invalid or expired OTP" });

            rider = await Rider.findOne({ phone });

            // Clean up OTP
            await OTP.deleteOne({ _id: otpDoc._id });
        }
        else {
            return res.status(400).json({ message: "Phone and OTP required" });
        }

        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

        res.json({
            success: true,
            message: "Login successful",
            token: jwt.sign({ id: String(rider._id) }, jwtConfig.secret, {
                expiresIn: jwtConfig.expiresIn,
                algorithm: jwtConfig.algorithm
            }),
            rider: {
                id: rider._id,
                name: rider.name,
                phone: rider.phone,
                email: rider.email,
                Location: rider.Location,
                direction: rider.direction,
                isAvailable: rider.isAvailable,
                verificationStatus: rider.verificationStatus,
                vehicleType: rider.documents?.vehicleType || 'Not specified',
                profilePhoto: (rider.profilePhoto && typeof rider.profilePhoto === 'string' && rider.profilePhoto.startsWith('http')) ? rider.profilePhoto : `/api/rider/profile/photo/${rider._id}`,
                role: rider.role,
                documents: {
                    selfiePhoto: (rider.documents?.selfiePhoto && typeof rider.documents.selfiePhoto === 'string' && rider.documents.selfiePhoto.startsWith('http')) ? rider.documents.selfiePhoto : `/api/rider/documents/selfiePhoto/${rider._id}`,
                    Aadhar: (rider.documents?.Aadhar && typeof rider.documents.Aadhar === 'string' && rider.documents.Aadhar.startsWith('http')) ? rider.documents.Aadhar : `/api/rider/documents/Aadhar/${rider._id}`,
                    PanCardDetails: (rider.documents?.PanCardDetails && typeof rider.documents.PanCardDetails === 'string' && rider.documents.PanCardDetails.startsWith('http')) ? rider.documents.PanCardDetails : `/api/rider/documents/PanCardDetails/${rider._id}`,
                    licenseNumber: (rider.documents?.licenseNumber && typeof rider.documents.licenseNumber === 'string' && rider.documents.licenseNumber.startsWith('http')) ? rider.documents.licenseNumber : `/api/rider/documents/licenseNumber/${rider._id}`,
                    Rcnumber: (rider.documents?.Rcnumber && typeof rider.documents.Rcnumber === 'string' && rider.documents.Rcnumber.startsWith('http')) ? rider.documents.Rcnumber : `/api/rider/documents/Rcnumber/${rider._id}`,
                    // Include document numbers/details
                    aadharNumber: rider.documents?.aadharNumber || '',
                    panNumber: rider.documents?.panNumber || '',
                    licenseNumberText: rider.documents?.licenseNumberText || '',
                    rcNumber: rider.documents?.rcNumber || ''
                }
            }
        });

    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Update rider profile
export const updateRiderProfile = async (req, res) => {
    try {
        const { name, email, Location, direction, isAvailable } = req.body;
        const riderId = req.user.id;

        const updateData = {};
        if (name) updateData.name = name;
        if (email) updateData.email = email;
        if (Location) updateData.Location = Location;
        if (direction) updateData.direction = direction;
        if (isAvailable !== undefined) updateData.isAvailable = isAvailable;

        const rider = await Rider.findByIdAndUpdate(riderId, updateData, { new: true }).select('-password -documents');

        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

        res.json({
            success: true,
            message: "Profile updated successfully",
            rider: {
                id: rider._id,
                name: rider.name,
                phone: rider.phone,
                email: rider.email,
                Location: rider.Location,
                direction: rider.direction,
                verificationStatus: rider.verificationStatus,
                isAvailable: rider.isAvailable,
                totalDeliveries: rider.totalDeliveries,
                profilePhoto: rider.profilePhoto
            }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// =========================
// TOGGLE AVAILABILITY
// PUT /api/rider/availability
// =========================
export const updateAvailability = async (req, res) => {
    try {
        const { Location, direction, isAvailable } = req.body;

        // Ensure we have the rider document (handle both req.rider and req.user.id cases)
        let rider = req.rider;
        if (!rider && req.user && req.user.id) {
            rider = await Rider.findById(req.user.id);
        }

        if (!rider) return res.status(404).json({ message: "Rider not found" });

        if (isAvailable !== undefined) {
            rider.isAvailable = isAvailable;
        } else {
            rider.isAvailable = !rider.isAvailable;
        }

        if (rider.isAvailable) {
            rider.lastOnlineAt = new Date();
        }

        // Update location and direction if provided (useful when going online)
        if (Location) rider.Location = Location;
        if (direction) rider.direction = direction;

        await rider.save();

        res.json({
            success: true,
            message: rider.isAvailable ? "You are now Online" : "You are now Offline",
            isAvailable: rider.isAvailable,
            Location: rider.Location,
            direction: rider.direction
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// =========================
// TOGGLE ONLINE STATUS (New Button)
// POST /api/rider/toggle-online
// =========================
export const toggleOnlineStatus = async (req, res) => {
    try {
        // Handle both req.rider and req.user.id cases
        let riderId;
        if (req.rider) {
            riderId = req.rider._id;
        } else if (req.user && req.user.id) {
            riderId = req.user.id;
        } else {
            return res.status(401).json({ message: "Unauthorized" });
        }

        const { status } = req.body; // true / false

        const rider = await Rider.findByIdAndUpdate(
            riderId,
            {
                isOnline: status,
                isAvailable: status, // Sync isAvailable with isOnline
                lastOnlineAt: status ? new Date() : null
            },
            { new: true }
        );

        res.json({
            success: true,
            message: status ? "You are ONLINE 🟢" : "You are OFFLINE 🔴",
            isOnline: rider.isOnline,
            isAvailable: rider.isAvailable
        });

    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

// =========================
// UPDATE RIDER LOCATION (For Map Tracking)
// PUT /api/rider/location
// =========================
export const updateLocation = async (req, res) => {
    try {
        const { Location, direction } = req.body;
        const riderId = req.user.id;

        const updateData = {};
        if (Location) updateData.Location = Location;
        if (direction) updateData.direction = direction;

        const rider = await Rider.findByIdAndUpdate(riderId, updateData, { new: true });

        res.json({
            success: true,
            message: "Location updated",
            Location: rider.Location,
            direction: rider.direction
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// =========================
// DELETE RIDER ACCOUNT
// DELETE /api/rider/delete
// =========================
export const deleteRiderAccount = async (req, res) => {
    try {
        await Rider.findByIdAndDelete(req.rider._id);

        res.json({
            success: true,
            message: "Rider account deleted"
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
// =========================
// GET MY ORDERS
// GET /api/rider/my-orders
// =========================
export const getMyOrders = async (req, res) => {
    try {
        const orders = await Order.find({ rider: req.rider._id });

        res.json({
            success: true,
            count: orders.length,
            orders
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
// =========================
// GET AVAILABLE ORDERS
// GET /api/rider/available-orders
// =========================
export const getAvailableOrders = async (req, res) => {
    try {
        // Find orders that are pending and have no rider assigned
        const orders = await Order.find({ status: "pending", rider: null })
            .sort({ createdAt: 1 }); // Oldest first

        res.json({
            success: true,
            count: orders.length,
            orders
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
// =========================
// ACCEPT ORDER
// PUT /api/rider/accept/:orderId
// =========================
export const acceptOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const order = await Order.findOne({ _id: orderId, status: "pending", rider: null });

        if (!order) {
            return res.status(404).json({ message: "Order not available or already accepted" });
        }

        order.rider = req.rider._id;
        order.status = "accepted";
        order.acceptedAt = new Date();

        // Generate 4-digit Delivery OTP
        order.deliveryOTP = Math.floor(1000 + Math.random() * 9000).toString();

        // Add to history
        order.history = order.history || [];
        order.history.push({
            status: 'accepted',
            timestamp: order.acceptedAt,
            updatedBy: req.rider._id,
            updatedByModel: 'Rider'
        });
        await order.save();

        res.json({
            success: true,
            message: "Order accepted successfully",
            order
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
// =========================
// PICK UP ORDER
// PUT /api/rider/pickup/:orderId
// =========================
export const pickUpOrder = async (req, res) => {
    try {
        const { orderId } = req.params;

        const order = await Order.findById(orderId);
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }

        order.status = "picked_up";
        order.pickedUpAt = new Date();
        order.rider = req.rider._id;

        // Add to history
        order.history = order.history || [];
        order.history.push({
            status: 'picked_up',
            timestamp: order.pickedUpAt,
            updatedBy: req.rider._id,
            updatedByModel: 'Rider'
        });
        await order.save();

        res.json({
            success: true,
            message: "Order picked up successfully",
            order
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
// =========================
// START DELIVERY
// PUT /api/rider/start-delivery/:orderId
// =========================
export const startDelivery = async (req, res) => {
    try {
        const { orderId } = req.params;

        const order = await Order.findById(orderId);
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }

        order.status = "on_the_way";
        order.onTheWayAt = new Date();

        // Add to history
        order.history = order.history || [];
        order.history.push({
            status: 'on_the_way',
            timestamp: order.onTheWayAt,
            updatedBy: req.rider._id,
            updatedByModel: 'Rider'
        });
        await order.save();

        res.json({
            success: true,
            message: "Delivery started",
            order
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
// =========================
// VERIFY OTP & COMPLETE DELIVERY
// POST /api/rider/verify-otp/:orderId
// =========================
export const verifyOTPAndDeliver = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { otp } = req.body;

        const order = await Order.findById(orderId);
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }

        if (order.deliveryOTP !== otp) {
            return res.status(400).json({ message: "Invalid OTP" });
        }

        order.status = "delivered";
        order.deliveredAt = new Date();
        order.deliveryOTP = undefined; // Clear OTP after successful delivery

        // Add to history
        order.history = order.history || [];
        order.history.push({
            status: 'delivered',
            timestamp: order.deliveredAt,
            updatedBy: req.rider._id,
            updatedByModel: 'Rider'
        });
        await order.save();

        res.json({
            success: true,
            message: "Order delivered successfully",
            order
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Get rider profile
export const getRiderProfile = async (req, res) => {
    try {
        // Optimize: Exclude heavy binary files
        const rider = await Rider.findById(req.user.id);
        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

        res.json({
            success: true,
            rider: {
                id: rider._id,
                name: rider.name,
                phone: rider.phone,
                email: rider.email,
                Location: rider.Location,
                direction: rider.direction,
                verificationStatus: rider.verificationStatus,
                isAvailable: rider.isAvailable,
                totalDeliveries: rider.totalDeliveries,
                createdAt: rider.createdAt,
                profilePhoto: (rider.profilePhoto && typeof rider.profilePhoto === 'string' && rider.profilePhoto.startsWith('http')) ? rider.profilePhoto : `/api/rider/profile/photo/${rider._id}`,
                vehicleType: rider.documents?.vehicleType || 'Not specified',
                role: rider.role,
                documents: {
                    selfiePhoto: (rider.documents?.selfiePhoto && typeof rider.documents.selfiePhoto === 'string' && rider.documents.selfiePhoto.startsWith('http')) ? rider.documents.selfiePhoto : `/api/rider/documents/selfiePhoto/${rider._id}`,
                    Aadhar: (rider.documents?.Aadhar && typeof rider.documents.Aadhar === 'string' && rider.documents.Aadhar.startsWith('http')) ? rider.documents.Aadhar : `/api/rider/documents/Aadhar/${rider._id}`,
                    PanCardDetails: (rider.documents?.PanCardDetails && typeof rider.documents.PanCardDetails === 'string' && rider.documents.PanCardDetails.startsWith('http')) ? rider.documents.PanCardDetails : `/api/rider/documents/PanCardDetails/${rider._id}`,
                    licenseNumber: (rider.documents?.licenseNumber && typeof rider.documents.licenseNumber === 'string' && rider.documents.licenseNumber.startsWith('http')) ? rider.documents.licenseNumber : `/api/rider/documents/licenseNumber/${rider._id}`,
                    Rcnumber: (rider.documents?.Rcnumber && typeof rider.documents.Rcnumber === 'string' && rider.documents.Rcnumber.startsWith('http')) ? rider.documents.Rcnumber : `/api/rider/documents/Rcnumber/${rider._id}`,
                    // Include document numbers/details
                    aadharNumber: rider.documents?.aadharNumber || '',
                    panNumber: rider.documents?.panNumber || '',
                    licenseNumberText: rider.documents?.licenseNumberText || '',
                    rcNumber: rider.documents?.rcNumber || ''
                }
            }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Upload profile photo
export const uploadProfilePhoto = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ message: "No file uploaded" });
        }

        const profilePhotoUrl = await uploadToCloudinary(req.file.buffer);

        const rider = await Rider.findByIdAndUpdate(
            req.user.id,
            { profilePhoto: profilePhotoUrl },
            { new: true }
        );

        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

        res.json({
            success: true,
            message: "Profile photo uploaded successfully",
            profilePhoto: rider.profilePhoto
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Get profile photo
export const getProfilePhoto = async (req, res) => {
    try {
        const rider = await Rider.findById(req.params.id).select('profilePhoto');
        if (!rider || !rider.profilePhoto) {
            return res.status(404).json({ message: "Profile photo not found" });
        }

        if (rider.profilePhoto && typeof rider.profilePhoto === 'string' && rider.profilePhoto.startsWith('http')) {
            return res.redirect(rider.profilePhoto);
        }

        res.set('Content-Type', 'image/jpeg'); // Adjust based on your image type
        res.send(rider.profilePhoto);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Get rider documents (images)
export const getRiderDocumentImages = async (req, res) => {
    try {
        // Optimize: We don't need to fetch the actual images to generate URLs
        const rider = await Rider.findById(req.user.id);
        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

        const documents = {
            selfiePhoto: rider.documents?.selfiePhoto,
            Aadhar: rider.documents?.Aadhar,
            PanCardDetails: rider.documents?.PanCardDetails,
            licenseNumber: rider.documents?.licenseNumber,
            Rcnumber: rider.documents?.Rcnumber
        };

        res.json({
            success: true,
            documents
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Upload rider documents
export const uploadRiderDocuments = async (req, res) => {
    try {
        const riderId = req.user.id;
        const updateData = {};

        for (const file of req.files) {
            const url = await uploadToCloudinary(file.buffer);
            if (file.fieldname === 'selfiePhoto') {
                updateData['documents.selfiePhoto'] = url;
            } else if (file.fieldname === 'Aadhar') {
                updateData['documents.Aadhar'] = url;
            } else if (file.fieldname === 'PanCardDetails') {
                updateData['documents.PanCardDetails'] = url;
            } else if (file.fieldname === 'licenseNumber') {
                updateData['documents.licenseNumber'] = url;
            } else if (file.fieldname === 'Rcnumber') {
                updateData['documents.Rcnumber'] = url;
            }
        }

        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({ message: "No documents provided" });
        }

        const rider = await Rider.findByIdAndUpdate(riderId, updateData, { new: true });

        res.json({
            success: true,
            message: "Documents uploaded successfully"
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Get specific document image
export const getDocumentImage = async (req, res) => {
    try {
        const { docType, id } = req.params;
        // Optimize: Select ONLY the specific document requested
        const rider = await Rider.findById(id).select(`documents.${docType}`);

        if (!rider || !rider.documents?.[docType]) {
            return res.status(404).json({ message: "Document not found" });
        }

        if (rider.documents[docType] && typeof rider.documents[docType] === 'string' && rider.documents[docType].startsWith('http')) {
            return res.redirect(rider.documents[docType]);
        }

        res.set('Content-Type', 'image/jpeg'); // Adjust based on your image type
        res.send(rider.documents[docType]);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Get dashboard statistics
export const getDashboardStats = async (req, res) => {
    try {
        const riderId = req.user.id;

        // Fetch rider details for dashboard display
        const rider = await Rider.findById(riderId).select('Location direction isAvailable isOnline');

        // Get total orders
        const totalOrders = await Order.countDocuments({ rider: riderId });

        // Get completed orders
        const completedOrders = await Order.countDocuments({
            rider: riderId,
            status: 'delivered'
        });

        // Calculate total earnings (assuming ₹50 per delivery)
        const totalEarnings = completedOrders * 50;

        // Get today's orders
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);

        const todayOrders = await Order.countDocuments({
            rider: riderId,
            createdAt: { $gte: today, $lt: tomorrow }
        });

        // Get weekly earnings
        const weekStart = new Date();
        weekStart.setDate(weekStart.getDate() - 7);
        const weeklyOrders = await Order.countDocuments({
            rider: riderId,
            status: 'delivered',
            createdAt: { $gte: weekStart }
        });
        const weeklyEarnings = weeklyOrders * 50;

        // Get monthly earnings
        const monthStart = new Date();
        monthStart.setDate(1);
        const monthlyOrders = await Order.countDocuments({
            rider: riderId,
            status: 'delivered',
            createdAt: { $gte: monthStart }
        });
        const monthlyEarnings = monthlyOrders * 50;

        // Mock rating (in real app, this would be calculated from customer feedback)
        const rating = 4.5;

        res.json({
            success: true,
            rider: {
                Location: rider?.Location,
                direction: rider?.direction,
                isAvailable: rider?.isAvailable,
                isOnline: rider?.isOnline
            },
            totalOrders,
            completedOrders,
            totalEarnings,
            todayOrders,
            weeklyEarnings,
            monthlyEarnings,
            pendingPayment: totalEarnings * 0.8, // Assuming 20% commission
            rating
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Get rider earnings
export const getRiderEarnings = async (req, res) => {
    try {
        const riderId = req.user.id;

        const completedOrders = await Order.countDocuments({
            rider: riderId,
            status: 'delivered'
        });

        const totalEarnings = completedOrders * 50;
        const commission = totalEarnings * 0.2; // 20% commission
        const netEarnings = totalEarnings - commission;

        // Mock transaction history
        const transactions = [
            {
                date: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
                description: 'Weekly payment',
                amount: netEarnings * 0.7,
                status: 'Paid'
            },
            {
                date: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000),
                description: 'Weekly payment',
                amount: netEarnings * 0.3,
                status: 'Paid'
            }
        ];

        res.json({
            success: true,
            total: totalEarnings,
            paid: netEarnings * 0.7,
            pending: netEarnings * 0.3,
            commission,
            transactions
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Get rider documents status
export const getRiderDocuments = async (req, res) => {
    try {
        // Optimize: Select only text fields, exclude binary images
        const rider = await Rider.findById(req.user.id);
        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

        const documents = {
            selfiePhoto: rider.documents?.selfiePhoto,
            Aadhar: rider.documents?.Aadhar,
            aadharNumber: rider.documents?.aadharNumber || '',
            PanCardDetails: rider.documents?.PanCardDetails,
            panNumber: rider.documents?.panNumber || '',
            licenseNumber: rider.documents?.licenseNumber,
            licenseNumberText: rider.documents?.licenseNumberText || '',
            Rcnumber: rider.documents?.Rcnumber,
            rcNumber: rider.documents?.rcNumber || ''
        };

        res.json({
            success: true,
            rider: {
                id: rider._id,
                name: rider.name,
                phone: rider.phone,
                email: rider.email,
                Location: rider.Location,
                direction: rider.direction,
                vehicleType: rider.documents?.vehicleType,
                createdAt: rider.createdAt,
                totalDeliveries: rider.totalDeliveries || 0,
                documents // Include documents in rider object as well
            },
            documents
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

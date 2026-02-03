import bcrypt from 'bcrypt';
import Rider from '../models/rider.js';
import Order from '../models/order.js';
import generateOTP from '../utils/otpGenerator.js';
import jwt from 'jsonwebtoken';
import jwtConfig from '../config/jwt.js';

export const registerRider = async (req, res) => {
    try {
        const { name, phone, email, password, Location, vehicleType, aadharNumber, panNumber, licenseNumberText, RcNumber } = req.body;

        if (!name || !phone || !password || !Location || !vehicleType) {
            return res.status(400).json({ message: "All required fields missing" });
        }

        const existingRider = await Rider.findOne({ phone });
        if (existingRider) {
            return res.status(409).json({ message: "Rider already exists" });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        // Helper to extract file buffer safely (handles both array and object formats)
        const getFile = (files, field) => {
            if (!files) return undefined;
            if (Array.isArray(files)) {
                return files.find(f => f.fieldname === field)?.buffer;
            }
            return files[field]?.[0]?.buffer;
        };

        const profilePhoto = getFile(req.files, 'profilePhoto');

        const documents = {
            selfiePhoto: getFile(req.files, 'selfiePhoto'),
            Aadhar: getFile(req.files, 'Aadhar'),
            aadharNumber,
            PanCardDetails: getFile(req.files, 'PanCardDetails'),
            panNumber,
            licenseNumber: getFile(req.files, 'licenseNumber'),
            licenseNumberText,
            Rcnumber: getFile(req.files, 'Rcnumber'),
            rcNumber: RcNumber,
            vehicleType
        };

        if (!documents.selfiePhoto || !documents.Aadhar || !documents.PanCardDetails || !documents.licenseNumber || !documents.Rcnumber) {
            return res.status(400).json({ message: "All document uploads are required" });
        }

        if (!documents.aadharNumber || !documents.panNumber || !documents.licenseNumberText || !documents.rcNumber) {
            return res.status(400).json({ message: "All document numbers are required" });
        }

        const rider = await Rider.create({ name, phone, email, password: hashedPassword, Location, profilePhoto, documents });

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

export const loginRider = async (req, res) => {
    try {
        const { phone, password } = req.body;

        if (!phone || !password) {
            return res.status(400).json({ message: "Phone and password required" });
        }

        // Optimize: Exclude heavy binary files (images) to speed up login
        const rider = await Rider.findOne({ phone }).select('-documents.selfiePhoto -documents.Aadhar -documents.PanCardDetails -documents.licenseNumber -documents.Rcnumber -profilePhoto');
        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

        const isMatch = await bcrypt.compare(password, rider.password);
        if (!isMatch) {
            return res.status(401).json({ message: "Invalid credentials" });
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
                isAvailable: rider.isAvailable,
                verificationStatus: rider.verificationStatus,
                vehicleType: rider.documents?.vehicleType || 'Not specified',
                profilePhoto: `/api/rider/profile/photo/${rider._id}`,
                role: rider.role,
                documents: {
                    selfiePhoto: `/api/rider/documents/selfiePhoto/${rider._id}`,
                    Aadhar: `/api/rider/documents/Aadhar/${rider._id}`,
                    PanCardDetails: `/api/rider/documents/PanCardDetails/${rider._id}`,
                    licenseNumber: `/api/rider/documents/licenseNumber/${rider._id}`,
                    Rcnumber: `/api/rider/documents/Rcnumber/${rider._id}`,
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
        const { name, email, Location, isAvailable } = req.body;
        const riderId = req.user.id;

        const updateData = {};
        if (name) updateData.name = name;
        if (email) updateData.email = email;
        if (Location) updateData.Location = Location;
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
                verificationStatus: rider.verificationStatus,
                isAvailable: rider.isAvailable,
                totalDeliveries: rider.totalDeliveries,
                profilePhoto: rider.profilePhoto ? `/api/rider/profile/photo/${rider._id}` : null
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
        req.rider.isAvailable = !req.rider.isAvailable;
        await req.rider.save();

        res.json({
            success: true,
            message: "Availability updated",
            isAvailable: req.rider.isAvailable
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// =========================
// CHANGE PASSWORD
// PUT /api/rider/change-password
// =========================
export const changeRiderPassword = async (req, res) => {
    try {
        const { oldPassword, newPassword } = req.body;

        if (!oldPassword || !newPassword) {
            return res.status(400).json({ message: "Passwords required" });
        }

        const isMatch = await bcrypt.compare(oldPassword, req.rider.password);

        if (!isMatch) {
            return res.status(401).json({ message: "Old password incorrect" });
        }

        req.rider.password = await bcrypt.hash(newPassword, 10);
        await req.rider.save();

        res.json({
            success: true,
            message: "Password updated successfully"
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
        order.rider = req.rider._id;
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
        const rider = await Rider.findById(req.user.id).select('-documents.selfiePhoto -documents.Aadhar -documents.PanCardDetails -documents.licenseNumber -documents.Rcnumber -profilePhoto');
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
                verificationStatus: rider.verificationStatus,
                isAvailable: rider.isAvailable,
                totalDeliveries: rider.totalDeliveries,
                createdAt: rider.createdAt,
                profilePhoto: `/api/rider/profile/photo/${rider._id}`,
                vehicleType: rider.documents?.vehicleType || 'Not specified',
                role: rider.role,
                documents: {
                    selfiePhoto: `/api/rider/documents/selfiePhoto/${rider._id}`,
                    Aadhar: `/api/rider/documents/Aadhar/${rider._id}`,
                    PanCardDetails: `/api/rider/documents/PanCardDetails/${rider._id}`,
                    licenseNumber: `/api/rider/documents/licenseNumber/${rider._id}`,
                    Rcnumber: `/api/rider/documents/Rcnumber/${rider._id}`,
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

        const rider = await Rider.findByIdAndUpdate(
            req.user.id,
            { profilePhoto: req.file.buffer },
            { new: true }
        );

        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

        res.json({
            success: true,
            message: "Profile photo uploaded successfully",
            profilePhoto: `/api/rider/profile/photo/${rider._id}`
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
        const rider = await Rider.findById(req.user.id).select('_id');
        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

        const documents = {
            selfiePhoto: `/api/rider/documents/selfiePhoto/${rider._id}`,
            Aadhar: `/api/rider/documents/Aadhar/${rider._id}`,
            PanCardDetails: `/api/rider/documents/PanCardDetails/${rider._id}`,
            licenseNumber: `/api/rider/documents/licenseNumber/${rider._id}`,
            Rcnumber: `/api/rider/documents/Rcnumber/${rider._id}`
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

        // req.files is an array when using upload.any()
        req.files.forEach(file => {
            if (file.fieldname === 'selfiePhoto') {
                updateData['documents.selfiePhoto'] = file.buffer;
            } else if (file.fieldname === 'Aadhar') {
                updateData['documents.Aadhar'] = file.buffer;
            } else if (file.fieldname === 'PanCardDetails') {
                updateData['documents.PanCardDetails'] = file.buffer;
            } else if (file.fieldname === 'licenseNumber') {
                updateData['documents.licenseNumber'] = file.buffer;
            } else if (file.fieldname === 'Rcnumber') {
                updateData['documents.Rcnumber'] = file.buffer;
            }
        });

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
        const rider = await Rider.findById(req.user.id).select('name phone email Location createdAt totalDeliveries documents.vehicleType documents.aadharNumber documents.panNumber documents.licenseNumberText documents.rcNumber');
        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

        const documents = {
            selfiePhoto: `/api/rider/documents/selfiePhoto/${rider._id}`,
            Aadhar: `/api/rider/documents/Aadhar/${rider._id}`,
            aadharNumber: rider.documents?.aadharNumber || '',
            PanCardDetails: `/api/rider/documents/PanCardDetails/${rider._id}`,
            panNumber: rider.documents?.panNumber || '',
            licenseNumber: `/api/rider/documents/licenseNumber/${rider._id}`,
            licenseNumberText: rider.documents?.licenseNumberText || '',
            Rcnumber: `/api/rider/documents/Rcnumber/${rider._id}`,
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



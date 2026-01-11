const Rider = require('../models/rider');
const Order = require('../models/Order');
const generateOTP = require('../utils/otpGenerator');

/**
 * =========================
 * RIDER PROFILE
 * =========================
 */

/**
 * =========================
 * REGISTER RIDER
 * =========================
 * POST /api/rider/register
 */
export const registerRider = async (req, res) => {
    try {
        const {
            name,
            phone,
            email,
            password,
            Location,
            selfiePhoto,
            vehicleType,
            Rcnumber,
            licenseNumber,
            PanCardDetails,
            Aadhar
        } = req.body;

        if (!name || !phone || !password || !Location || !selfiePhoto || !vehicleType || !licenseNumber || !Rcnumber || !PanCardDetails || !Aadhar) {
            return res.status(400).json({ message: "All required fields missing" });
        }

        const existingRider = await Rider.findOne({ phone });
        if (existingRider) {
            return res.status(409).json({ message: "Rider already exists" });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        const rider = await Rider.create({
            name,
            phone,
            email,
            password: hashedPassword,
            Location,
            selfiePhoto,
            vehicleType,
            licenseNumber,
            Rcnumber,
            PanCardDetails,
            Aadhar
        });

        res.status(201).json({
            success: true,
            message: "Rider registered successfully",
            token: generateToken(rider._id),
            rider: {
                id: rider._id,
                name: rider.name,
                phone: rider.phone,
                role: rider.role
            }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * =========================
 * LOGIN RIDER
 * =========================
 * POST /api/rider/login
 */

export const loginRider = async (req, res) => {
    try {
        const { phone, password } = req.body;

        if (!phone || !password) {
            return res.status(400).json({ message: "Phone and password required" });
        }

        const rider = await Rider.findOne({ phone });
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
            token: generateToken(rider._id),
            rider: {
                id: rider._id,
                name: rider.name,
                phone: rider.phone,
                isAvailable: rider.isAvailable
            }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * =========================
 * GET RIDER PROFILE
 * =========================
 * GET /api/rider/profile
 */

export const getRiderProfile = async (req, res) => {
    try {
        res.json({
            success: true,
            rider: req.rider
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * =========================
 * UPDATE RIDER PROFILE
 * =========================
 * PUT /api/rider/profile
 */
export const updateRiderProfile = async (req, res) => {
    try {
        const { name, email, vehicleType } = req.body;

        if (name) req.rider.name = name;
        if (email) req.rider.email = email;
        if (vehicleType) req.rider.vehicleType = vehicleType;

        const updatedRider = await req.rider.save();

        res.json({
            success: true,
            message: "Profile updated",
            rider: updatedRider
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * =========================
 * TOGGLE AVAILABILITY
 * =========================
 * PUT /api/rider/availability
 */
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

/**
 * =========================
 * CHANGE PASSWORD
 * =========================
 * PUT /api/rider/change-password
 */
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

/**
 * =========================
 * DELETE RIDER ACCOUNT
 * =========================
 * DELETE /api/rider/delete
 */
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






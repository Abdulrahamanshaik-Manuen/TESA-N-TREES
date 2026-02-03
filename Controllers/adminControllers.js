import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import Admin from '../models/admin.js';
import Rider from '../models/rider.js';
import jwtConfig from '../config/jwt.js';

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

        res.json({
            success: true,
            message: "Login successful",
            token: jwt.sign({ id: String(admin._id), role: 'admin' }, jwtConfig.secret, {
                expiresIn: jwtConfig.expiresIn,
                algorithm: jwtConfig.algorithm
            }),
            admin: { id: admin._id, name: admin.name, email: admin.email, role: admin.role }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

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
        rider.verifiedBy = req.admin._id;
        rider.verifiedAt = new Date();
        rider.adminComments = comments || "";
        rider.isActive = status === "approved";
        await rider.save();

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

export const getAllRiders = async (req, res) => {
    try {
        const riders = await Rider.find({})
            .select('-password -documents')
            .sort({ createdAt: -1 });
        res.json({ success: true, count: riders.length, riders });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const getRiderDetails = async (req, res) => {
    try {
        const { riderId } = req.params;
        // IMPORTANT: Exclude all large binary fields to prevent fetching huge data.
        // We will construct URLs for the frontend to fetch images individually.
        const rider = await Rider.findById(riderId).select('-password -profilePhoto -documents.selfiePhoto -documents.Aadhar -documents.PanCardDetails -documents.licenseNumber -documents.Rcnumber');
        if (!rider) return res.status(404).json({ message: "Rider not found" });

        // Create a plain object to modify before sending
        const riderObject = rider.toObject();

        // Add URLs for the frontend to use in <img> tags
        riderObject.profilePhotoUrl = `/api/rider/profile/photo/${rider._id}`;
        if (riderObject.documents) {
            riderObject.documents.selfiePhotoUrl = `/api/rider/documents/selfiePhoto/${rider._id}`;
            riderObject.documents.AadharUrl = `/api/rider/documents/Aadhar/${rider._id}`;
            riderObject.documents.PanCardDetailsUrl = `/api/rider/documents/PanCardDetails/${rider._id}`;
            riderObject.documents.licenseNumberUrl = `/api/rider/documents/licenseNumber/${rider._id}`;
            riderObject.documents.RcnumberUrl = `/api/rider/documents/Rcnumber/${rider._id}`;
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

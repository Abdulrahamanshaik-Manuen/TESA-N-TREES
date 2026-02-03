import jwt from 'jsonwebtoken';
import Rider from '../models/rider.js';
import Admin from '../models/admin.js';
import jwtConfig from '../config/jwt.js';

export const authenticateToken = async (req, res, next) => {
    try {
        const authHeader = req.headers['authorization'];
        const token = authHeader && authHeader.split(' ')[1];

        if (!token) {
            return res.status(401).json({ message: 'Access token required' });
        }

        const user = jwt.verify(token, jwtConfig.secret);
        // Support legacy tokens that store only the user id as a string
        req.user = typeof user === 'string' ? { id: user } : user;
        next();
    } catch (error) {
        return res.status(403).json({ message: 'Invalid or expired token' });
    }
};

export const authenticateRider = async (req, res, next) => {
    try {
        const rider = await Rider.findById(req.user.id);
        if (!rider) return res.status(404).json({ message: 'Rider not found' });
        if (rider.verificationStatus !== 'approved') return res.status(403).json({ message: 'Account not verified yet' });
        req.rider = rider;
        next();
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const authenticateAdmin = async (req, res, next) => {
    try {
        const admin = await Admin.findById(req.user.id);
        if (!admin) return res.status(404).json({ message: 'Admin not found' });
        req.admin = admin;
        next();
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const requireAdmin = (req, res, next) => {
    if (req.user.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });
    next();
};

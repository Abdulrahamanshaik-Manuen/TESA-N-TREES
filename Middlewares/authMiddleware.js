import jwt from 'jsonwebtoken';
import Rider from '../models/rider.js';
import Admin from '../models/admin.js';
import User from '../models/customer.js';
import jwtConfig from '../config/jwt.js';
import { hashToken } from '../utils/tokenSession.js';

const getBearerTokenFromRequest = (req) => {
    const authHeader = req.headers['authorization'];
    const bearerToken = authHeader && authHeader.split(' ')[1];
    return bearerToken || null;
};

const getCookieTokenFromRequest = (req) => {
    const cookieHeader = req.headers.cookie || '';
    const tokenCookie = cookieHeader
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('token='));

    return tokenCookie ? decodeURIComponent(tokenCookie.split('=')[1]) : null;
};

export const authenticateToken = async (req, res, next) => {
    try {
        const isRiderRoute = String(req.baseUrl || '').toLowerCase().includes('/api/rider');
        const token = isRiderRoute
            ? getBearerTokenFromRequest(req)
            : (getBearerTokenFromRequest(req) || getCookieTokenFromRequest(req));

        if (!token) {
            return res.status(401).json({ message: 'Access token required' });
        }

        const decoded = jwt.verify(token, jwtConfig.secret);
        const payload = typeof decoded === 'string' ? { id: decoded } : decoded;
        const identityId = payload.id || payload.userId;
        const tokenHash = hashToken(token);

        let entity = null;
        let role = payload.role;

        if (identityId) {
            entity = await Rider.findOne({ _id: identityId, 'authTokens.tokenHash': tokenHash }).select('_id role');
            if (entity) role = 'rider';
        }
        if (!entity && identityId) {
            entity = await Admin.findOne({ _id: identityId, 'authTokens.tokenHash': tokenHash }).select('_id role');
            if (entity) role = 'admin';
        }
        if (!entity && identityId) {
            entity = await User.findOne({ _id: identityId, 'authTokens.tokenHash': tokenHash }).select('_id role');
            if (entity) role = entity.role || 'customer';
        }

        if (!entity) {
            return res.status(403).json({ message: 'Session revoked or invalid' });
        }

        req.user = { ...payload, id: String(entity._id), role, token };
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




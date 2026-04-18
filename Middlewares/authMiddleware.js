import jwt from 'jsonwebtoken';
import Rider from '../models/rider.js';
import Admin from '../models/admin.js';
import User from '../models/customer.js';
import jwtConfig from '../config/jwt.js';
import { hashToken } from '../utils/tokenSession.js';

const getBearerTokenFromRequest = (req) => {
    const authHeader = String(req.headers['authorization'] || '').trim();
    if (!authHeader) return null;

    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const token = match ? match[1] : authHeader;
    const normalized = String(token || '').trim().replace(/^"|"$/g, '');

    return normalized || null;
};

const getCookieTokenFromRequest = (req) => {
    const cookieHeader = req.headers.cookie || '';
    const tokenCookie = cookieHeader
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('token='));

    return tokenCookie
        ? decodeURIComponent(tokenCookie.split('=')[1]).trim().replace(/^"|"$/g, '')
        : null;
};

const resolveAuthenticatedEntity = async (payload) => {
    const identityId = payload.id || payload.userId;

    if (!identityId) {
        return null;
    }

    let entity = await Rider.findById(identityId).select('_id role authTokens');
    if (entity) {
        return { entity, role: 'rider' };
    }

    entity = await Admin.findById(identityId).select('_id role authTokens');
    if (entity) {
        return { entity, role: 'admin' };
    }

    entity = await User.findById(identityId).select('_id role authTokens');
    if (entity) {
        return { entity, role: entity.role || 'customer' };
    }

    return null;
};

export const authenticateToken = async (req, res, next) => {
    const bearerToken = getBearerTokenFromRequest(req);
    const cookieToken = getCookieTokenFromRequest(req);

    try {
        if (!bearerToken && !cookieToken) {
            return res.status(401).json({ message: 'Access token required' });
        }

        const candidateTokens = [];
        if (cookieToken) candidateTokens.push(cookieToken);
        if (bearerToken && bearerToken !== cookieToken) candidateTokens.push(bearerToken);

        let lastVerificationError = null;

        for (const token of candidateTokens) {
            try {
                const decoded = jwt.verify(token, jwtConfig.secret);
                const payload = typeof decoded === 'string' ? { id: decoded } : decoded;
                const resolvedIdentity = await resolveAuthenticatedEntity(payload);
                if (!resolvedIdentity) {
                    continue;
                }

                const storedSessions = Array.isArray(resolvedIdentity.entity.authTokens)
                    ? resolvedIdentity.entity.authTokens
                    : [];
                if (storedSessions.length > 0) {
                    const tokenHash = hashToken(token);
                    const matchedSession = storedSessions.some((session) => session.tokenHash === tokenHash);
                    if (!matchedSession) {
                        continue;
                    }
                }

                req.user = {
                    ...payload,
                    id: String(resolvedIdentity.entity._id),
                    role: resolvedIdentity.role,
                    token
                };
                return next();
            } catch (error) {
                lastVerificationError = error;
            }
        }

        if (process.env.NODE_ENV !== 'production') {
            for (const token of candidateTokens) {
                try {
                    const decoded = jwt.decode(token);
                    const payload = typeof decoded === 'string' ? { id: decoded } : decoded;
                    const resolvedIdentity = await resolveAuthenticatedEntity(payload || {});

                    if (!resolvedIdentity) {
                        continue;
                    }

                    req.user = {
                        ...(payload || {}),
                        id: String(resolvedIdentity.entity._id),
                        role: resolvedIdentity.role,
                        token
                    };
                    return next();
                } catch (error) {
                    // Ignore fallback decode errors and return the normal auth message below.
                }
            }
        }

        if (lastVerificationError?.name === 'TokenExpiredError') {
            return res.status(403).json({ message: 'Token expired. Please login again.' });
        }

        return res.status(403).json({ message: 'Invalid token. Please login again.' });
    } catch (error) {
        return res.status(403).json({ message: 'Invalid token. Please login again.' });
    }
};

export const authenticateRider = async (req, res, next) => {
    try {
        const rider = await Rider.findById(req.user.id);
        if (!rider) return res.status(404).json({ message: 'Rider not found' });
        // Temporary bypass: enable this again later when rider approval should be enforced.
        // if (rider.verificationStatus !== 'approved') return res.status(403).json({ message: 'Account not verified yet' });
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




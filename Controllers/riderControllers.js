import Rider from '../models/rider.js';
import Order from '../models/order.js';
import '../models/customer.js';
import OTP from '../models/otp.js';
import generateOTP from '../utils/otpGenerator.js';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import jwtConfig from '../config/jwt.js';
import { v2 as cloudinary } from 'cloudinary';
import { addTokenSession } from '../utils/tokenSession.js';

const setAuthCookie = (res, token) => {
    res.cookie('token', token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 30 * 24 * 60 * 60 * 1000
    });
};
import { getCoordinates, getAddress, getRoadRoute } from '../services/geoLocation.js';

const normalizePhoneNumber = (value) => {
    const digits = String(value || '').replace(/\D/g, '');

    if (digits.length === 12 && digits.startsWith('91')) {
        return digits.slice(-10);
    }

    if (digits.length === 11 && digits.startsWith('0')) {
        return digits.slice(-10);
    }

    return digits;
};

const getPhoneCandidates = (value) => {
    const raw = String(value || '').trim();
    const normalized = normalizePhoneNumber(raw);
    const candidates = new Set();

    if (raw) candidates.add(raw);
    if (normalized) candidates.add(normalized);
    if (normalized.length === 10) {
        candidates.add(`0${normalized}`);
        candidates.add(`91${normalized}`);
        candidates.add(`+91${normalized}`);
    }

    return [...candidates];
};

const shouldExposeOtpForRequest = (req) => {
    const testModeFlag = String(
        req.headers['x-load-test'] ??
        req.query.testMode ??
        req.body?.testMode ??
        process.env.EXPOSE_TEST_OTP ??
        ''
    ).trim().toLowerCase();

    return process.env.NODE_ENV === 'development' || ['1', 'true', 'yes'].includes(testModeFlag);
};

const isExplicitLoadTestRequest = (req) =>
    ['1', 'true', 'yes'].includes(
        String(req.headers['x-load-test'] ?? req.query.testMode ?? req.body?.testMode ?? '')
            .trim()
            .toLowerCase()
    );

// Configure Cloudinary for image storage using environment variables
cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
});

const hasCloudinaryConfig = () =>
    Boolean(
        process.env.CLOUDINARY_CLOUD_NAME &&
        process.env.CLOUDINARY_API_KEY &&
        process.env.CLOUDINARY_API_SECRET
    );

const getUploadedFilesList = (files) => {
    if (!files) return [];
    if (Array.isArray(files)) return files;
    return Object.values(files).flat().filter(Boolean);
};

const ensureCloudinaryConfig = () => {
    if (!hasCloudinaryConfig()) {
        throw new Error('Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.');
    }
};

const sanitizePublicIdSegment = (value, fallback) =>
    String(value || fallback || 'file')
        .trim()
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80) || fallback;

// Helper function to upload an image file to Cloudinary and return the secure URL
const uploadToCloudinary = (file, options = {}) => {
    if (!file?.buffer) return Promise.resolve(undefined);

    ensureCloudinaryConfig();

    const mimetype = String(file.mimetype || '').toLowerCase();
    if (!mimetype.startsWith('image/')) {
        return Promise.reject(new Error(`Only image uploads are allowed. Received ${file.mimetype || 'unknown file type'}.`));
    }

    const folder = options.folder || 'teasntrees/riders';
    const publicIdPrefix = options.publicIdPrefix || 'upload';
    const publicIdBase = sanitizePublicIdSegment(file.originalname, file.fieldname || 'image');
    const public_id = `${publicIdPrefix}-${Date.now()}-${publicIdBase}`;

    return new Promise((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
            {
                folder,
                resource_type: 'image',
                public_id,
                overwrite: false
            },
            (error, result) => {
                if (error) return reject(error);
                if (!result?.secure_url) {
                    return reject(new Error('Cloudinary upload completed without returning a secure URL.'));
                }
                resolve(result.secure_url);
            }
        );

        uploadStream.on('error', reject);
        uploadStream.end(file.buffer);
    });
};

// Helper function to convert degrees to radians
const deg2rad = (deg) => {
    return deg * (Math.PI / 180);
};

// Helper function to calculate distance between two coordinates (Haversine formula)
// Standard implementation based on the Haversine formula for geospatial calculations
const getDistanceFromLatLonInKm = (lat1, lon1, lat2, lon2) => {
    const pLat1 = Number(lat1);
    const pLon1 = Number(lon1);
    const pLat2 = Number(lat2);
    const pLon2 = Number(lon2);

    if (
        !Number.isFinite(pLat1) ||
        !Number.isFinite(pLon1) ||
        !Number.isFinite(pLat2) ||
        !Number.isFinite(pLon2)
    ) {
        return null;
    }

    const R = 6371; // Earth radius in km
    const dLat = deg2rad(pLat2 - pLat1);
    const dLon = deg2rad(pLon2 - pLon1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(deg2rad(pLat1)) *
        Math.cos(deg2rad(pLat2)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
};

// Use a coarse geospatial bucket for admin regional broadcast rooms.
const getRegionKeyFromCoords = (latitude, longitude) => {
    const lat = Number(latitude);
    const lng = Number(longitude);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return null;
    }

    return `${lat.toFixed(2)},${lng.toFixed(2)}`;
};

// Helper to determine image URL (Cloudinary or Local Proxy)
const getImageUrl = (resource, id, type, docType) => {
    if (!resource) return null;
    if (typeof resource === 'string' && resource.startsWith('http')) return resource;
    return type === 'profile' ? `/api/rider/profile/photo/${id}` : (typeof resource === 'string' ? resource : null);
};

// Helper to broadcast online riders list to admins
const broadcastOnlineRiders = async (io) => {
    try {
        const riders = await Rider.find({ isOnline: true })
            .select('name phone Location direction currentLocation isOnline documents');

        const formattedRiders = riders.map(r => ({
            riderId: r._id,
            name: r.name,
            phone: r.phone,
            Location: r.Location,
            direction: r.direction,
            isOnline: r.isOnline,
            vehicleType: r.documents?.vehicleType || 'bike',
            coordinates: r.currentLocation?.coordinates ? {
                latitude: r.currentLocation.coordinates[1],
                longitude: r.currentLocation.coordinates[0]
            } : null
        }));

        const payload = {
            onlineRiderIds: riders.map(r => String(r._id)),
            onlineRidersCount: riders.length,
            riders: formattedRiders,
            updatedAt: new Date().toISOString()
        };

        io.to('admins').emit('online_riders_update', payload);
    } catch (error) {
        console.error('Error broadcasting online riders:', error);
    }
};

/**
 * Registers a new rider.
 * - Validates input fields and email domain.
 * - Uploads profile photo and documents to Cloudinary.
 * - Creates a new Rider record and emits a socket event to admins.
 */
export const registerRider = async (req, res) => {
    try {
        const { name, phone, email, Location, direction, vehicleType, aadharNumber, panNumber, licenseNumberText, RcNumber } = req.body;
        const normalizedAadharNumber = String(aadharNumber || '').trim();
        const normalizedPanNumber = String(panNumber || '').trim();
        const normalizedLicenseNumber = String(licenseNumberText || '').trim();
        const normalizedRcNumber = String(RcNumber || '').trim();

        if (email && !email.endsWith('@gmail.com')) {
            return res.status(400).json({ message: "Only @gmail.com email addresses are allowed" });
        }

        if (!normalizedAadharNumber || !normalizedPanNumber || !normalizedLicenseNumber || !normalizedRcNumber) {
            return res.status(400).json({
                message: "Aadhar number, PAN number, license number, and RC number are required"
            });
        }

        if (phone) {
            const existingRider = await Rider.findOne({ phone });
            if (existingRider) {
                return res.status(409).json({ message: "Rider already exists" });
            }
        }

        // Helper to extract uploaded files safely (handles both array and object formats)
        const getFile = (files, field) => {
            if (!files) return undefined;
            if (Array.isArray(files)) {
                return files.find(f => f.fieldname === field);
            }
            return files[field]?.[0];
        };

        const profilePhotoFile = getFile(req.files, 'profilePhoto');
        const selfiePhotoFile = getFile(req.files, 'selfiePhoto');
        const aadharFile = getFile(req.files, 'Aadhar');
        const panCardFile = getFile(req.files, 'PanCardDetails');
        const licenseFile = getFile(req.files, 'licenseNumber');
        const rcFile = getFile(req.files, 'Rcnumber');

        if (!aadharFile || !panCardFile || !licenseFile || !rcFile) {
            return res.status(400).json({
                message: "Aadhar image, PAN image, license image, and RC image are required"
            });
        }

        const [
            profilePhoto,
            selfiePhoto,
            aadharPhoto,
            panCardPhoto,
            licensePhoto,
            rcPhoto
        ] = await Promise.all([
            profilePhotoFile ? uploadToCloudinary(profilePhotoFile, { folder: 'teasntrees/riders/profile-photos', publicIdPrefix: 'profile-photo' }) : Promise.resolve(undefined),
            selfiePhotoFile ? uploadToCloudinary(selfiePhotoFile, { folder: 'teasntrees/riders/documents/selfies', publicIdPrefix: 'selfie-photo' }) : Promise.resolve(undefined),
            aadharFile ? uploadToCloudinary(aadharFile, { folder: 'teasntrees/riders/documents/aadhar', publicIdPrefix: 'aadhar' }) : Promise.resolve(undefined),
            panCardFile ? uploadToCloudinary(panCardFile, { folder: 'teasntrees/riders/documents/pan', publicIdPrefix: 'pan-card' }) : Promise.resolve(undefined),
            licenseFile ? uploadToCloudinary(licenseFile, { folder: 'teasntrees/riders/documents/license', publicIdPrefix: 'license' }) : Promise.resolve(undefined),
            rcFile ? uploadToCloudinary(rcFile, { folder: 'teasntrees/riders/documents/rc', publicIdPrefix: 'rc' }) : Promise.resolve(undefined)
        ]);

        const documents = {
            selfiePhoto,
            Aadhar: aadharPhoto,
            aadharNumber: normalizedAadharNumber,
            PanCardDetails: panCardPhoto,
            panNumber: normalizedPanNumber,
            licenseNumber: licensePhoto,
            licenseNumberText: normalizedLicenseNumber,
            Rcnumber: rcPhoto,
            rcNumber: normalizedRcNumber,
            vehicleType
        };

        const rider = await Rider.create({ name, phone, email, Location, direction, profilePhoto, documents });

        // Emit real-time event for admin dashboard
        if (req.io) {
            req.io.emit('new_rider_registered', { riderId: rider._id, name: rider.name });
        }

        const token = jwt.sign({ id: String(rider._id), role: 'rider' }, jwtConfig.secret, {
            expiresIn: jwtConfig.expiresIn,
            algorithm: jwtConfig.algorithm
        });
        addTokenSession(rider, token, 1);
        await rider.save();
        setAuthCookie(res, token);

        res.status(201).json({
            success: true,
            message: "Rider registered successfully",
            token,
            rider: { id: rider._id, name: rider.name, phone: rider.phone, role: rider.role }
        });

    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Handles Rider Login.
 * - Action 'send_otp': Generates a mock OTP and logs it to the console (for dev/demo).
 * - Action 'login': Verifies the OTP and issues a JWT token.
 */
export const loginRider = async (req, res) => {
    try {
        const { phone, otp, action } = req.body;
        const phoneCandidates = getPhoneCandidates(phone);
        const normalizedPhone = normalizePhoneNumber(phone);
        const isLoadTestRequest = isExplicitLoadTestRequest(req);

        if (isLoadTestRequest && action === 'send_otp') {
            if (!normalizedPhone) {
                return res.status(400).json({ message: "Phone number required" });
            }

            const generatedOtp = generateOTP();
            await OTP.updateOne(
                { mobile: normalizedPhone },
                {
                    $set: {
                        otp: generatedOtp,
                        verified: false,
                        createdAt: new Date()
                    }
                },
                { upsert: true }
            );

            return res.json({
                success: true,
                message: "OTP generated for load test",
                otp: generatedOtp
            });
        }

        if (isLoadTestRequest && otp) {
            if (!normalizedPhone) {
                return res.status(400).json({ message: "Phone number required" });
            }

            const storedOtp = await OTP.findOne({
                mobile: { $in: phoneCandidates },
                otp
            }).select('_id mobile otp createdAt');

            if (!storedOtp || (Date.now() - new Date(storedOtp.createdAt).getTime()) > (10 * 60 * 1000)) {
                return res.status(400).json({ message: "Invalid or expired OTP" });
            }

            await OTP.deleteOne({ _id: storedOtp._id });

            const rider = await Rider.findOne({ phone: { $in: phoneCandidates } });
            if (!rider) {
                return res.status(404).json({
                    success: false,
                    message: "Load test rider not found"
                });
            }

            const token = jwt.sign({ id: String(rider._id), role: 'rider', phone: normalizedPhone, isLoadTest: true }, jwtConfig.secret, {
                expiresIn: jwtConfig.expiresIn,
                algorithm: jwtConfig.algorithm
            });
            addTokenSession(rider, token, 1);
            await rider.save();
            setAuthCookie(res, token);

            return res.json({
                success: true,
                message: "Login successful",
                token,
                rider: {
                    id: rider._id,
                    name: rider.name,
                    phone: rider.phone,
                    isOnline: rider.isOnline,
                    verificationStatus: rider.verificationStatus,
                    vehicleType: rider.documents?.vehicleType || 'bike',
                    role: rider.role,
                    documents: rider.documents || {}
                }
            });
        }

        // 1. Handle Send OTP Request
        if (action === 'send_otp') {
            if (!normalizedPhone) {
                console.warn(`[send_otp] status=400 reason=missing_phone`);
                return res.status(400).json({ message: "Phone number required" });
            }

            const rider = await Rider.findOne({ phone: { $in: phoneCandidates } }).select('_id phone');
            if (!rider) {
                console.warn(`[send_otp] status=404 phone=${normalizedPhone} reason=rider_not_found`);
                return res.status(404).json({ message: "Rider not found" });
            }

            const generatedOtp = generateOTP();
            await OTP.updateOne(
                { mobile: rider.phone },
                {
                    $set: {
                        otp: generatedOtp,
                        verified: false,
                        createdAt: new Date()
                    }
                },
                { upsert: true }
            );

            console.log(`--------------------------------`);
            console.log(`🔐 LOGIN OTP for ${phone}: ${generatedOtp}`);
            console.log(`⏳ Expires in: 10 minutes`);
            console.log(`--------------------------------`);

            return res.json({
                success: true,
                message: "OTP sent to console",
                otp: shouldExposeOtpForRequest(req) ? generatedOtp : undefined
            });
        }

        let rider;

        // 2. Handle Login with OTP
        if (otp) {
            if (!normalizedPhone) return res.status(400).json({ message: "Phone number required" });

            // Find OTP in dedicated collection
            const otpDoc = await OTP.findOne({ mobile: { $in: phoneCandidates }, otp }).select('_id mobile');
            if (!otpDoc) return res.status(400).json({ message: "Invalid or expired OTP" });

            rider = await Rider.findOne({ phone: otpDoc.mobile }).select(
                '_id name phone email Location direction isOnline verificationStatus role authTokens'
            );
            if (!rider) {
                return res.status(404).json({ message: "Rider not found" });
            }

            await OTP.deleteOne({ _id: otpDoc._id });
        }
        else {
            return res.status(400).json({ message: "Phone and OTP required" });
        }

        const token = jwt.sign({ id: String(rider._id), role: 'rider' }, jwtConfig.secret, {
            expiresIn: jwtConfig.expiresIn,
            algorithm: jwtConfig.algorithm
        });

        addTokenSession(rider, token, 1);
        await rider.save();

        setAuthCookie(res, token);

        // No online-state broadcast on login; status is explicit only.

        res.json({
            success: true,
            message: "Login successful",
            token,
            rider: {
                id: rider._id,
                name: rider.name,
                phone: rider.phone,
                email: rider.email,
                Location: rider.Location,
                direction: rider.direction,
                isOnline: rider.isOnline,
                verificationStatus: rider.verificationStatus,
                role: rider.role
            }
        });

    } catch (error) {
        if (req.body?.action === 'send_otp') {
            console.error(`[send_otp] status=500 phone=${req.body?.phone || 'UNKNOWN'} error=${error.message}`);
        } else if (req.body?.otp) {
            console.error(`[login_otp] status=500 phone=${req.body?.phone || 'UNKNOWN'} error=${error.message}`);
        }
        res.status(500).json({ message: error.message });
    }
};

/**
 * Updates the rider's profile information (Name, Email, Location, etc.).
 */
export const updateRiderProfile = async (req, res) => {
    try {
        const { name, email, Location, direction } = req.body;
        const riderId = req.user.id;

        const updateData = {};
        if (name) updateData.name = name;
        if (email) updateData.email = email;
        if (Location) updateData.Location = Location;
        if (direction) updateData.direction = direction;

        const rider = await Rider.findByIdAndUpdate(riderId, updateData, { new: true }).select('_id');

        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

        const updated = {};
        if (name) updated.name = name;
        if (email) updated.email = email;
        if (Location) updated.Location = Location;
        if (direction) updated.direction = direction;

        res.json({
            success: true,
            message: "Profile updated successfully",
            riderId: rider._id,
            updated
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// =========================
// TOGGLE AVAILABILITY
// PUT /api/rider/availability
// =========================
/**
 * Legacy endpoint kept for compatibility: toggles rider online status.
 */
export const updateAvailability = async (req, res) => {
    try {
        const { Location, direction, isOnline, status } = req.body;

        // Ensure we have the rider document (handle both req.rider and req.user.id cases)
        let rider = req.rider;
        if (!rider && req.user && req.user.id) {
            rider = await Rider.findById(req.user.id);
        }

        if (!rider) return res.status(404).json({ message: "Rider not found" });

        if (typeof isOnline === 'boolean') {
            rider.isOnline = isOnline;
        } else if (typeof status === 'boolean') {
            rider.isOnline = status;
        } else {
            rider.isOnline = !rider.isOnline;
        }
        rider.lastOnlineAt = rider.isOnline ? new Date() : null;

        // Update location and direction if provided (useful when going online)
        if (Location) rider.Location = Location;
        if (direction) rider.direction = direction;

        await rider.save();

        // Emit status update to notify admin dashboard in real-time
        if (req.io) {
            req.io.emit('rider_status_update', { riderId: rider._id, isOnline: rider.isOnline });
            broadcastOnlineRiders(req.io).catch((error) => {
                console.error('Error broadcasting online riders after toggle:', error.message);
            });
        }

        // Emit location update to admins when rider becomes available
        if (req.io && rider.isOnline && rider.currentLocation?.coordinates) {
            req.io.to('admins').emit('rider_location_update', {
                riderId: rider._id,
                name: rider.name,
                phone: rider.phone,
                Location: rider.Location,
                direction: rider.direction,
                vehicleType: rider.documents?.vehicleType,
                coordinates: {
                    latitude: rider.currentLocation.coordinates[1],
                    longitude: rider.currentLocation.coordinates[0]
                }
            });
        }

        res.json({
            success: true,
            message: rider.isOnline ? "You are now Online" : "You are now Offline",
            isOnline: rider.isOnline,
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
/**
 * Explicitly sets the authenticated rider's online status.
 * SECURITY: Only the authenticated rider can change their own status.
 * This action requires a valid JWT token and verified rider account.
 * No one else can change a rider's status without their authentication.
 * Emits a socket event to update the admin dashboard in real-time.
 */
export const toggleOnlineStatus = async (req, res) => {
    try {
        // ✅ AUTHENTICATION: Ensure only authenticated rider can access this endpoint
        // req.rider is set by authenticateRider middleware after JWT verification
        if (!req.rider) {
            return res.status(401).json({ message: "Unauthorized: Not authenticated as a rider" });
        }

        // ✅ AUTHORIZATION: Ensure rider can only change their own status
        const authenticatedRiderId = String(req.rider._id);
        const riderId = authenticatedRiderId;

        const { status } = req.body; // true / false
        let normalizedStatus;
        if (typeof status === 'boolean') {
            normalizedStatus = status;
        } else if (typeof status === 'string') {
            const parsed = status.trim().toLowerCase();
            if (parsed === 'true') normalizedStatus = true;
            else if (parsed === 'false') normalizedStatus = false;
        }

        if (typeof normalizedStatus !== 'boolean') {
            return res.status(400).json({ message: "status must be boolean true/false" });
        }

        // ✅ SECURITY LOG: Log the status change for audit trail
        // Status update is persisted and emitted via socket events (no terminal log).

        const rider = await Rider.findByIdAndUpdate(
            riderId,
            {
                isOnline: normalizedStatus,
                lastOnlineAt: normalizedStatus ? new Date() : null
            },
            { new: true }
        );

        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

        // Emit real-time status update
        if (req.io) {
            req.io.emit('rider_status_update', { riderId: rider._id, isOnline: rider.isOnline });
            broadcastOnlineRiders(req.io).catch((error) => {
                console.error('Error broadcasting online riders after toggle:', error.message);
            });

            // Ensure visibility on admin map immediately upon going online
            if (rider.isOnline && rider.currentLocation?.coordinates) {
                req.io.to('admins').emit('rider_location_update', {
                    riderId: rider._id,
                    name: rider.name,
                    phone: rider.phone,
                    Location: rider.Location,
                    direction: rider.direction,
                    vehicleType: rider.documents?.vehicleType,
                    coordinates: {
                        latitude: rider.currentLocation.coordinates[1],
                        longitude: rider.currentLocation.coordinates[0]
                    }
                });
            }
        }

        res.json({
            success: true,
            message: normalizedStatus ? "You are ONLINE 🟢" : "You are OFFLINE 🔴",
            isOnline: rider.isOnline
        });

    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

// =========================
// UPDATE RIDER LOCATION (For Map Tracking)
// PUT /api/rider/location
// =========================
/**
 * Updates the rider's current geographical location.
 */
export const updateLocation = async (req, res) => {
    try {
        const { Location, direction, latitude, longitude } = req.body;
        const riderId = req.user.id;

        const riderStatus = await Rider.findById(riderId).select('isOnline');
        if (!riderStatus) {
            return res.status(404).json({ message: "Rider not found" });
        }
        if (!riderStatus.isOnline) {
            return res.status(403).json({ message: "Go online to update location" });
        }

        const updateData = {};
        if (Location) updateData.Location = Location;
        if (direction) updateData.direction = direction;
        if (
            Number.isFinite(Number(latitude)) &&
            Number.isFinite(Number(longitude))
        ) {
            updateData.currentLocation = {
                type: 'Point',
                coordinates: [Number(longitude), Number(latitude)]
            };
        }

        const rider = await Rider.findByIdAndUpdate(riderId, updateData, { new: true });

        // Find active order to link tracking info (Rider + Customer + Order)
        const activeOrder = await Order.findOne({
            rider: rider._id,
            status: { $in: ['accepted', 'picked_up', 'on_the_way'] }
        }).select('_id customer status');

        // Emit real-time location update for tracking
        if (req.io && rider.isOnline) {
            const payload = {
                riderId: rider._id,
                name: rider.name,
                phone: rider.phone,
                Location: rider.Location,
                direction: rider.direction,
                isOnline: rider.isOnline,
                vehicleType: rider.documents?.vehicleType,
                coordinates: rider.currentLocation?.coordinates
                    ? { latitude: rider.currentLocation.coordinates[1], longitude: rider.currentLocation.coordinates[0] }
                    : null,
                orderId: activeOrder ? activeOrder._id : null,
                customerId: activeOrder ? activeOrder.customer : null
            };

            const coords = payload.coordinates || {};
            const regionKey = getRegionKeyFromCoords(coords.latitude, coords.longitude);

            // Always emit to global admins room to ensure visibility
            req.io.to('admins').emit('rider_location_update', payload);

            if (regionKey) {
                req.io.to(`admins_region:${regionKey}`).emit('rider_location_update', payload);
            }
        }

        res.json({
            success: true,
            message: "Location updated",
            Location: rider.Location
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Reverse geocodes lat/lng for rider map display.
 */
export const reverseGeocode = async (req, res) => {
    try {
        const latitude = Number(req.query.lat);
        const longitude = Number(req.query.lng);

        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
            return res.status(400).json({ message: 'Valid lat/lng are required' });
        }

        const address = await getAddress(latitude, longitude);
        res.json({ success: true, address: address || null });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Forward geocodes an address for rider route plotting.
 */
export const geocodeAddress = async (req, res) => {
    try {
        const address = String(req.query.address || '').trim();
        if (!address) {
            return res.status(400).json({ message: 'Address is required' });
        }

        const coordinates = await getCoordinates(address);
        res.json({ success: true, coordinates: coordinates || null });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Fetches a drivable route between pickup/drop coordinates.
 */
export const getRoute = async (req, res) => {
    try {
        const pickupLat = Number(req.query.pickupLat);
        const pickupLng = Number(req.query.pickupLng);
        const dropLat = Number(req.query.dropLat);
        const dropLng = Number(req.query.dropLng);

        if (
            !Number.isFinite(pickupLat) ||
            !Number.isFinite(pickupLng) ||
            !Number.isFinite(dropLat) ||
            !Number.isFinite(dropLng)
        ) {
            return res.status(400).json({ message: 'Valid pickup/drop coordinates are required' });
        }

        const route = await getRoadRoute(
            { lat: pickupLat, lng: pickupLng },
            { lat: dropLat, lng: dropLng }
        );

        // Do not fail delivery UX when OSRM is unavailable; provide a safe fallback route.
        if (!route?.geometry?.coordinates?.length) {
            const distanceKm = getDistanceFromLatLonInKm(pickupLat, pickupLng, dropLat, dropLng);
            const distanceMeters = Number.isFinite(distanceKm) ? Math.max(0, Math.round(distanceKm * 1000)) : 0;
            const fallbackDurationSeconds = distanceMeters > 0 ? Math.max(60, Math.round(distanceMeters / 8.33)) : 60;
            return res.json({
                success: true,
                route: {
                    distance: distanceMeters,
                    duration: fallbackDurationSeconds,
                    geometry: {
                        type: 'LineString',
                        coordinates: [
                            [pickupLng, pickupLat],
                            [dropLng, dropLat]
                        ]
                    },
                    isFallback: true
                }
            });
        }

        res.json({ success: true, route });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// =========================
// DELETE RIDER ACCOUNT
// DELETE /api/rider/delete
// =========================
/**
 * Permanently deletes the rider's account.
 */
export const deleteRiderAccount = async (req, res) => {
    try {
        const rider = await Rider.findByIdAndDelete(req.user.id);

        if (!rider) {
            return res.status(404).json({ message: "Rider not found" });
        }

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
/**
 * Fetches all orders assigned to the logged-in rider.
 */
export const getMyOrders = async (req, res) => {
    try {
        const riderId = req.rider ? req.rider._id : req.user.id;
        const orders = await Order.find({
            rider: riderId
        }).sort({ createdAt: -1 });

        // Get rider's current location for distance calc
        let riderLocation = req.rider?.currentLocation?.coordinates
            ? { latitude: req.rider.currentLocation.coordinates[1], longitude: req.rider.currentLocation.coordinates[0] }
            : null;
        if (!riderLocation) {
            const rider = await Rider.findById(riderId).select('currentLocation');
            if (rider?.currentLocation?.coordinates?.length === 2) {
                riderLocation = {
                    latitude: rider.currentLocation.coordinates[1],
                    longitude: rider.currentLocation.coordinates[0]
                };
            }
        }

        const ordersWithDetails = orders.map(order => {
            const orderObj = order.toObject();

            // Determine target location based on status
            let targetLocation = null;
            if (order.status === 'accepted') {
                targetLocation = order.pickupCoordinates;
            } else if (['picked_up', 'on_the_way'].includes(order.status)) {
                targetLocation = order.dropCoordinates;
            }

            // Calculate distance if coordinates exist
            if (riderLocation?.latitude && riderLocation?.longitude &&
                targetLocation?.latitude && targetLocation?.longitude) {
                orderObj.distanceToTarget = getDistanceFromLatLonInKm(
                    riderLocation.latitude, riderLocation.longitude,
                    targetLocation.latitude, targetLocation.longitude
                );
            }
            return orderObj;
        });

        const completedOrders = ordersWithDetails.filter((order) => order.status === 'delivered').length;
        const activeOrders = ordersWithDetails.filter((order) => ['accepted', 'picked_up', 'on_the_way'].includes(order.status)).length;

        res.json({
            success: true,
            count: ordersWithDetails.length,
            completedOrders,
            activeOrders,
            orders: ordersWithDetails
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
// =========================
// GET AVAILABLE ORDERS
// GET /api/rider/available-orders
// =========================
/**
 * Fetches all pending orders that have not yet been assigned to a rider.
 */
export const getAvailableOrders = async (req, res) => {
    try {
        const riderId = req.rider?._id || req.user?.id;
        // Find orders that are pending and have no rider assigned
        const orders = await Order.find({
            status: "pending",
            $or: [
                { rider: null },
                { rider: riderId }
            ],
            ...(riderId ? { rejectedBy: { $ne: riderId } } : {})
        })
            .sort({ createdAt: 1 }); // Oldest first

        // Calculate distance if rider location is available
        let riderLocation = req.rider?.currentLocation?.coordinates
            ? { latitude: req.rider.currentLocation.coordinates[1], longitude: req.rider.currentLocation.coordinates[0] }
            : null;
        if (!riderLocation && req.user?.id) {
            const rider = await Rider.findById(req.user.id).select('currentLocation');
            if (rider?.currentLocation?.coordinates?.length === 2) {
                riderLocation = {
                    latitude: rider.currentLocation.coordinates[1],
                    longitude: rider.currentLocation.coordinates[0]
                };
            }
        }

        const ordersWithDistance = orders.map(order => {
            const orderObj = order.toObject();
            if (riderLocation?.latitude && riderLocation?.longitude &&
                orderObj.pickupCoordinates?.latitude && orderObj.pickupCoordinates?.longitude) {
                orderObj.distance = getDistanceFromLatLonInKm(
                    riderLocation.latitude,
                    riderLocation.longitude,
                    orderObj.pickupCoordinates.latitude,
                    orderObj.pickupCoordinates.longitude
                );
            }
            return orderObj;
        });

        // Sort by distance (nearest first)
        ordersWithDistance.sort((a, b) => {
            return (a.distance || Infinity) - (b.distance || Infinity);
        });

        res.json({
            success: true,
            count: ordersWithDistance.length,
            orders: ordersWithDistance
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// =========================
// GET CURRENT ORDER
// GET /api/rider/current-order
// =========================
/**
 * Returns the rider's current active order with next-stop location hints.
 */
export const getCurrentOrder = async (req, res) => {
    try {
        const riderId = req.rider ? req.rider._id : req.user.id;
        const order = await Order.findOne({
            rider: riderId,
            status: { $in: ['accepted', 'picked_up', 'on_the_way'] }
        }).sort({ acceptedAt: -1, createdAt: -1 });

        if (!order) {
            return res.json({ success: true, currentOrder: null });
        }

        const normalizedStatus = String(order.status || '').toLowerCase();
        const nextStop = normalizedStatus === 'accepted'
            ? {
                type: 'pickup',
                location: order.pickupLocation || null,
                coordinates: order.pickupCoordinates || null
            }
            : {
                type: 'drop',
                location: order.dropLocation || null,
                coordinates: order.dropCoordinates || null
            };

        return res.json({
            success: true,
            currentOrder: {
                ...order.toObject(),
                nextStop
            }
        });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// =========================
// CHECK ORDER CLAIMABILITY
// GET /api/rider/orders/:orderId/claimable
// =========================
/**
 * Checks whether a pending order is still claimable by the logged-in rider.
 */
export const isOrderClaimable = async (req, res) => {
    try {
        const riderId = req.rider?._id || req.user?.id;
        const { orderId } = req.params;

        if (!orderId) {
            return res.status(400).json({ success: false, message: 'orderId required' });
        }

        const order = await Order.findOne({
            _id: orderId,
            status: 'pending',
            $or: [
                { rider: null },
                ...(riderId ? [{ rider: riderId }] : [])
            ],
            ...(riderId ? { rejectedBy: { $ne: riderId } } : {})
        }).select('_id');

        return res.json({
            success: true,
            orderId,
            claimable: Boolean(order)
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
// =========================
// ACCEPT ORDER
// PUT /api/rider/accept/:orderId
// =========================
/**
 * Allows a rider to accept a pending order.
 * - Checks if the rider already has an active order.
 */
export const acceptOrder = async (req, res) => {
    const { orderId } = req.params;
    let session = null;
    try {
        const acceptedAt = new Date();
        let order = null;

        session = await mongoose.startSession();
        await session.withTransaction(async () => {
            // Check if rider already has an active order in the same transaction.
            const activeOrder = await Order.findOne({
                rider: req.rider._id,
                status: { $in: ['accepted', 'picked_up', 'on_the_way'] }
            }).session(session);

            if (activeOrder) {
                const err = new Error("You already have an active order. Complete it first.");
                err.status = 400;
                throw err;
            }

            // Atomic claim to prevent two riders accepting the same order at the same time.
            order = await Order.findOneAndUpdate(
                {
                    _id: orderId,
                    status: "pending",
                    $or: [
                        { rider: null },
                        { rider: req.rider._id }
                    ],
                    rejectedBy: { $ne: req.rider._id }
                },
                {
                    $set: {
                        rider: req.rider._id,
                        status: "accepted",
                        orderState: "PICKUP_IN_PROGRESS",
                        acceptedAt
                    },
                    $push: {
                        history: {
                            status: 'accepted',
                            timestamp: acceptedAt,
                            updatedBy: req.rider._id,
                            updatedByModel: 'Rider'
                        }
                    }
                },
                { new: true, session }
            );

            if (!order) {
                const err = new Error("Order already accepted by another rider.");
                err.status = 409;
                throw err;
            }
        });

        // Emit status update
        if (req.io) {
            req.io.to(`rider:${String(req.rider._id)}`).emit('order_accept_result', {
                orderId: order._id,
                orderCode: order.orderId,
                riderId: req.rider._id,
                status: 'accepted',
                message: 'Order accepted successfully'
            });
            req.io.emit('order_status_update', { orderId: order._id, status: order.status, riderId: req.rider._id });
            req.io.emit('order_taken', {
                orderId: order._id,
                orderCode: order.orderId,
                riderId: req.rider._id,
                riderName: req.rider.name
            });
            req.io.emit('order_response', {
                action: 'accepted',
                orderId: order._id,
                orderCode: order.orderId,
                riderId: req.rider._id,
                riderName: req.rider.name,
                status: order.status
            });
        }

        res.json({
            success: true,
            message: "Order accepted successfully",
            order
        });
    } catch (error) {
        const status = Number(error?.status) || 500;
        if (req.io && (status === 400 || status === 409)) {
            req.io.to(`rider:${String(req.rider._id)}`).emit('order_accept_result', {
                orderId,
                riderId: req.rider._id,
                status: 'failed',
                code: status,
                message: error.message
            });
        }
        res.status(status).json({ message: error.message });
    } finally {
        if (session) {
            session.endSession();
        }
    }
};
// =========================
// REJECT ORDER
// PUT /api/rider/reject/:orderId
// =========================
/**
 * Lets a rider reject a new order notification.
 * Rejected order stays pending for other riders.
 */
export const rejectOrder = async (req, res) => {
    try {
        const { orderId } = req.params;

        const order = await Order.findOne({
            _id: orderId,
            status: "pending",
            $or: [
                { rider: null },
                { rider: req.rider._id }
            ]
        });

        if (!order) {
            return res.status(404).json({ message: "Order not available" });
        }

        order.rejectedBy = order.rejectedBy || [];
        const alreadyRejected = order.rejectedBy.some(
            (id) => String(id) === String(req.rider._id)
        );
        if (!alreadyRejected) {
            order.rejectedBy.push(req.rider._id);
        }

        // If the order was specifically assigned to this rider, release it back to the pool
        if (order.rider && String(order.rider) === String(req.rider._id)) {
            order.rider = null;
            order.orderState = 'PENDING';
        }

        order.history = order.history || [];
        order.history.push({
            status: 'rejected_by_rider',
            timestamp: new Date(),
            updatedBy: req.rider._id,
            updatedByModel: 'Rider'
        });

        await order.save();

        if (req.io) {
            req.io.emit('order_response', {
                action: 'rejected',
                orderId: order._id,
                orderCode: order.orderId,
                riderId: req.rider._id,
                riderName: req.rider.name,
                status: order.status
            });
        }

        res.json({
            success: true,
            message: "Order rejected successfully"
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
// =========================
// PICK UP ORDER
// PUT /api/rider/pickup/:orderId
// =========================
/**
 * Updates order status to 'picked_up' when the rider collects the items.
 */
export const pickUpOrder = async (req, res) => {
    try {
        const { orderId } = req.params;

        const order = await Order.findOne({ _id: orderId, rider: req.rider._id });
        if (!order) {
            return res.status(404).json({ message: "Order not found or not assigned to you" });
        }

        if (order.status !== "accepted") {
            return res.status(400).json({ message: "Only accepted orders can be picked up" });
        }

        order.status = "picked_up";
        order.orderState = "PICKED_UP";
        order.pickedUpAt = new Date();

        // Add to history
        order.history = order.history || [];
        order.history.push({
            status: 'picked_up',
            timestamp: order.pickedUpAt,
            updatedBy: req.rider._id,
            updatedByModel: 'Rider'
        });
        await order.save();

        // Emit status update
        if (req.io) {
            req.io.emit('order_status_update', { orderId: order._id, status: order.status });
        }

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
/**
 * Updates order status to 'on_the_way' when the rider starts the journey to the customer.
 */
export const startDelivery = async (req, res) => {
    try {
        const { orderId } = req.params;

        const order = await Order.findOne({ _id: orderId, rider: req.rider._id });
        if (!order) {
            return res.status(404).json({ message: "Order not found or not assigned to you" });
        }

        if (order.status !== "picked_up") {
            return res.status(400).json({ message: "Order must be picked up before starting delivery" });
        }

        order.status = "on_the_way";
        order.orderState = "DELIVERY_IN_PROGRESS";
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

        // Emit status update
        if (req.io) {
            req.io.emit('order_status_update', { orderId: order._id, status: order.status });
        }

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
// COMPLETE DELIVERY
// POST /api/rider/complete/:orderId
// =========================
/**
 * Completes the delivery for rider-assigned order without OTP verification.
 */
export const verifyOTPAndDeliver = async (req, res) => {
    try {
        const { orderId } = req.params;

        const order = await Order.findOne({ _id: orderId, rider: req.rider._id });
        if (!order) {
            return res.status(404).json({ message: "Order not found or not assigned to you" });
        }

        if (order.status !== "on_the_way") {
            return res.status(400).json({ message: "Order is not out for delivery" });
        }

        order.status = "delivered";
        order.orderState = "DELIVERED";
        order.deliveredAt = new Date();

        // Add to history
        order.history = order.history || [];
        order.history.push({
            status: 'delivered',
            timestamp: order.deliveredAt,
            updatedBy: req.rider._id,
            updatedByModel: 'Rider'
        });
        await order.save();

        await Rider.findByIdAndUpdate(req.rider._id, { $inc: { totalDeliveries: 1 } });

        // Emit status update
        if (req.io) {
            req.io.emit('order_status_update', { orderId: order._id, status: order.status });
        }

        res.json({
            success: true,
            message: "Order delivered successfully",
            order
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Fetches the full profile of the logged-in rider, including document URLs.
 */
export const getRiderProfile = async (req, res) => {
    try {
        // Keep the initial dashboard payload lightweight.
        const rider = await Rider.findById(req.user.id).select(
            'name phone email Location direction verificationStatus isOnline totalDeliveries createdAt profilePhoto role documents.vehicleType'
        );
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
                isOnline: rider.isOnline,
                totalDeliveries: rider.totalDeliveries,
                createdAt: rider.createdAt,
                profilePhoto: getImageUrl(rider.profilePhoto, rider._id, 'profile'),
                vehicleType: rider.documents?.vehicleType || 'Not specified',
                role: rider.role
            }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Uploads and updates the rider's profile photo.
 */
export const uploadProfilePhoto = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ message: "No file uploaded" });
        }

        const profilePhotoUrl = await uploadToCloudinary(req.file, {
            folder: 'teasntrees/riders/profile-photos',
            publicIdPrefix: 'profile-photo'
        });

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

/**
 * Serves the rider's profile photo (redirects to Cloudinary or serves binary).
 */
export const getProfilePhoto = async (req, res) => {
    try {
        const rider = await Rider.findById(req.params.id).select('profilePhoto');
        if (!rider || !rider.profilePhoto) {
            return res.status(404).json({ message: "Profile photo not found" });
        }

        if (rider.profilePhoto && typeof rider.profilePhoto === 'string' && rider.profilePhoto.startsWith('http')) {
            return res.redirect(rider.profilePhoto);
        }

        let imageBuffer = rider.profilePhoto;
        let contentType = 'image/jpeg';

        // Handle Base64 strings
        if (typeof rider.profilePhoto === 'string') {
            if (rider.profilePhoto.startsWith('data:')) {
                const matches = rider.profilePhoto.match(/^data:(.+);base64,(.+)$/);
                if (matches) {
                    contentType = matches[1];
                    imageBuffer = Buffer.from(matches[2], 'base64');
                }
            } else {
                imageBuffer = Buffer.from(rider.profilePhoto, 'base64');
            }
        }

        res.set('Content-Type', contentType);
        res.send(imageBuffer);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Uploads multiple documents for the rider.
 */
export const uploadRiderDocuments = async (req, res) => {
    try {
        const riderId = req.user.id;
        const updateData = {};
        const uploadedFiles = getUploadedFilesList(req.files);

        for (const file of uploadedFiles) {
            let uploadOptions = null;

            if (file.fieldname === 'selfiePhoto') {
                uploadOptions = { folder: 'teasntrees/riders/documents/selfies', publicIdPrefix: 'selfie-photo' };
            } else if (file.fieldname === 'Aadhar') {
                uploadOptions = { folder: 'teasntrees/riders/documents/aadhar', publicIdPrefix: 'aadhar' };
            } else if (file.fieldname === 'PanCardDetails') {
                uploadOptions = { folder: 'teasntrees/riders/documents/pan', publicIdPrefix: 'pan-card' };
            } else if (file.fieldname === 'licenseNumber') {
                uploadOptions = { folder: 'teasntrees/riders/documents/license', publicIdPrefix: 'license' };
            } else if (file.fieldname === 'Rcnumber') {
                uploadOptions = { folder: 'teasntrees/riders/documents/rc', publicIdPrefix: 'rc' };
            }

            if (!uploadOptions) {
                continue;
            }

            const url = await uploadToCloudinary(file, uploadOptions);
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
            return res.status(400).json({ success: false, message: "No documents provided" });
        }

        const rider = await Rider.findByIdAndUpdate(
            riderId,
            { $set: updateData },
            { new: true }
        );

        if (!rider) {
            return res.status(404).json({ success: false, message: "Rider not found" });
        }

        // Emit real-time location update for tracking
        if (req.io) {
            const payload = {
                riderId: rider._id,
                name: rider.name,
                phone: rider.phone,
                Location: rider.Location,
                direction: rider.direction,
                vehicleType: rider.documents?.vehicleType,
                coordinates: rider.currentLocation?.coordinates ? { latitude: rider.currentLocation.coordinates[1], longitude: rider.currentLocation.coordinates[0] } : null
            };
            const coords = payload.coordinates || {};
            const regionKey = getRegionKeyFromCoords(coords.latitude, coords.longitude);

            // Always emit to global admins room to ensure visibility
            req.io.to('admins').emit('rider_location_update', payload);

            if (regionKey) {
                req.io.to(`admins_region:${regionKey}`).emit('rider_location_update', payload);
            }
        }

        res.json({
            success: true,
            message: "Documents uploaded successfully"
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

/**
 * Calculates and returns statistics for the rider dashboard (earnings, order counts).
 */
export const getDashboardStats = async (req, res) => {
    try {
        const riderId = req.user.id;

        // Fetch rider details for dashboard display
        const rider = await Rider.findById(riderId).select('Location direction isOnline');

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

/**
 * Calculates detailed earnings information, including commission and transaction history.
 */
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

/**
 * Returns the status of rider documents (uploaded/not uploaded) and their details.
 */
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


/**
 * Mark rider as online and broadcast their status via Socket.IO
 */
export const riderOnline = async (req, res) => {
    try {
        let riderId;
        if (req.rider) {
            riderId = req.rider._id;
        } else if (req.user && req.user.id) {
            riderId = req.user.id;
        } else {
            return res.status(401).json({ message: "Unauthorized" });
        }

        const { latitude, longitude } = req.body;

        // Update rider status to online
        const rider = await Rider.findByIdAndUpdate(
            riderId,
            {
                isOnline: true,
                lastOnlineAt: new Date(),
                ...(latitude && longitude && {
                    currentLocation: {
                        type: "Point",
                        coordinates: [longitude, latitude]
                    }
                })
            },
            { new: true }
        );

        // Broadcast rider coming online via Socket.IO
        if (req.io) {
            const coords = latitude && longitude
                ? { latitude, longitude }
                : (rider.currentLocation?.coordinates ? { longitude: rider.currentLocation.coordinates[0], latitude: rider.currentLocation.coordinates[1] } : null);

            const normalizedCoords = coords ? {
                latitude: coords.latitude ?? coords.lat,
                longitude: coords.longitude ?? coords.lng
            } : null;

            req.io.emit('rider_status_update', { riderId: rider._id, isOnline: true });
            await broadcastOnlineRiders(req.io);
            req.io.emit('rider_online', {
                riderId: rider._id,
                name: rider.name,
                phone: rider.phone,
                location: rider.Location,
                coordinates: normalizedCoords,
                vehicleType: rider.documents?.vehicleType,
                timestamp: new Date(),
                message: `${rider.name} is now online 🟢`
            });

            // Also emit location update to ensure they appear on the map immediately
            if (normalizedCoords) {
                req.io.to('admins').emit('rider_location_update', {
                    riderId: rider._id,
                    name: rider.name,
                    phone: rider.phone,
                    Location: rider.Location,
                    direction: rider.direction,
                    vehicleType: rider.documents?.vehicleType,
                    coordinates: normalizedCoords
                });
            }
        }

        res.json({
            success: true,
            message: `${rider.name} is ONLINE 🟢`,
            rider: {
                id: rider._id,
                name: rider.name,
                phone: rider.phone,
                isOnline: rider.isOnline,
                location: rider.Location,
                lastOnlineAt: rider.lastOnlineAt
            }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Mark rider as offline and broadcast their status via Socket.IO
 */
export const riderOffline = async (req, res) => {
    try {
        let riderId;
        if (req.rider) {
            riderId = req.rider._id;
        } else if (req.user && req.user.id) {
            riderId = req.user.id;
        } else {
            return res.status(401).json({ message: "Unauthorized" });
        }

        const rider = await Rider.findByIdAndUpdate(
            riderId,
            {
                isOnline: false,
                lastOnlineAt: null
            },
            { new: true }
        );

        // Broadcast rider going offline via Socket.IO
        if (req.io) {
            req.io.emit('rider_status_update', { riderId: rider._id, isOnline: false });
            await broadcastOnlineRiders(req.io);
            req.io.emit('rider_offline', {
                riderId: rider._id,
                name: rider.name,
                timestamp: new Date(),
                message: `${rider.name} is now offline 🔴`
            });
        }

        res.json({
            success: true,
            message: `${rider.name} is OFFLINE 🔴`,
            rider: {
                id: rider._id,
                name: rider.name,
                isOnline: rider.isOnline
            }
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};




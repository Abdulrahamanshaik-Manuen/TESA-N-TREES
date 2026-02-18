// Authentication Controller

import User from '../models/customer.js'; // Using customer model as User
import OTP from '../models/otp.js'; // Using dedicated OTP model
import Rider from '../models/rider.js';
import Admin from '../models/admin.js';
import { generateCustomOTP as generateOTP } from '../utils/otpGenerator.js';
import { generateToken } from '../utils/generateToken.js';
import otpConfig from '../config/otp.js';
import { addTokenSession, removeTokenSession, hashToken } from '../utils/tokenSession.js';

// Local validation and sanitization helpers used by auth flows
const isValidMobile = (mobile) => /^[6-9]\d{9}$/.test(String(mobile || '').trim());

const isValidOTP = (otp) => /^\d{6}$/.test(String(otp || '').trim());

const isValidEmail = (email) =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());

const isValidRole = (role) =>
    ['admin', 'customer', 'rider', 'manager'].includes(String(role || '').trim().toLowerCase());

const sanitizeString = (value) =>
    String(value || '')
        .replace(/[\u0000-\u001F\u007F]/g, '')
        .replace(/\s+/g, ' ')
        .trim();

const setAuthCookie = (res, token) => {
    res.cookie('token', token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 30 * 24 * 60 * 60 * 1000
    });
};

const getTokenFromRequest = (req) => {
    const authHeader = req.headers['authorization'];
    const bearerToken = authHeader && authHeader.split(' ')[1];
    if (bearerToken) return bearerToken;

    const cookieHeader = req.headers.cookie || '';
    const tokenCookie = cookieHeader
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('token='));

    return tokenCookie ? decodeURIComponent(tokenCookie.split('=')[1]) : null;
};

// Send OTP to mobile number

const sendOTP = async (req, res) => {
    try {
        const { mobile } = req.body;

        // Validate mobile number
        if (!mobile || !isValidMobile(mobile)) {
            return res.status(400).json({
                success: false,
                message: 'Please provide a valid 10-digit mobile number'
            });
        }

        // Generate 6-digit OTP
        const otp = generateOTP();

        // Delete any existing OTPs for this mobile
        await OTP.deleteMany({ mobile });

        // Save new OTP to database
        await OTP.create({
            mobile,
            otp
        });

        // TODO: Send OTP via SMS (Twilio integration)
        // For now, just log to console for development
        console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
        console.log(`📱 OTP for ${mobile}: ${otp}`);
        console.log(`⏳ Expires in: 10 minutes`);
        console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

        return res.status(200).json({
            success: true,
            message: 'OTP sent successfully',
            data: {
                mobile,
                expiresIn: `${otpConfig.expiryMinutes} minutes`,
                // Only include OTP in development mode
                ...(process.env.NODE_ENV === 'development' && { otp })
            }
        });

    } catch (error) {
        console.error('Error in sendOTP:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to send OTP. Please try again.'
        });
    }
};

// Verify OTP and check user status

const verifyOTP = async (req, res) => {
    try {
        const { mobile, otp } = req.body;

        // Validate inputs
        if (!mobile || !isValidMobile(mobile)) {
            return res.status(400).json({
                success: false,
                message: 'Please provide a valid mobile number'
            });
        }

        if (!otp || !isValidOTP(otp)) {
            return res.status(400).json({
                success: false,
                message: 'Please provide a valid 6-digit OTP'
            });
        }

        // Find OTP in database
        const otpDoc = await OTP.findOne({ mobile });

        if (!otpDoc) {
            return res.status(400).json({
                success: false,
                message: 'OTP expired or invalid. Please request a new OTP.'
            });
        }

        // Check if OTP matches
        if (otpDoc.otp !== otp) {
            return res.status(400).json({
                success: false,
                message: 'Invalid OTP. Please try again.'
            });
        }

        // Mark OTP as verified
        otpDoc.verified = true;
        await otpDoc.save();

        // Check if user exists
        const existingUser = await User.findOne({ mobile });

        if (existingUser) {
            // User exists - check profile completion
            if (existingUser.isProfileComplete) {
                // Profile complete - generate token and login
                const token = generateToken({
                    userId: String(existingUser._id),
                    role: existingUser.role
                });
                addTokenSession(existingUser, token);
                await existingUser.save();
                setAuthCookie(res, token);

                // Delete OTP after successful verification
                await OTP.deleteOne({ _id: otpDoc._id });

                return res.status(200).json({
                    success: true,
                    message: 'Login successful',
                    data: {
                        token,
                        user: {
                            id: existingUser._id,
                            name: existingUser.name,
                            mobile: existingUser.mobile,
                            email: existingUser.email,
                            role: existingUser.role,
                            isProfileComplete: true
                        }
                    }
                });
            } else {
                // Profile incomplete - prompt to complete
                return res.status(200).json({
                    success: true,
                    message: 'OTP verified. Please complete your profile.',
                    data: {
                        mobile,
                        isNewUser: false,
                        isProfileComplete: false,
                        existingData: {
                            name: existingUser.name,
                            email: existingUser.email,
                            address: existingUser.address,
                            role: existingUser.role
                        }
                    }
                });
            }
        } else {
            // New user - prompt to complete profile
            return res.status(200).json({
                success: true,
                message: 'OTP verified. Please complete your profile.',
                data: {
                    mobile,
                    isNewUser: true,
                    isProfileComplete: false
                }
            });
        }

    } catch (error) {
        console.error('Error in verifyOTP:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to verify OTP. Please try again.'
        });
    }
};

/**
 * Complete user profile after OTP verification
 * 
 * POST /api/auth/complete-profile
 * Body: { mobile, name, email, address, role }
 */
const completeProfile = async (req, res) => {
    try {
        const { mobile, name, email, address, role } = req.body;

        // Validate mobile
        if (!mobile || !isValidMobile(mobile)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid mobile number'
            });
        }

        // Check if OTP was verified for this mobile
        const otpDoc = await OTP.findOne({ mobile, verified: true });

        if (!otpDoc) {
            return res.status(400).json({
                success: false,
                message: 'Please verify OTP first'
            });
        }


        // Validate required fields
        if (!name || !email || !address || !role) {
            return res.status(400).json({
                success: false,
                message: 'Please provide all required fields: name, email, address, role'
            });
        }

        // Validate email
        if (!isValidEmail(email)) {
            return res.status(400).json({
                success: false,
                message: 'Please provide a valid email address'
            });
        }

        // Validate role
        if (!isValidRole(role)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid role. Must be one of: admin, customer, rider, manager'
            });
        }

        // Sanitize inputs
        const sanitizedData = {
            mobile,
            name: sanitizeString(name),
            email: sanitizeString(email).toLowerCase(),
            address: sanitizeString(address),
            role,
            isProfileComplete: true
        };

        // Check if user already exists
        let user = await User.findOne({ mobile });

        if (user) {
            // Update existing user
            user.name = sanitizedData.name;
            user.email = sanitizedData.email;
            user.address = sanitizedData.address;
            user.role = sanitizedData.role;
            user.isProfileComplete = true;
            await user.save();
        } else {
            // Create new user
            user = await User.create(sanitizedData);
        }

        // Generate JWT token
        const token = generateToken({
            userId: String(user._id),
            role: user.role
        });
        addTokenSession(user, token);
        await user.save();
        setAuthCookie(res, token);

        // Delete OTP after profile completion
        await OTP.deleteOne({ _id: otpDoc._id });

        return res.status(201).json({
            success: true,
            message: 'Profile completed successfully',
            data: {
                token,
                user: {
                    id: user._id,
                    name: user.name,
                    mobile: user.mobile,
                    email: user.email,
                    address: user.address,
                    role: user.role,
                    isProfileComplete: user.isProfileComplete
                }
            }
        });

    } catch (error) {
        console.error('Error in completeProfile:', error);

        // Handle duplicate email error
        if (error.code === 11000 && error.keyPattern?.email) {
            return res.status(400).json({
                success: false,
                message: 'Email already in use'
            });
        }

        return res.status(500).json({
            success: false,
            message: 'Failed to complete profile. Please try again.'
        });
    }
};

const logout = async (req, res) => {
    const token = getTokenFromRequest(req);
    if (token) {
        const tokenHash = hashToken(token);
        const [user, rider, admin] = await Promise.all([
            User.findOne({ 'authTokens.tokenHash': tokenHash }),
            Rider.findOne({ 'authTokens.tokenHash': tokenHash }),
            Admin.findOne({ 'authTokens.tokenHash': tokenHash })
        ]);

        if (user) {
            removeTokenSession(user, token);
            await user.save();
        }
        if (rider) {
            removeTokenSession(rider, token);
            await rider.save();
        }
        if (admin) {
            removeTokenSession(admin, token);
            await admin.save();
        }
    }

    res.clearCookie('token', {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production'
    });

    return res.status(200).json({
        success: true,
        message: 'Logged out successfully'
    });
};

export {
    sendOTP,
    verifyOTP,
    completeProfile,
    logout
};

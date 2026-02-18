import mongoose from 'mongoose';

const customerSchema = new mongoose.Schema({
    mobile: { type: String, required: true, unique: true, trim: true },
    name: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true, sparse: true, unique: true },
    address: { type: String, trim: true, default: '' },
    role: {
        type: String,
        enum: ['admin', 'customer', 'rider', 'manager'],
        default: 'customer'
    },
    isProfileComplete: { type: Boolean, default: false },
    authTokens: [{
        tokenHash: { type: String, required: true },
        createdAt: { type: Date, default: Date.now },
        lastUsedAt: { type: Date, default: Date.now }
    }]
}, { timestamps: true });

export default mongoose.model('User', customerSchema);

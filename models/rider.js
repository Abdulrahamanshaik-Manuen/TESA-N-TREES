import mongoose from 'mongoose';

const riderSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true
    },
    phone: {
        type: String,
        required: true,
        unique: true
    },
    email: {
        type: String,
        unique: true,
        sparse: true
    },
    password: {
        type: String,
        required: false
    },
    role: {
        type: String,
        default: "rider"
    },
    Location: {
        type: String,
        required: true
    },
    profilePhoto: { type: String },
    documents: {
        selfiePhoto: { type: String, required: true },
        Aadhar: { type: String, required: true },
        aadharNumber: { type: String, required: true },
        PanCardDetails: { type: String, required: true },
        panNumber: { type: String, required: true },
        licenseNumber: { type: String, required: true },
        licenseNumberText: { type: String, required: true },
        Rcnumber: { type: String, required: true },
        rcNumber: { type: String, required: true },
        vehicleType: {
            type: String,
            enum: ["bike", "scooter", "ebike"],
            required: true
        }
    },
    verificationStatus: {
        type: String,
        enum: ["pending", "approved", "rejected"],
        default: "pending"
    },
    verifiedBy: { type: String, default: null },
    verifiedAt: { type: Date, default: null },
    adminComments: { type: String, default: "" },
    isOnline: { type: Boolean, default: false },
    isAvailable: { type: Boolean, default: true },
    lastOnlineAt: { type: Date, default: null },
    currentLocation: {
        type: {
            type: String,
            enum: ["Point"],
            default: "Point"
        },
        coordinates: {
            type: [Number], // [lng, lat]
            default: [0, 0]
        }
    },
    isActive: { type: Boolean, default: true },
    totalDeliveries: { type: Number, default: 0 },
    authTokens: [{
        tokenHash: { type: String, required: true },
        createdAt: { type: Date, default: Date.now },
        lastUsedAt: { type: Date, default: Date.now }
    }]
}, { timestamps: true });

riderSchema.index({ currentLocation: '2dsphere' });
riderSchema.index({ isOnline: 1, updatedAt: -1 });

export default mongoose.model("Rider", riderSchema);

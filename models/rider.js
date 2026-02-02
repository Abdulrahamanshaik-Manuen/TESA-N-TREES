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
        required: true
    },
    role: {
        type: String,
        default: "rider"
    },
    Location: {
        type: String,
        required: true
    },
    profilePhoto: { type: Buffer },
    documents: {
        selfiePhoto: { type: Buffer, required: true },
        Aadhar: { type: Buffer, required: true },
        aadharNumber: { type: String, required: true },
        PanCardDetails: { type: Buffer, required: true },
        panNumber: { type: String, required: true },
        licenseNumber: { type: Buffer, required: true },
        licenseNumberText: { type: String, required: true },
        Rcnumber: { type: Buffer, required: true },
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
    isAvailable: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true },
    totalDeliveries: { type: Number, default: 0 }
}, { timestamps: true });

export default mongoose.model("Rider", riderSchema);





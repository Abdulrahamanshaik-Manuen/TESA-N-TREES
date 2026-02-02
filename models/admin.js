import mongoose from 'mongoose';

const adminSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true },
    password: { type: String, required: true },
    role: { type: String, default: "admin" },
    permissions: {
        canVerifyRiders: { type: Boolean, default: true },
        canManageOrders: { type: Boolean, default: true },
        canViewReports: { type: Boolean, default: true }
    },
    isActive: { type: Boolean, default: true },
    lastLogin: { type: Date, default: null }
}, { timestamps: true });

export default mongoose.model("Admin", adminSchema);

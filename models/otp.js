import mongoose from 'mongoose';

const otpSchema = new mongoose.Schema({
    mobile: {
        type: String,
        required: true
    },
    otp: {
        type: String,
        required: true
    },
    verified: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now, expires: 600 } // Auto-delete after 600 seconds (10 mins)
});

otpSchema.index({ mobile: 1 }, { unique: true });

export default mongoose.model("OTP", otpSchema);




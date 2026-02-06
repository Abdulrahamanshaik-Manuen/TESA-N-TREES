import mongoose from "mongoose";

const orderSchema = new mongoose.Schema({
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    rider: { type: mongoose.Schema.Types.ObjectId, ref: "Rider", default: null },
    status: { type: String, enum: ["pending", "accepted", "picked_up", "on_the_way", "delivered", "cancelled"], default: "pending" },
    pickupAddress: { type: String, required: true },
    deliveryAddress: { type: String, required: true },
    acceptedAt: { type: Date },
    deliveredAt: { type: Date },
    deliveryOTP: { type: String }
}, { timestamps: true });

export default mongoose.model("Order", orderSchema);
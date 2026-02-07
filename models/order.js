import mongoose from "mongoose";

const orderSchema = new mongoose.Schema({
    orderId: { type: String, required: true, unique: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    rider: { type: mongoose.Schema.Types.ObjectId, ref: "Rider", default: null },
    items: [{
        name: String,
        quantity: Number,
        price: Number
    }],
    totalAmount: { type: Number, required: true },
    status: { type: String, enum: ["pending", "accepted", "picked_up", "on_the_way", "delivered", "cancelled"], default: "pending" },
    pickupLocation: { type: String, required: true },
    dropLocation: { type: String, required: true },
    acceptedAt: { type: Date },
    pickedUpAt: { type: Date },
    onTheWayAt: { type: Date },
    deliveredAt: { type: Date },
    deliveryOTP: { type: String },
    history: [{
        status: String,
        timestamp: Date,
        updatedBy: mongoose.Schema.Types.ObjectId,
        updatedByModel: String
    }]
}, { timestamps: true });

export default mongoose.model("Order", orderSchema);





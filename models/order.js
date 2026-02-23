import mongoose from "mongoose";

const orderSchema = new mongoose.Schema({
    orderId: { type: String, required: true, unique: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    rider: { type: mongoose.Schema.Types.ObjectId, ref: "Rider", default: null },
    rejectedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "Rider" }],
    items: [{
        name: String,
        quantity: Number,
        price: Number
    }],
    totalAmount: { type: Number, required: true },
    status: { type: String, enum: ["pending", "accepted", "picked_up", "on_the_way", "delivered", "cancelled"], default: "pending" },
    orderState: {
        type: String,
        enum: [
            "PENDING",
            "ASSIGNED",
            "PICKUP_IN_PROGRESS",
            "PICKED_UP",
            "DELIVERY_IN_PROGRESS",
            "DELIVERED",
            "CANCELLED"
        ],
        default: "PENDING"
    },
    pickupLocation: { type: String, required: true },
    dropLocation: { type: String, required: true },
    pickupCoordinates: {
        latitude: Number,
        longitude: Number
    },
    dropCoordinates: {
        latitude: Number,
        longitude: Number
    },
    acceptedAt: { type: Date },
    pickedUpAt: { type: Date },
    onTheWayAt: { type: Date },
    deliveredAt: { type: Date },
    history: [{
        status: String,
        timestamp: Date,
        updatedBy: mongoose.Schema.Types.ObjectId,
        updatedByModel: String
    }]
}, { timestamps: true });

export default mongoose.model("Order", orderSchema);

import mongoose from "mongoose"

const orderSchema = new mongoose.Schema(
    {
        customerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },

        riderId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },


        status: {
            type: String,
            enum: [
                "pending",
                "accepted",
                "picked_up",
                "delivered",
                "cancelled"
            ],
            default: "pending"
        },

        pickupAddress: {
            type: String,
            required: true
        },

        deliveryAddress: {
            type: String,
            required: true
        },

        acceptedAt: {
            type: Date
        },

        deliveredAt: {
            type: Date
        }
    },
    {
        timestamps: true
    }
)

export default mongoose.model("Order", orderSchema);
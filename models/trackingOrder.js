import mongoose from 'mongoose';

const locationSchema = new mongoose.Schema(
    {
        lat: { type: Number, required: true },
        lng: { type: Number, required: true }
    },
    { _id: false }
);

const trackingOrderSchema = new mongoose.Schema(
    {
        orderId: { type: String, required: true, unique: true, index: true },
        restaurantLocation: { type: locationSchema, required: true },
        customerLocation: { type: locationSchema, required: true },
        riderLocation: { type: locationSchema, default: null },
        status: {
            type: String,
            enum: ['created', 'accepted', 'picked_up', 'delivered'],
            default: 'created'
        }
    },
    { timestamps: true }
);

export default mongoose.model('TrackingOrder', trackingOrderSchema);

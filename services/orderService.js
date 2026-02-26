import Order from "../models/order.js";
import { getCoordinates, getAddress } from "./geoLocation.js";

const TEAS_N_TREES_PICKUP = {
    name: "Teas'n'Trees",
    latitude: 16.3090654,
    longitude: 80.4309655
};

// Generate a unique, friendly order ID. e.g., TNT-A1B2C3D4
const generateOrderId = () => {
    const chars = '1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let result = '';
    for (let i = 0; i < 8; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
};

/*
  CUSTOMER → CREATE ORDER
 */
export const createOrderService = async (customerId, orderData) => {
    let pickupCoords = {
        latitude: TEAS_N_TREES_PICKUP.latitude,
        longitude: TEAS_N_TREES_PICKUP.longitude
    };
    let dropCoords = orderData.dropCoordinates;
    let pickupLoc = TEAS_N_TREES_PICKUP.name;
    let dropLoc = orderData.dropLocation;

    // 1. Forward Geocoding
    if (!dropCoords && dropLoc) {
        dropCoords = await getCoordinates(dropLoc);
    }

    // 2. Reverse Geocoding
    if (!dropLoc && dropCoords?.latitude && dropCoords?.longitude) {
        dropLoc = await getAddress(dropCoords.latitude, dropCoords.longitude);
    }
    const finalDropLocation = dropLoc
        || (dropCoords?.latitude && dropCoords?.longitude ? `${dropCoords.latitude}, ${dropCoords.longitude}` : '')
        || String(orderData?.dropLocation || '').trim()
        || "Unknown Drop Location";

    const order = await Order.create({
        orderId: `TNT-${generateOrderId()}`, // Add a custom, user-friendly order ID
        customer: customerId,
        items: orderData.items,
        totalAmount: orderData.totalAmount,
        pickupLocation: pickupLoc || "Unknown Location",
        dropLocation: finalDropLocation,
        pickupCoordinates: pickupCoords,
        dropCoordinates: dropCoords,
        status: "pending",
        rider: null,
        // Initialize an audit trail for the order
        history: [{
            status: 'pending',
            timestamp: new Date(),
            updatedBy: customerId,
            updatedByModel: 'Customer'
        }]
    })

    return order
}

/*
  CUSTOMER → GET MY ORDERS
 */
export const getCustomerOrdersService = async (customerId) => {
    return await Order.find({ customer: customerId })
        .populate("rider", "name mobile")
        .sort({ createdAt: -1 })
}

/*
  RIDER → GET AVAILABLE ORDERS
 */
export const getAvailableOrdersService = async () => {
    return await Order.find({
        status: "pending",
        rider: null
    }).sort({ createdAt: 1 })
}

/*
  RIDER → ACCEPT ORDER
  Only ONE rider can accept
 */
export const acceptOrderService = async (orderId, riderId) => {
    const order = await Order.findOne({
        _id: orderId,
        status: "pending",
        rider: null
    })

    if (!order) {
        throw new Error("Order already accepted or not available")
    }

    order.rider = riderId
    order.status = "accepted"
    order.acceptedAt = new Date(); // Add timestamp for acceptance

    // Add to history
    order.history.push({
        status: 'accepted',
        timestamp: order.acceptedAt,
        updatedBy: riderId,
        updatedByModel: 'Rider'
    });
    await order.save()

    return order
}

//   RIDER → UPDATE ORDER STATUS
export const updateOrderStatusService = async (
    orderId,
    riderId,
    status,
    timestampField // e.g., 'pickedUpAt'
) => {
    const allowedStatuses = ["picked_up", "on_the_way", "delivered"]; // 'picked' in original is inconsistent with controller

    if (!allowedStatuses.includes(status)) {
        throw new Error("Invalid order status")
    }

    const order = await Order.findOne({
        _id: orderId,
        rider: riderId
    })

    if (!order) {
        throw new Error("Order not found or unauthorized")
    }

    const now = new Date();
    order.status = status;
    if (timestampField) {
        order[timestampField] = now;
    }

    // Add to history
    order.history.push({
        status: status,
        timestamp: now,
        updatedBy: riderId,
        updatedByModel: 'Rider'
    });

    await order.save()

    return order
}


//   ADMIN / MANAGER → GET ALL ORDERS
export const getAllOrdersService = async () => {
    return await Order.find()
        .populate("customer", "name mobile")
        .populate("rider", "name mobile")
        .sort({ createdAt: -1 })
}


//   ADMIN / MANAGER → CANCEL ORDER

export const cancelOrderService = async (orderId, cancellerId, cancellerModel = 'Admin') => {
    const order = await Order.findById(orderId)

    if (!order) {
        throw new Error("Order not found")
    }

    const now = new Date();
    order.status = "cancelled";
    order.cancelledAt = now; // Add timestamp for cancellation

    // Add to history
    order.history.push({
        status: 'cancelled',
        timestamp: now,
        updatedBy: cancellerId,
        updatedByModel: cancellerModel
    });
    await order.save()

    return order
}


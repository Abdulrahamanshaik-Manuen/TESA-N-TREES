import order from "../models/order.js";

/*
  CUSTOMER → CREATE ORDER
 */
export const createOrderService = async (customerId, orderData) => {
    const order = await Order.create({
        customer: customerId,
        items: orderData.items,
        totalAmount: orderData.totalAmount,
        pickupLocation: orderData.pickupLocation,
        dropLocation: orderData.dropLocation,
        status: "pending",
        rider: null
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
    await order.save()

    return order
}


//   RIDER → UPDATE ORDER STATUS

export const updateOrderStatusService = async (
    orderId,
    riderId,
    status
) => {
    const allowedStatuses = ["picked", "delivered"]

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

    order.status = status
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

export const cancelOrderService = async (orderId) => {
    const order = await Order.findById(orderId)

    if (!order) {
        throw new Error("Order not found")
    }

    order.status = "cancelled"
    await order.save()

    return order
}
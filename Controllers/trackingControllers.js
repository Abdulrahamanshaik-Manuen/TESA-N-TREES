import fetch from 'node-fetch';
import TrackingOrder from '../models/trackingOrder.js';
import { getAddress } from '../services/geoLocation.js';

const TEAS_N_TREES_LOCATION = { lat: 16.309174, lng: 80.430949 };
const ORDER_ID_PREFIX = 'TRK';
const reverseGeocodeCache = new Map();

const toNumber = (value) => Number(value);
const isValidCoordinate = (lat, lng) =>
    Number.isFinite(Number(lat)) &&
    Number.isFinite(Number(lng)) &&
    Number(lat) >= -90 &&
    Number(lat) <= 90 &&
    Number(lng) >= -180 &&
    Number(lng) <= 180;

const normalizeLocation = (input) => {
    const lat = toNumber(input?.lat);
    const lng = toNumber(input?.lng);
    if (!isValidCoordinate(lat, lng)) return null;
    return { lat, lng };
};

const buildOrderId = () => `${ORDER_ID_PREFIX}-${Date.now()}`;

const fetchOsrmRoute = async (from, to) => {
    if (!from || !to) return null;
    if (!isValidCoordinate(from.lat, from.lng) || !isValidCoordinate(to.lat, to.lng)) return null;

    const url = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
    const response = await fetch(url);
    if (!response.ok) return null;
    const data = await response.json();
    const route = Array.isArray(data?.routes) ? data.routes[0] : null;
    if (!route?.geometry?.coordinates) return null;

    const polyline = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    return {
        polyline,
        distanceMeters: Number(route.distance || 0),
        durationSeconds: Number(route.duration || 0),
        etaMinutes: Math.max(1, Math.round(Number(route.duration || 0) / 60))
    };
};

const getLocationAddress = async (point) => {
    if (!point || !isValidCoordinate(point.lat, point.lng)) return null;
    const key = `${Number(point.lat).toFixed(6)},${Number(point.lng).toFixed(6)}`;
    if (reverseGeocodeCache.has(key)) return reverseGeocodeCache.get(key);
    try {
        const address = await getAddress(point.lat, point.lng);
        const normalized = address || key;
        reverseGeocodeCache.set(key, normalized);
        return normalized;
    } catch (error) {
        reverseGeocodeCache.set(key, key);
        return key;
    }
};

const routeEndpointsByStatus = (order) => {
    if (!order) return { from: null, to: null };
    if (order.status === 'created') {
        return { from: order.restaurantLocation, to: order.customerLocation };
    }
    if (order.status === 'accepted') {
        return { from: order.riderLocation, to: order.restaurantLocation };
    }
    if (order.status === 'picked_up') {
        return { from: order.riderLocation, to: order.customerLocation };
    }
    return { from: null, to: null };
};

const buildTrackingPayload = async (orderDoc) => {
    const order = orderDoc.toObject();
    const { from, to } = routeEndpointsByStatus(order);
    let route = null;

    try {
        route = await fetchOsrmRoute(from, to);
    } catch (error) {
        route = null;
    }

    const [restaurantAddress, customerAddress, riderAddress] = await Promise.all([
        getLocationAddress(order.restaurantLocation),
        getLocationAddress(order.customerLocation),
        getLocationAddress(order.riderLocation)
    ]);

    return {
        order: {
            ...order,
            restaurantAddress,
            customerAddress,
            riderAddress
        },
        route
    };
};

export const createTrackingOrder = async (req, res) => {
    try {
        const customerLocation = normalizeLocation(req.body?.customerLocation);
        if (!customerLocation) {
            return res.status(400).json({
                success: false,
                message: 'Valid customerLocation { lat, lng } is required.'
            });
        }

        const restaurantLocation =
            normalizeLocation(req.body?.restaurantLocation) || TEAS_N_TREES_LOCATION;
        const orderId = String(req.body?.orderId || '').trim() || buildOrderId();

        const existing = await TrackingOrder.findOne({ orderId });
        if (existing) {
            return res.status(409).json({
                success: false,
                message: 'orderId already exists.'
            });
        }

        const order = await TrackingOrder.create({
            orderId,
            restaurantLocation,
            customerLocation,
            riderLocation: null,
            status: 'created'
        });

        const payload = await buildTrackingPayload(order);
        if (req.io) {
            const orderPayload = payload?.order || {};
            const compatibleOrderEventPayload = {
                ...orderPayload,
                dbOrderId: String(orderPayload?._id || ''),
                orderCode: orderPayload.orderId,
                pickupLocation: `${Number(orderPayload?.restaurantLocation?.lat || 0).toFixed(6)}, ${Number(orderPayload?.restaurantLocation?.lng || 0).toFixed(6)}`,
                dropLocation: `${Number(orderPayload?.customerLocation?.lat || 0).toFixed(6)}, ${Number(orderPayload?.customerLocation?.lng || 0).toFixed(6)}`,
                pickupCoordinates: {
                    latitude: Number(orderPayload?.restaurantLocation?.lat),
                    longitude: Number(orderPayload?.restaurantLocation?.lng)
                },
                dropCoordinates: {
                    latitude: Number(orderPayload?.customerLocation?.lat),
                    longitude: Number(orderPayload?.customerLocation?.lng)
                },
                totalAmount: 0
            };

            req.io.to('tracking_admins').emit('tracking_order_created', payload);
            req.io.emit('new-order', payload);
            req.io.emit('new_order', compatibleOrderEventPayload);
            req.io.emit('rider_order_assigned', compatibleOrderEventPayload);
        }

        return res.status(201).json({ success: true, ...payload });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

export const acceptOrder = async (req, res) => {
    try {
        const orderId = String(req.body?.orderId || '').trim();
        const riderLocation = normalizeLocation(req.body?.riderLocation);

        if (!orderId) {
            return res.status(400).json({ success: false, message: 'orderId is required.' });
        }

        const order = await TrackingOrder.findOne({ orderId });
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found.' });
        }

        order.status = 'accepted';
        if (riderLocation) {
            order.riderLocation = riderLocation;
        }
        await order.save();

        const payload = await buildTrackingPayload(order);
        if (req.io) {
            req.io.to('tracking_admins').emit('tracking_order_updated', payload);
            req.io.to(`tracking_order:${orderId}`).emit('tracking_order_updated', payload);
        }

        return res.json({ success: true, ...payload });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

export const updateRiderLocation = async (req, res) => {
    try {
        const orderId = String(req.body?.orderId || '').trim();
        const riderLocation = normalizeLocation(req.body?.riderLocation);
        const incomingStatus = String(req.body?.status || '').trim();

        if (!orderId || !riderLocation) {
            return res.status(400).json({
                success: false,
                message: 'orderId and valid riderLocation { lat, lng } are required.'
            });
        }

        const order = await TrackingOrder.findOne({ orderId });
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found.' });
        }

        order.riderLocation = riderLocation;
        if (incomingStatus === 'accepted' || incomingStatus === 'picked_up' || incomingStatus === 'delivered') {
            order.status = incomingStatus;
        } else if (order.status === 'created') {
            order.status = 'accepted';
        }
        await order.save();

        const payload = await buildTrackingPayload(order);
        if (req.io) {
            req.io.to('tracking_admins').emit('tracking_rider_location_updated', payload);
            req.io.to(`tracking_order:${orderId}`).emit('tracking_rider_location_updated', payload);
        }

        return res.json({ success: true, ...payload });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

export const pickupOrder = async (req, res) => {
    try {
        const orderId = String(req.body?.orderId || '').trim();
        if (!orderId) {
            return res.status(400).json({ success: false, message: 'orderId is required.' });
        }

        const order = await TrackingOrder.findOne({ orderId });
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found.' });
        }

        order.status = 'picked_up';
        await order.save();

        const payload = await buildTrackingPayload(order);
        if (req.io) {
            req.io.to('tracking_admins').emit('tracking_order_updated', payload);
            req.io.to(`tracking_order:${orderId}`).emit('tracking_order_updated', payload);
        }

        return res.json({ success: true, ...payload });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

export const trackOrder = async (req, res) => {
    try {
        const orderId = String(req.params?.orderId || '').trim();
        if (!orderId) {
            return res.status(400).json({ success: false, message: 'orderId is required.' });
        }

        const order = await TrackingOrder.findOne({ orderId });
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found.' });
        }

        const payload = await buildTrackingPayload(order);
        return res.json({ success: true, ...payload });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

export const listTrackingOrders = async (req, res) => {
    try {
        const limit = Math.max(1, Math.min(200, Number(req.query?.limit) || 50));
        const orders = await TrackingOrder.find({})
            .sort({ createdAt: -1 })
            .limit(limit);

        return res.json({ success: true, orders });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

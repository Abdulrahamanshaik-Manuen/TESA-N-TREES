import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import connectDB from '../config/db.js';
import jwtConfig from '../config/jwt.js';
import riderRoutes from '../Routes/riderRoutes.js';
import adminRoutes from '../Routes/adminRoutes.js';
import authRoutes from '../Routes/authRoutes.js';
import { createOrder } from '../Controllers/adminControllers.js';
import trackingRoutes from '../Routes/trackingRoutes.js';
import Rider from '../models/rider.js';
import {
    createTrackingOrder,
    acceptOrder,
    updateRiderLocation,
    pickupOrder,
    trackOrder
} from '../Controllers/trackingControllers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = createServer(app);
const riderSocketMap = new Map();
const adminSockets = new Set();

const getOnlineRiderIds = () => Array.from(riderSocketMap.keys());

const emitOnlineRidersUpdate = () => {
    const payload = {
        onlineRiderIds: getOnlineRiderIds(),
        onlineRidersCount: riderSocketMap.size,
        updatedAt: new Date().toISOString()
    };

    io.to('admins').emit('online_riders_update', payload);
};

const syncRiderOnlineState = async (riderId, isOnline) => {
    const normalizedRiderId = String(riderId || '').trim();
    if (!normalizedRiderId) return;
    try {
        await Rider.findByIdAndUpdate(
            normalizedRiderId,
            {
                isOnline,
                isAvailable: isOnline,
                ...(isOnline ? { lastOnlineAt: new Date() } : {})
            },
            { new: false }
        );
        io.emit('rider_status_update', { riderId: normalizedRiderId, isOnline });
    } catch (error) {
        // Avoid breaking socket flow when persistence fails.
    }
};

const addRiderSocket = (riderId, socketId) => {
    if (!riderSocketMap.has(riderId)) {
        riderSocketMap.set(riderId, new Set());
    }
    riderSocketMap.get(riderId).add(socketId);
    emitOnlineRidersUpdate();
    void syncRiderOnlineState(riderId, true);
};

const removeRiderSocket = (riderId, socketId) => {
    const sockets = riderSocketMap.get(riderId);
    if (!sockets) return;
    sockets.delete(socketId);
    if (sockets.size === 0) {
        riderSocketMap.delete(riderId);
        void syncRiderOnlineState(riderId, false);
    }
    emitOnlineRidersUpdate();
};

const emitToRider = (riderId, eventName, payload) => {
    const sockets = riderSocketMap.get(riderId);
    if (!sockets || sockets.size === 0) return false;
    sockets.forEach((socketId) => io.to(socketId).emit(eventName, payload));
    return true;
};

const getSocketRiderIdFromToken = (socket) => {
    const rawToken = String(socket.handshake?.auth?.token || '').trim();
    if (!rawToken) return null;

    try {
        const decoded = jwt.verify(rawToken, jwtConfig.secret);
        const payload = typeof decoded === 'string' ? {} : decoded;
        const riderId = String(payload?.id || '').trim();
        if (!riderId) return null;
        if (payload?.role && payload.role !== 'rider') return null;
        return riderId;
    } catch (error) {
        return null;
    }
};

const resetAllRidersOffline = async () => {
    try {
        await Rider.updateMany(
            {},
            { $set: { isOnline: false, isAvailable: false } }
        );
    } catch (error) {
        console.error('Failed to reset rider online state on startup:', error.message);
    }
};
// Initialize Socket.IO for real-time communication
const io = new Server(httpServer, {
    cors: {
        origin: process.env.NODE_ENV === 'production' ? process.env.FRONTEND_URL : '*',
        methods: ["GET", "POST", "PUT", "DELETE"],
        credentials: true
    }
});

// Socket.IO Connection Handler
io.on('connection', (socket) => {

    socket.on('register_admin', () => {
        adminSockets.add(socket.id);
        socket.join('admins');
        socket.data.adminRegionRooms = new Set();
        emitOnlineRidersUpdate();
    });

    socket.on('admin_subscribe_regions', (payload = {}) => {
        if (!adminSockets.has(socket.id)) return;
        const requested = Array.isArray(payload.regions) ? payload.regions : [];
        const nextRooms = new Set(
            requested
                .map((r) => String(r || '').trim())
                .filter((r) => r.length > 0)
                .slice(0, 500)
                .map((r) => `admins_region:${r}`)
        );

        const prevRooms = socket.data.adminRegionRooms || new Set();
        prevRooms.forEach((room) => {
            if (!nextRooms.has(room)) socket.leave(room);
        });
        nextRooms.forEach((room) => {
            if (!prevRooms.has(room)) socket.join(room);
        });
        socket.data.adminRegionRooms = nextRooms;
    });

    socket.on('register_rider', (payload = {}) => {
        const riderIdFromToken = getSocketRiderIdFromToken(socket);
        if (!riderIdFromToken) return;
        const payloadRiderId = String(payload.riderId || '').trim();
        if (payloadRiderId && payloadRiderId !== riderIdFromToken) return;
        const riderId = riderIdFromToken;

        // Prevent stale duplicate mapping if this socket was previously linked to another rider id.
        if (socket.data?.riderId && socket.data.riderId !== riderId) {
            removeRiderSocket(socket.data.riderId, socket.id);
        }

        socket.data.riderId = riderId;
        addRiderSocket(riderId, socket.id);
        socket.join(`rider:${riderId}`);
    });

    socket.on('admin_order_decision', (payload = {}) => {
        const riderId = String(payload.riderId || '').trim();
        if (!riderId) return;

        emitToRider(riderId, 'admin_order_decision', {
            ...payload,
            decidedAt: new Date().toISOString()
        });
    });

    socket.on('tracking_admin_join', () => {
        socket.join('tracking_admins');
    });

    socket.on('tracking_join_order', (payload = {}) => {
        const orderId = String(payload.orderId || '').trim();
        if (!orderId) return;
        socket.join(`tracking_order:${orderId}`);
    });

    socket.on('tracking_rider_location', async (payload = {}) => {
        try {
            const requestLike = { body: payload, io };
            const responseLike = {
                statusCode: 200,
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(result) {
                    if (this.statusCode >= 400) {
                        socket.emit('tracking_error', result);
                    }
                    return result;
                }
            };
            await updateRiderLocation(requestLike, responseLike);
        } catch (error) {
            socket.emit('tracking_error', { success: false, message: error.message });
        }
    });

    // Listen for disconnection
    socket.on('disconnect', () => {
        if (adminSockets.has(socket.id)) {
            adminSockets.delete(socket.id);
        }
        if (socket.data?.riderId) {
            removeRiderSocket(socket.data.riderId, socket.id);
        }
    });
});
// Modern Express middleware setup
app.use(cors({
    origin: process.env.NODE_ENV === 'production' ? process.env.FRONTEND_URL : '*',
    credentials: true
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// SECURITY: Prevent access to sensitive backend files and secrets
app.use((req, res, next) => {
    const sensitivePaths = ['/node_modules', '/.env', '/Server', '/config', '/Controllers', '/models', '/Routes', '/utils'];
    if (sensitivePaths.some(path => req.path.startsWith(path) || req.path === '/.env')) {
        return res.status(403).type('text/plain; charset=utf-8').send('Access Denied');
    }
    next();
});

// Middleware to attach the Socket.IO instance to the request object
app.use((req, res, next) => {
    req.io = io;
    next();
});

// Serve static files (images, CSS, JS) from the parent directory
app.use(express.static(path.resolve(__dirname, '../'), {
    maxAge: '1d' // Cache images/static files for 1 day to improve speed
}));

// Health check endpoint
app.get('/health', (req, res) => {
    res.type('application/json; charset=utf-8').json({ status: 'Server is running', port: process.env.PORT || 3000 });
});


// Route to serve the main landing page
app.get('/', (req, res) => {
    res.type('text/html; charset=utf-8');
    res.sendFile(path.resolve(__dirname, '../index.html'));
});

app.get('/riderDashboard', (req, res) => {
    res.type('text/html; charset=utf-8');
    res.sendFile(path.resolve(__dirname, '../riderDashboard.html'));
});

app.get('/rider', (req, res) => {
    res.type('text/html; charset=utf-8');
    res.sendFile(path.resolve(__dirname, '../riderDashboard.html'));
});

app.get('/riderdashboard', (req, res) => {
    res.type('text/html; charset=utf-8');
    res.sendFile(path.resolve(__dirname, '../riderDashboard.html'));
});

app.get('/admin', (req, res) => {
    const adminPath = path.resolve(__dirname, '../admin.html');
    if (fs.existsSync(adminPath)) {
        res.type('text/html; charset=utf-8');
        res.sendFile(adminPath);
    } else {
        res.status(404).type('text/plain; charset=utf-8').send('Admin dashboard file not found');
    }
});

app.get('/adminDashboard', (req, res) => {
    const adminPath = path.resolve(__dirname, '../admin.html');
    console.log('Admin dashboard path:', adminPath);

    // Check if file exists before sending
    if (fs.existsSync(adminPath)) {
        res.type('text/html; charset=utf-8');
        res.sendFile(adminPath);
    } else {
        console.error('Admin dashboard file not found at:', adminPath);
        res.status(404).type('text/plain; charset=utf-8').send('Admin dashboard file not found');
    }
});

app.get('/admin-tracking', (req, res) => {
    const trackingPath = path.resolve(__dirname, '../admin-tracking.html');
    if (fs.existsSync(trackingPath)) {
        res.type('text/html; charset=utf-8');
        res.sendFile(trackingPath);
    } else {
        res.status(404).type('text/plain; charset=utf-8').send('Admin tracking page not found');
    }
});

app.get('/rider-tracking', (req, res) => {
    const riderTrackingPath = path.resolve(__dirname, '../rider-tracking.html');
    if (fs.existsSync(riderTrackingPath)) {
        res.type('text/html; charset=utf-8');
        res.sendFile(riderTrackingPath);
    } else {
        res.status(404).type('text/plain; charset=utf-8').send('Rider tracking page not found');
    }
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/rider', riderRoutes);
app.post('/api/admin/create-order', createOrder);
app.use('/api/admin', adminRoutes);
app.use('/api/tracking', trackingRoutes);

// Required tracking endpoints
app.post('/create-order', createTrackingOrder);
app.post('/accept-order', acceptOrder);
app.post('/update-rider-location', updateRiderLocation);
app.post('/pickup-order', pickupOrder);
app.get('/track-order/:orderId', trackOrder);

// Function to start the server
const startServer = async () => {
    try {
        // 1. Connect to the database first
        await connectDB();
        await resetAllRidersOffline();

        // 2. Only start the server if the DB connection is successful
        const PORT = process.env.PORT || 3000;
        const server = httpServer.listen(PORT, () => {
            console.log(`🚀 Server running on port ${PORT}`);
        });

        // Handle "Address in use" error gracefully
        server.on('error', (e) => {
            if (e.code === 'EADDRINUSE') {
                console.error(`Port ${PORT} is already in use! Please stop the other server.`);
                process.exit(1);
            }
        });
    } catch (error) {
        // This catch block will now properly handle any error during startup
        console.error(' Failed to start server:', error);
    }
};

startServer(); 

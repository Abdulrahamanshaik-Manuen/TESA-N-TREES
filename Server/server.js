import express from 'express';
import 'dotenv/config';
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
const riderHeartbeats = new Map();
const HEARTBEAT_TIMEOUT = 60000; // 60 seconds   
const HEARTBEAT_SWEEP_INTERVAL = 15000; // 15 seconds
const ONLINE_UPDATE_DEBOUNCE_MS = 250;
let onlineUpdateTimer = null;
let onlineUpdateInFlight = false;
let onlineUpdateQueued = false;
const LEGACY_RIDER_IMAGE_INDEXES = [
    'documents.Aadhar_1',
    'documents.PanCardDetails_1',
    'documents.licenseNumber_1',
    'documents.Rcnumber_1'
];

const reconcileRiderIndexes = async () => {
    try {
        const existingIndexes = await Rider.collection.indexes();
        const existingIndexNames = new Set(existingIndexes.map((index) => index.name));

        for (const indexName of LEGACY_RIDER_IMAGE_INDEXES) {
            if (!existingIndexNames.has(indexName)) continue;
            await Rider.collection.dropIndex(indexName);
            console.log(`Dropped legacy rider image index: ${indexName}`);
        }

        await Rider.syncIndexes();
    } catch (error) {
        console.error('Failed to reconcile rider indexes:', error.message);
    }
};

const getOnlineRidersPayload = async () => {
    try {
        const [riders, totalRidersCount] = await Promise.all([
            Rider.find({ isOnline: true })
                .select('name phone Location direction currentLocation isOnline documents'),
            Rider.countDocuments()
        ]);

        const formattedRiders = riders.map(r => ({
            riderId: r._id,
            name: r.name,
            phone: r.phone,
            Location: r.Location,
            direction: r.direction,
            isOnline: r.isOnline,
            vehicleType: r.documents?.vehicleType || 'bike',
            coordinates: r.currentLocation?.coordinates ? {
                latitude: r.currentLocation.coordinates[1],
                longitude: r.currentLocation.coordinates[0]
            } : null
        }));

        return {
            onlineRiderIds: riders.map(r => String(r._id)),
            onlineRidersCount: riders.length,
            totalRidersCount,
            riders: formattedRiders,
            updatedAt: new Date().toISOString()
        };
    } catch (error) {
        console.error('Error fetching online riders:', error);
        return {
            onlineRiderIds: [],
            onlineRidersCount: 0,
            totalRidersCount: 0,
            riders: [],
            updatedAt: new Date().toISOString()
        };
    }
};

const emitOnlineRidersUpdate = async () => {
    const payload = await getOnlineRidersPayload();
    io.to('admins').emit('online_riders_update', payload);
};

const scheduleOnlineRidersUpdate = ({ immediate = false } = {}) => {
    if (immediate) {
        if (onlineUpdateTimer) {
            clearTimeout(onlineUpdateTimer);
            onlineUpdateTimer = null;
        }
    } else if (onlineUpdateTimer) {
        return;
    }

    const run = async () => {
        if (onlineUpdateInFlight) {
            onlineUpdateQueued = true;
            return;
        }

        onlineUpdateInFlight = true;
        try {
            await emitOnlineRidersUpdate();
        } finally {
            onlineUpdateInFlight = false;
            if (onlineUpdateQueued) {
                onlineUpdateQueued = false;
                scheduleOnlineRidersUpdate({ immediate: false });
            }
        }
    };

    if (immediate) {
        run();
        return;
    }

    onlineUpdateTimer = setTimeout(() => {
        onlineUpdateTimer = null;
        run();
    }, ONLINE_UPDATE_DEBOUNCE_MS);
};

const addRiderSocket = async (riderId, socketId) => {
    if (!riderSocketMap.has(riderId)) {
        riderSocketMap.set(riderId, new Set());
    }
    riderSocketMap.get(riderId).add(socketId);
    riderHeartbeats.set(riderId, Date.now());
    scheduleOnlineRidersUpdate();
};

const removeRiderSocket = async (riderId, socketId) => {
    const sockets = riderSocketMap.get(riderId);
    if (!sockets) return;
    sockets.delete(socketId);
    if (sockets.size === 0) {
        riderSocketMap.delete(riderId);
        riderHeartbeats.delete(riderId);
    }
    scheduleOnlineRidersUpdate();
};

const pruneStaleRiderHeartbeats = async () => {
    const now = Date.now();
    const staleRiderIds = [];
    riderHeartbeats.forEach((lastHeartbeatAt, riderId) => {
        if ((now - Number(lastHeartbeatAt || 0)) > HEARTBEAT_TIMEOUT) {
            staleRiderIds.push(String(riderId));
        }
    });

    for (const riderId of staleRiderIds) {
        riderHeartbeats.delete(riderId);
        riderSocketMap.delete(riderId);
    }

    if (staleRiderIds.length > 0) {
        scheduleOnlineRidersUpdate();
    }
};

const emitToRider = (riderId, eventName, payload) => {
    const sockets = riderSocketMap.get(riderId);
    if (!sockets || sockets.size === 0) return false;
    sockets.forEach((socketId) => io.to(socketId).emit(eventName, payload));
    return true;
};

const getSocketRiderIdFromToken = (socket) => {
    let rawToken = String(socket.handshake?.auth?.token || '').trim();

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
            { $set: { isOnline: false, lastOnlineAt: null } }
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

setInterval(() => {
    pruneStaleRiderHeartbeats().catch((error) => {
        console.error('Failed to prune stale rider heartbeats:', error.message);
    });
}, HEARTBEAT_SWEEP_INTERVAL);

// Socket.IO Connection Handler
io.on('connection', (socket) => {

    socket.on('register_admin', async () => {
        adminSockets.add(socket.id);
        socket.join('admins');
        socket.data.adminRegionRooms = new Set();
        // Send immediate update specifically to this admin socket
        const payload = await getOnlineRidersPayload();
        socket.emit('online_riders_update', payload);

        // Emit individual location updates for each online rider to ensure they appear on the map immediately
        if (payload.riders && payload.riders.length > 0) {
            payload.riders.forEach(rider => {
                if (rider.coordinates) {
                    socket.emit('rider_location_update', rider);
                }
            });
        }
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

    socket.on('register_rider', async (payload = {}) => {
        const riderIdFromToken = getSocketRiderIdFromToken(socket);
        if (!riderIdFromToken) return;
        const payloadRiderId = String(payload.riderId || '').trim();
        if (payloadRiderId && payloadRiderId !== riderIdFromToken) return;
        const riderId = riderIdFromToken;

        // Prevent stale duplicate mapping if this socket was previously linked to another rider id.
        if (socket.data?.riderId && socket.data.riderId !== riderId) {
            await removeRiderSocket(socket.data.riderId, socket.id);
        }

        socket.data.riderId = riderId;
        await addRiderSocket(riderId, socket.id);
        socket.join(`rider:${riderId}`);
    });

    // Handle frequent location updates from rider via socket (e.g. every 5 seconds)
    socket.on('rider_location_ping', async (payload = {}) => {
        const riderId = socket.data.riderId;
        if (!riderId) return;

        riderHeartbeats.set(riderId, Date.now());
        const { latitude, longitude, direction } = payload;

        if (Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude))) {
            try {
                const rider = await Rider.findOneAndUpdate({
                    _id: riderId,
                    isOnline: true
                }, {
                    currentLocation: {
                        type: 'Point',
                        coordinates: [Number(longitude), Number(latitude)]
                    },
                    ...(direction && { direction })
                }, { new: true }).select('name phone Location direction currentLocation isOnline documents.vehicleType');

                if (rider?.isOnline) {
                    const updatePayload = {
                        riderId: rider._id,
                        name: rider.name,
                        phone: rider.phone,
                        Location: rider.Location,
                        direction: rider.direction,
                        isOnline: rider.isOnline,
                        vehicleType: rider.documents?.vehicleType,
                        coordinates: {
                            latitude: rider.currentLocation.coordinates[1],
                            longitude: rider.currentLocation.coordinates[0]
                        }
                    };

                    io.to('admins').emit('rider_location_update', updatePayload);
                }
            } catch (error) {
                // Silent fail for ping errors to avoid log spam       
            }
        }
    });

    // Socket events keep live connection presence only.
    // Persistent availability must be c  hanged via /api/rider/toggle-online.
    socket.on('rider-online', async () => {
        let riderId = socket.data.riderId;
        if (!riderId) riderId = getSocketRiderIdFromToken(socket);

        if (riderId) {
            // Ensure socket is registered if not already
            if (!socket.data.riderId) {
                socket.data.riderId = riderId;
                await addRiderSocket(riderId, socket.id);
                socket.join(`rider:${riderId}`);
            }
            riderHeartbeats.set(riderId, Date.now());
        }
    });

    socket.on('rider-offline', async () => {
        const riderId = socket.data.riderId || getSocketRiderIdFromToken(socket);
        if (riderId) {
            socket.leave(`rider:${riderId}`);
            // Detach this socket from rider live presence so offline state stays stable.
            const sockets = riderSocketMap.get(riderId);
            if (sockets) {
                sockets.delete(socket.id);
                if (sockets.size === 0) {
                    riderSocketMap.delete(riderId);
                }
            }
            if (socket.data?.riderId === riderId) {
                socket.data.riderId = null;
            }
            riderHeartbeats.delete(riderId);
        }
    });

    socket.on('rider_heartbeat', () => {
        const riderId = socket.data.riderId;
        if (riderId) riderHeartbeats.set(riderId, Date.now());
    });

    // Allow admin to manually request the latest online rider count
    socket.on('admin_request_online_riders', () => {
        if (adminSockets.has(socket.id)) {
            scheduleOnlineRidersUpdate({ immediate: true });
        }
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
    socket.on('disconnect', async () => {
        if (adminSockets.has(socket.id)) {
            adminSockets.delete(socket.id);
        }
        if (socket.data?.riderId) {
            await removeRiderSocket(socket.data.riderId, socket.id);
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

app.use((req, res, next) => {
    console.log(`📡 ${req.method} ${req.originalUrl}`);
    next();
});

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

// Function to start the server
const startServer = async () => {
    try {
        // 1. Connect to the database first
        await connectDB();
        await reconcileRiderIndexes();
        await resetAllRidersOffline();

        // 2. Only start the server if the DB connection is successful
        const PORT = process.env.PORT || 3000;

        httpServer.listen(PORT, () => {
            console.log(`🚀 Server running on port ${PORT}`);
        });

    } catch (error) {
        // This catch block will now properly handle any error during startup
        console.error(' Failed to start server:', error);
    }
};

startServer();   

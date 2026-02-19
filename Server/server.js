import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import connectDB from '../config/db.js';
import riderRoutes from '../Routes/riderRoutes.js';
import adminRoutes from '../Routes/adminRoutes.js';
import authRoutes from '../Routes/authRoutes.js';
import { createOrder } from '../Controllers/adminControllers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = createServer(app);
const riderSocketMap = new Map();

const addRiderSocket = (riderId, socketId) => {
    if (!riderSocketMap.has(riderId)) {
        riderSocketMap.set(riderId, new Set());
    }
    riderSocketMap.get(riderId).add(socketId);
};

const removeRiderSocket = (riderId, socketId) => {
    const sockets = riderSocketMap.get(riderId);
    if (!sockets) return;
    sockets.delete(socketId);
    if (sockets.size === 0) {
        riderSocketMap.delete(riderId);
    }
};

const emitToRider = (riderId, eventName, payload) => {
    const sockets = riderSocketMap.get(riderId);
    if (!sockets || sockets.size === 0) return false;
    sockets.forEach((socketId) => io.to(socketId).emit(eventName, payload));
    return true;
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

    socket.on('register_rider', (payload = {}) => {
        const riderId = String(payload.riderId || '').trim();
        if (!riderId) return;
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

    // Listen for disconnection
    socket.on('disconnect', () => {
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

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/rider', riderRoutes);
app.post('/api/admin/create-order', createOrder);
app.use('/api/admin', adminRoutes);

// Function to start the server
const startServer = async () => {
    try {
        // 1. Connect to the database first
        await connectDB();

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



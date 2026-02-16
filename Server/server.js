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
    console.log(`✅ Client connected: ${socket.id}`);

    // Send a welcome message to the connected client
    socket.emit('welcome', { message: 'Welcome to Teas and Trees WebSocket', socketId: socket.id });

    // Listen for disconnection
    socket.on('disconnect', () => {
        console.log(`❌ Client disconnected: ${socket.id}`);
    });

    // Example: Listen for custom messages from clients
    socket.on('message', (data) => {
        console.log(`📨 Message from ${socket.id}:`, data);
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
        return res.status(403).send('Access Denied');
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
    res.json({ status: 'Server is running ✅', port: process.env.PORT || 3000 });
});

// Socket.IO test page
app.get('/socket-test', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Socket.IO Test</title>
            <script src="https://cdn.socket.io/4.5.4/socket.io.js"></script>
        </head>
        <body>
            <h1>Socket.IO Connection Test</h1>
            <div id="status">Connecting...</div>
            <div id="messages"></div>
            <script>
                const socket = io();
                const statusDiv = document.getElementById('status');
                const messagesDiv = document.getElementById('messages');
                
                socket.on('connect', () => {
                    statusDiv.innerHTML = '✅ Connected! Socket ID: ' + socket.id;
                    messagesDiv.innerHTML += '<p>✅ Connection established</p>';
                });
                
                socket.on('welcome', (data) => {
                    messagesDiv.innerHTML += '<p>Welcome message: ' + JSON.stringify(data) + '</p>';
                });
                
                socket.on('disconnect', () => {
                    statusDiv.innerHTML = '❌ Disconnected';
                });
                
                socket.on('connect_error', (error) => {
                    statusDiv.innerHTML = '❌ Connection Error: ' + error.message;
                });
            </script>
        </body>
        </html>
    `);
});

// Route to serve the main landing page
app.get('/', (req, res) => {
    res.sendFile(path.resolve(__dirname, '../index.html'));
});

app.get('/riderDashboard', (req, res) => {
    res.sendFile(path.resolve(__dirname, '../riderDashboard.html'));
});

app.get('/admin', (req, res) => {
    const adminPath = path.resolve(__dirname, '../admin.html');
    if (fs.existsSync(adminPath)) {
        res.sendFile(adminPath);
    } else {
        res.status(404).send('Admin dashboard file not found');
    }
});

app.get('/adminDashboard', (req, res) => {
    const adminPath = path.resolve(__dirname, '../admin.html');
    console.log('Admin dashboard path:', adminPath);

    // Check if file exists before sending
    if (fs.existsSync(adminPath)) {
        res.sendFile(adminPath);
    } else {
        console.error('Admin dashboard file not found at:', adminPath);
        res.status(404).send('Admin dashboard file not found');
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
                console.error(`\n🔴 Port ${PORT} is already in use! Please stop the other server.`);
                process.exit(1);
            }
        });
    } catch (error) {
        // This catch block will now properly handle any error during startup
        console.error('🔴 Failed to start server:', error);
    }
};

startServer();

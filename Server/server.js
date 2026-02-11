import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import connectDB from '../config/db.js';
import riderRoutes from '../Routes/riderRoutes.js';
import adminRoutes from '../Routes/adminRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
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

// Serve static files (images, CSS, JS) from the parent directory
app.use(express.static(path.resolve(__dirname, '../'), {
    maxAge: '1d' // Cache images/static files for 1 day to improve speed
}));

app.get('/', (req, res) => {
    res.sendFile(path.resolve(__dirname, '../index.html'));
});

app.get('/riderDashboard', (req, res) => {
    res.sendFile(path.resolve(__dirname, '../riderDashboard.html'));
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

app.use('/api/rider', riderRoutes);
app.use('/api/admin', adminRoutes);

const startServer = async () => {
    try {
        // 1. Connect to the database first
        await connectDB();

        // 2. Only start the server if the DB connection is successful
        const PORT = process.env.PORT || 3000;
        const server = app.listen(PORT, () => {
            console.log(`🚀 Server running on port ${PORT}`);
        });

        // Graceful shutdown
        process.on('SIGTERM', () => {
            console.log('SIGTERM received, shutting down gracefully');
            server.close(() => {
                console.log('Process terminated');
            });
        });

        process.on('SIGINT', () => {
            console.log('SIGINT received, shutting down gracefully');
            server.close(() => {
                console.log('Process terminated');
            });
        });
    } catch (error) {
        // This catch block will now properly handle any error during startup
        console.error('🔴 Failed to start server:', error);
    }
};

startServer();

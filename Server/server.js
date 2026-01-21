import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import connectDB from '../config/db.js';
import riderRoutes from '../Routes/riderRoutes.js';

// Load env variables
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const app = express();

// Middleware
app.use(express.json());

//using middlewares to server static files for rendering websites 
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(express.static(path.join(__dirname, 'public')));

// Import Routes

// Register Routes
app.use('/api/rider', riderRoutes);

// Test route
app.get('/', (req, res) => {
    res.send('Rider service running successfully 🚴‍♂️');
});

// MongoDB Connection
connectDB();

// Start Server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
});



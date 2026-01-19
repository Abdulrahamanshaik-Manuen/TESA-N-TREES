import express from 'express';
const mongoose = require('mongoose');
const dotenv = require('dotenv');

// Load env variables
dotenv.config();

const app = express();

// Middleware
app.use(express.json());

//helps files and directories for working 
const path = require('path');
//using middlewares to server static files for rendering websites 
app.use(express.static(path.join(__dirname, 'public')));



// Import Routes
const riderRoutes = require('../Routes/riderRoutes');

// Register Routes
app.use('/api/rider', riderRoutes);

// Test route
app.get('/', (req, res) => {
    res.send('Rider service running successfully 🚴‍♂️');
});

// MongoDB Connection
mongoose
    .connect(process.env.MONGO_URI)
    .then(() => {
        console.log('✅ MongoDB Connected');
    })
    .catch((err) => {
        console.error('❌ MongoDB Error:', err.message);
    });

// Start Server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
});



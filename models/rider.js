const mongoose = require('mongoose');

const riderSchema = new mongoose.Schema({

    name: {
        type: String,
        required: true,
        trim: true
    },

    phone: {
        type: String,
        required: true,
        unique: true
    },

    email: {
        type: String,
        unique: true,
        sparse: true
    },

    password: {
        type: String,
        required: true
    },

    vehicleType: {
        type: String,
        enum: ['bike', 'scooter', 'cycle'],
        required: true
    },

    vehicleNumber: {
        type: String,
        required: true
    },
    licenseNumber: {
        type: Number,
        required: true
    },
    pan: {
        type: String,
        required: true
    },
    isAvailable: {
        type: Boolean,
        default: true
    },

    currentLocation: {
        lat: Number,
        lng: Number
    },

    totalDeliveries: {
        type: Number,
        default: 0
    },

    isActive: {
        type: Boolean,
        default: true
    }

}, { timestamps: true });

module.exports = mongoose.model('Rider', riderSchema);





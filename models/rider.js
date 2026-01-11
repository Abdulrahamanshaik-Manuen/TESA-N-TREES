const mongoose = require('mongoose');

const riderSchema = new mongoose.Schema(
    {
        // =====================
        // BASIC DETAILS
        // =====================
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

        role: {
            type: String,
            default: "rider"
        },

        // =====================
        // LOCATION
        // =====================
        Location: {
            lat: {
                type: Number,
                required: true
            },
            lng: {
                type: Number,
                required: true
            }
        },

        // =====================
        // DOCUMENTS & VERIFICATION
        // =====================
        documents: {
            selfiePhoto: {
                type: String,
                required: true
            },

            Aadhar: {
                type: String,
                required: true,
                unique: true
            },

            PanCardDetails: {
                type: String,
                required: true,
                unique: true
            },

            licenseNumber: {
                type: String,
                required: true,
                unique: true
            },

            Rcnumber: {
                type: String,
                required: true,
                unique: true
            },

            vehicleType: {
                type: String,
                enum: ["bike", "scooter"],
                required: true
            },
        },

        // =====================
        // STATUS & METRICS
        // =====================
        isAvailable: {
            type: Boolean,
            default: true
        },

        isActive: {
            type: Boolean,
            default: true
        },

        totalDeliveries: {
            type: Number,
            default: 0
        }

    },
    {
        timestamps: true
    });

module.exports = mongoose.model("Rider", riderSchema);

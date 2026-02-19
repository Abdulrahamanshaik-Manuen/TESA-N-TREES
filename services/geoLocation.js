import NodeGeocoder from "node-geocoder";

// Provider
const options = {
    provider: "openstreetmap",
    httpAdapter: "https",
    headers: {
        "User-Agent": "TeasNTrees-Backend/1.0"
    }
};

// Create a geocoder instance
const geocoder = NodeGeocoder(options);

/**
 * Function to get coordinates from an address
 * @param {string} address The address string
 * @returns {Promise<{latitude: number, longitude: number} | null>}
 */
export const getCoordinates = async (address) => {
    try {
        console.log(`🔍 Geocoding Address: "${address}"`);
        let res = await geocoder.geocode(address);

        // Fallback 1: Remove house numbers (e.g., "6/13 Brodipeta" -> "Brodipeta")
        if (!res || res.length === 0) {
            const cleanAddress = address.replace(/^[0-9\/\-]+\s+/, '');
            if (cleanAddress && cleanAddress !== address) {
                console.log(`⚠️ Exact match failed. Retrying with: "${cleanAddress}"`);
                res = await geocoder.geocode(cleanAddress);
            }
        }

        // Fallback 2: Try broader area if commas exist (e.g., "Lodge Center, Guntur" -> "Guntur")
        if ((!res || res.length === 0) && address.includes(',')) {
            const parts = address.split(',');
            if (parts.length > 1) {
                const broaderAddress = parts[parts.length - 1].trim(); // Try just the city
                console.log(`⚠️ Retrying with broader address: "${broaderAddress}"`);
                res = await geocoder.geocode(broaderAddress);
            }
        }

        // Fallback 3: If still no result, try the last word (assuming it is the city/town)
        if (!res || res.length === 0) {
            const parts = address.trim().split(/\s+/);
            if (parts.length > 1) {
                const lastWord = parts[parts.length - 1];
                if (lastWord.length > 3 && isNaN(lastWord)) {
                    console.log(`⚠️ Retrying with last word (City?): "${lastWord}"`);
                    res = await geocoder.geocode(lastWord);
                }
            }
        }

        if (res && res.length > 0) {
            return {
                latitude: res[0].latitude,
                longitude: res[0].longitude
            };
        } else {
            console.log("No results found for the given address.");
            return null;
        }

    } catch (err) {
        console.error("Geocoding error:", err);
        return null;
    }
};

/**
 * Function to get address from coordinates (Reverse Geocoding)
 * @param {number} latitude
 * @param {number} longitude
 * @returns {Promise<string | null>}
 */
export const getAddress = async (latitude, longitude) => {
    try {
        console.log(`🔍 Reverse Geocoding: ${latitude}, ${longitude}`);
        const res = await geocoder.reverse({ lat: Number(latitude), lon: Number(longitude) });

        if (res && res.length > 0) {
            return res[0].formattedAddress;
        } else {
            return null;
        }
    } catch (err) {
        console.error("Reverse geocoding error:", err);
        return null;
    }
};

/**
 * Function to get drivable route between two coordinates.
 * @param {{lat:number,lng:number}} startPoint
 * @param {{lat:number,lng:number}} endPoint
 * @returns {Promise<{distance:number,duration:number,geometry:object} | null>}
 */
export const getRoadRoute = async (startPoint, endPoint) => {
    const startLat = Number(startPoint?.lat);
    const startLng = Number(startPoint?.lng);
    const endLat = Number(endPoint?.lat);
    const endLng = Number(endPoint?.lng);

    if (
        !Number.isFinite(startLat) ||
        !Number.isFinite(startLng) ||
        !Number.isFinite(endLat) ||
        !Number.isFinite(endLng)
    ) {
        return null;
    }

    const start = `${startLng},${startLat}`;
    const end = `${endLng},${endLat}`;
    const url = `https://router.project-osrm.org/route/v1/driving/${start};${end}?overview=full&geometries=geojson`;

    try {
        const response = await fetch(url);
        if (!response.ok) return null;

        const data = await response.json();
        if (!data || data.code !== 'Ok' || !Array.isArray(data.routes) || data.routes.length === 0) {
            return null;
        }

        const route = data.routes[0];
        if (!route?.geometry?.coordinates || !Array.isArray(route.geometry.coordinates)) {
            return null;
        }

        return {
            distance: Number(route.distance || 0),
            duration: Number(route.duration || 0),
            geometry: route.geometry
        };
    } catch (error) {
        return null;
    }
};

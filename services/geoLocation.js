import NodeGeocoder from "node-geocoder";

const options = {
    provider: "openstreetmap",
    headers: {
        "User-Agent": "TeasNTrees-Backend/1.0"
    }
};

const geocoder = NodeGeocoder(options);
const GEO_TIMEOUT_MS = 7000;

// Utility to sleep for OSM rate limit compliance (1 req/sec)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const toFinite = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
};

// Unified coordinate object structure: includes both key styles for compatibility
const normalizeCoordinatePair = (latValue, lngValue) => {
    const lat = toFinite(latValue);
    const lng = toFinite(lngValue);
    if (lat === null || lng === null) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat, lng, latitude: lat, longitude: lng };
};

const extractCoordinatesFromString = (value) => {
    const text = String(value || '').trim();
    if (!text) return null;
    const match = text.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (!match) return null;
    return normalizeCoordinatePair(match[1], match[2]);
};

const buildAddressCandidates = (address) => {
    const raw = String(address || '').trim().replace(/\s+/g, ' ');
    if (!raw) return [];

    const candidates = new Set([raw]);
    const noLeadingNumber = raw.replace(/^[0-9\/\-]+\s+/, '').trim();

    if (noLeadingNumber && noLeadingNumber !== raw) {
        candidates.add(noLeadingNumber);
    }

    const hasRegionHint = /(guntur|andhra|ap|india)/i.test(raw);
    if (!hasRegionHint) {
        const suffix = "Guntur, Andhra Pradesh, India";
        candidates.add(`${raw}, ${suffix}`);
        if (noLeadingNumber && noLeadingNumber !== raw) {
            candidates.add(`${noLeadingNumber}, ${suffix}`);
        }
    }

    // If landmark is unclear/misspelled, progressively fallback to broader suffixes.
    const segments = raw.split(',').map((part) => part.trim()).filter(Boolean);
    if (segments.length > 1) {
        for (let i = 1; i < segments.length; i += 1) {
            const suffix = segments.slice(i).join(', ');
            if (!suffix) continue;
            candidates.add(suffix);
            if (!/(andhra|india|ap)/i.test(suffix)) {
                candidates.add(`${suffix}, Andhra Pradesh, India`);
            }
        }
    } else if (!hasRegionHint) {
        candidates.add('Guntur, Andhra Pradesh, India');
    }

    return Array.from(candidates).slice(0, 8);
};

/**
 * Geocodes an address with built-in rate-limiting and retries
 */
export const getCoordinates = async (address) => {
    try {
        const directCoordinates = extractCoordinatesFromString(address);
        if (directCoordinates) return directCoordinates;

        const candidates = buildAddressCandidates(address);

        for (let i = 0; i < candidates.length; i++) {
            // Respect OpenStreetMap's 1 req/sec policy if retrying
            if (i > 0) await sleep(1100);

            const results = await geocoder.geocode(candidates[i]);
            if (results && results.length > 0) {
                return normalizeCoordinatePair(results[0].latitude, results[0].longitude);
            }
        }

        return null;
    } catch (err) {
        console.error("Geocoding service error:", err.message);
        return null;
    }
};

/**
 * Reverse Geocoding
 */
export const getAddress = async (lat, lng) => {
    try {
        const res = await geocoder.reverse({ lat: Number(lat), lon: Number(lng) });
        return res && res.length > 0 ? res[0].formattedAddress : null;
    } catch (err) {
        console.error("Reverse geocoding error:", err);
        return null;
    }
};

/**
 * Get road route via OSRM
 */
export const getRoadRoute = async (startPoint, endPoint) => {
    const startLat = Number(startPoint?.lat);
    const startLng = Number(startPoint?.lng);
    const endLat = Number(endPoint?.lat);
    const endLng = Number(endPoint?.lng);

    if (![startLat, startLng, endLat, endLng].every(Number.isFinite)) {
        return null;
    }

    const url = `https://router.project-osrm.org/route/v1/driving/${startLng},${startLat};${endLng},${endLat}?overview=full&geometries=geojson`;

    try {
        const response = await fetch(url);
        const data = await response.json();

        if (data?.code !== 'Ok' || !data.routes?.length) return null;

        const route = data.routes[0]; // OSRM usually returns best route first

        return {
            distance: Number(route.distance || 0), // in meters
            duration: Number(route.duration || 0), // in seconds
            geometry: route.geometry
        };
    } catch (error) {
        console.error("Routing error:", error);
        return null;
    }
};

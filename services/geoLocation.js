const options = {
    provider: "openstreetmap",
    headers: {
        "User-Agent": "TeasNTrees-Backend/1.0"
    }
};
const GEO_TIMEOUT_MS = 7000;
let geocoder = null;
let geocoderInitPromise = null;

const ensureGeocoder = async () => {
    if (typeof window !== "undefined") return null;
    if (geocoder) return geocoder;
    if (!geocoderInitPromise) {
        geocoderInitPromise = import("node-geocoder")
            .then((mod) => {
                const NodeGeocoder = mod?.default || mod;
                geocoder = NodeGeocoder(options);
                return geocoder;
            })
            .catch((error) => {
                geocoderInitPromise = null;
                throw error;
            });
    }
    return geocoderInitPromise;
};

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
        const geocoderClient = await ensureGeocoder();
        if (!geocoderClient) return null;
        const directCoordinates = extractCoordinatesFromString(address);
        if (directCoordinates) return directCoordinates;

        const candidates = buildAddressCandidates(address);

        for (let i = 0; i < candidates.length; i++) {
            // Respect OpenStreetMap's 1 req/sec policy if retrying
            if (i > 0) await sleep(1100);

            const results = await geocoderClient.geocode(candidates[i]);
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
        const geocoderClient = await ensureGeocoder();
        if (!geocoderClient) return null;
        const res = await geocoderClient.reverse({ lat: Number(lat), lon: Number(lng) });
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

/* Rider Dashboard Geolocation */
let map = null;
let mapInitPromise = null;
let riderMarker = null;
let locationWatchId = null;
let incomingOrderMap = null;
let incomingRouteLayer = null;
let incomingPickupMarker = null;
let incomingDropMarker = null;
let incomingRiderMarker = null;
let incomingRiderToPickupLayer = null;
let currentRiderPoint = null;
let lastLocationSentAt = 0;
let lastHeartbeatSentAt = 0;
let lastSentCoords = null;
let trackedOrderId = null;
let trackedOrderPickupPoint = null;
let trackedOrderDropPoint = null;
let trackedOrderRouteLayer = null;
let trackedOrderProgressLayer = null;
let trackedOrderPickupMarker = null;
let trackedOrderDropMarker = null;
let trackedOrderRenderSeq = 0;
let lastTrackingEtaAt = 0;
let lastTrackingEtaText = '-';
let lastTrackingDistanceText = '-';
const RIDER_MAP_IMPLICIT_ZOOM = 15;
const LIVE_MAP_FOCUS_ZOOM = 16;
const LAST_KNOWN_LOCATION_KEY = 'riderLastKnownLocation';
const RIDER_HEARTBEAT_INTERVAL_MS = 20000;

function createPinIcon(color) {
    return L.divIcon({
        className: '',
        html: `<span class="delivery-pin" style="background:${color};"></span>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7]
    });
}

function createRiderIcon() {
    return L.divIcon({
        className: '',
        html: '<div style="width:34px;height:34px;border-radius:50%;background:#dcfce7;display:flex;align-items:center;justify-content:center;font-size:22px;line-height:1;border:2px solid #16a34a;box-shadow:0 2px 8px rgba(0,0,0,0.25);">🚴</div>',
        iconSize: [34, 34],
        iconAnchor: [17, 17]
    });
}

function clearTrackedOrderLayers() {
    if (!map) return;
    if (trackedOrderRouteLayer) {
        map.removeLayer(trackedOrderRouteLayer);
        trackedOrderRouteLayer = null;
    }
    if (trackedOrderProgressLayer) {
        map.removeLayer(trackedOrderProgressLayer);
        trackedOrderProgressLayer = null;
    }
    if (trackedOrderPickupMarker) {
        map.removeLayer(trackedOrderPickupMarker);
        trackedOrderPickupMarker = null;
    }
    if (trackedOrderDropMarker) {
        map.removeLayer(trackedOrderDropMarker);
        trackedOrderDropMarker = null;
    }
}

function fitMapToLayers(layers = [], options = {}) {
    if (!map) return;
    const validLayers = Array.isArray(layers) ? layers.filter(Boolean) : [];
    if (validLayers.length === 0) return;
    const bounds = L.featureGroup(validLayers).getBounds();
    if (!bounds || !bounds.isValid()) return;
    map.fitBounds(bounds, {
        padding: options.padding || [36, 36],
        maxZoom: Number.isFinite(options.maxZoom) ? options.maxZoom : 17
    });
}

async function renderTrackedOrderMap(order = null, fitView = false) {
    if (!map || !order) return;

    const renderSeq = ++trackedOrderRenderSeq;
    clearTrackedOrderLayers();
    if (trackedOrderPickupPoint) {
        trackedOrderPickupMarker = L.marker(
            [trackedOrderPickupPoint.lat, trackedOrderPickupPoint.lng],
            { icon: createPinIcon('#dc2626') }
        ).addTo(map).bindPopup('Restaurant Location');
    }
    if (trackedOrderDropPoint) {
        trackedOrderDropMarker = L.marker(
            [trackedOrderDropPoint.lat, trackedOrderDropPoint.lng],
            { icon: createPinIcon('#b91c1c') }
        ).addTo(map).bindPopup('Customer Location');
    }

    if (trackedOrderPickupPoint && trackedOrderDropPoint) {
        const roadRoute = await fetchRoadRoute(trackedOrderPickupPoint, trackedOrderDropPoint);
        if (renderSeq !== trackedOrderRenderSeq) return;
        if (roadRoute?.geometry?.coordinates) {
            const latLngs = roadRoute.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
            trackedOrderRouteLayer = L.polyline(latLngs, {
                color: '#16a34a',
                weight: 4,
                opacity: 0.8
            }).addTo(map);
        }
    }

    const statusMeta = getOrderStatusMeta(order.status);
    const statusEl = document.getElementById('routePackageStatus');
    statusEl.textContent = `${statusMeta.icon} ${statusMeta.label}`;

    const nextStop = ['accepted'].includes(String(order.status || '').toLowerCase())
        ? trackedOrderPickupPoint
        : ['picked_up', 'on_the_way'].includes(String(order.status || '').toLowerCase())
            ? trackedOrderDropPoint
            : null;

    if (currentRiderPoint && nextStop) {
        const progressRoute = await fetchRoadRoute(currentRiderPoint, nextStop);
        if (renderSeq !== trackedOrderRenderSeq) return;
        if (progressRoute?.geometry?.coordinates) {
            const progressLatLngs = progressRoute.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
            trackedOrderProgressLayer = L.polyline(progressLatLngs, {
                color: '#2563eb',
                weight: 3,
                opacity: 0.9
            }).addTo(map);
        }

        const now = Date.now();
        if (!lastTrackingEtaAt || (now - lastTrackingEtaAt) > 15000) {
            if (progressRoute) {
                const etaMin = Math.max(1, Math.round(Number(progressRoute.duration || 0) / 60));
                const etaKm = Math.max(0.1, Number(progressRoute.distance || 0) / 1000);
                lastTrackingEtaText = `~${etaMin} min`;
                lastTrackingDistanceText = `${etaKm.toFixed(1)} km`;
            } else {
                lastTrackingEtaText = '-';
                lastTrackingDistanceText = '-';
            }
            lastTrackingEtaAt = now;
        }
        document.getElementById('routeEta').textContent = lastTrackingEtaText;
        document.getElementById('routeDistance').textContent = lastTrackingDistanceText;
    } else {
        document.getElementById('routeEta').textContent = statusMeta.step >= 4 ? 'Completed' : '-';
        document.getElementById('routeDistance').textContent = statusMeta.step >= 4 ? '0.0 km' : '-';
    }

    if (fitView) {
        const layers = [];
        if (trackedOrderRouteLayer) layers.push(trackedOrderRouteLayer);
        if (trackedOrderProgressLayer) layers.push(trackedOrderProgressLayer);
        if (trackedOrderPickupMarker) layers.push(trackedOrderPickupMarker);
        if (trackedOrderDropMarker) layers.push(trackedOrderDropMarker);
        fitMapToLayers(layers, { padding: [36, 36], maxZoom: 17 });
    }
}

function parseLatLng(coords = null) {
    if (!coords) return null;

    if (Array.isArray(coords) && coords.length >= 2) {
        const first = Number(coords[0]);
        const second = Number(coords[1]);
        if (!Number.isFinite(first) || !Number.isFinite(second)) return null;
        if (Math.abs(first) <= 90 && Math.abs(second) <= 180) return { lat: first, lng: second };
        if (Math.abs(second) <= 90 && Math.abs(first) <= 180) return { lat: second, lng: first };
        return null;
    }

    if (typeof coords === 'string') {
        const raw = coords.trim();
        if (!raw) return null;
        try {
            const parsed = JSON.parse(raw);
            return parseLatLng(parsed);
        } catch (error) {
            const parts = raw.split(',').map((value) => Number(value.trim()));
            if (parts.length >= 2) return parseLatLng(parts);
        }
        return null;
    }

    if (typeof coords === 'object') {
        if (Array.isArray(coords.coordinates)) {
            return parseLatLng(coords.coordinates);
        }
        const lat = Number(coords.latitude ?? coords.lat);
        const lng = Number(coords.longitude ?? coords.lng ?? coords.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        return { lat, lng };
    }

    return null;
}

function getRestaurantAddress(order = {}) {
    return order.restaurantAddress || order.pickupAddress || order.pickupLocation || order.restaurantLocation || 'N/A';
}

function getCustomerAddress(order = {}) {
    return order.customerAddress || order.deliveryAddress || order.deliveryLocation || order.dropLocation || 'N/A';
}

async function resolveOrderPoint(order = {}, type = 'pickup', fallbackAddress = '') {
    const coordinateCandidates = type === 'pickup'
        ? [
            order.restaurantCoordinates,
            order.pickupCoordinates,
            order.restaurant?.coordinates,
            order.pickup?.coordinates
        ]
        : [
            order.customerCoordinates,
            order.deliveryCoordinates,
            order.dropCoordinates,
            order.customer?.coordinates,
            order.delivery?.coordinates
        ];

    for (const candidate of coordinateCandidates) {
        const point = parseLatLng(candidate);
        if (point) return point;
    }

    return geocodeAddress(fallbackAddress || '');
}

function getDistanceMeters(lat1, lng1, lat2, lng2) {
    const toRad = (v) => (v * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

async function sendRiderLocationUpdate(lat, lng, address = '', force = false) {
    const now = Date.now();
    const minIntervalMs = 8000;
    const minDistanceMeters = 20;
    const shouldSendHeartbeat =
        riderSocket?.connected &&
        isRiderOnlineInUI() &&
        (!lastHeartbeatSentAt || (now - lastHeartbeatSentAt) >= RIDER_HEARTBEAT_INTERVAL_MS);

    if (shouldSendHeartbeat) {
        riderSocket.emit('rider_heartbeat');
        lastHeartbeatSentAt = now;
    }

    if (!force && lastLocationSentAt && (now - lastLocationSentAt) < minIntervalMs) {
        return;
    }

    if (!force && lastSentCoords) {
        const moved = getDistanceMeters(lastSentCoords.lat, lastSentCoords.lng, lat, lng);
        if (moved < minDistanceMeters) return;
    }

    try {
        const payload = {
            latitude: lat,
            longitude: lng,
            Location: address || riderData?.Location || ''
        };
        await authFetch('/api/rider/location', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (riderSocket?.connected && isRiderOnlineInUI()) {
            riderSocket.emit('rider_location_ping', {
                latitude: lat,
                longitude: lng,
                direction: riderData?.direction || ''
            });
            riderSocket.emit('rider_heartbeat');
            lastHeartbeatSentAt = now;
        }
        lastLocationSentAt = now;
        lastSentCoords = { lat, lng };
    } catch (error) {
        // Keep map tracking functional even if location API temporarily fails.
    }
}

async function geocodeAddress(address = '') {
    const q = String(address || '').trim();
    if (!q) return null;
    try {
        const response = await authFetch(`/api/rider/map/geocode?address=${encodeURIComponent(q)}`);
        if (!response.ok) return null;
        const result = await response.json();
        const lat = Number(result?.coordinates?.latitude);
        const lng = Number(result?.coordinates?.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        return { lat, lng };
    } catch (error) {
        return null;
    }
}

async function resolveIncomingPoint(payload = {}, type) {
    if (type === 'pickup') {
        return parseLatLng(payload.pickupCoordinates) || await geocodeAddress(payload.pickupLocation || '');
    }
    return parseLatLng(payload.dropCoordinates) || await geocodeAddress(payload.dropLocation || '');
}

async function fetchRoadRoute(startPoint, endPoint) {
    if (!startPoint || !endPoint) return null;
    try {
        const url = `https://router.project-osrm.org/route/v1/driving/${encodeURIComponent(startPoint.lng)},${encodeURIComponent(startPoint.lat)};${encodeURIComponent(endPoint.lng)},${encodeURIComponent(endPoint.lat)}?overview=full&geometries=geojson`;
        const response = await fetch(url);
        if (!response.ok) {
            return {
                geometry: {
                    coordinates: [
                        [startPoint.lng, startPoint.lat],
                        [endPoint.lng, endPoint.lat]
                    ]
                },
                distance: getDistanceMeters(startPoint.lat, startPoint.lng, endPoint.lat, endPoint.lng),
                duration: 0,
                isFallback: true
            };
        }
        const data = await response.json();
        const route = Array.isArray(data?.routes) ? data.routes[0] : null;
        if (!route?.geometry?.coordinates) {
            return {
                geometry: {
                    coordinates: [
                        [startPoint.lng, startPoint.lat],
                        [endPoint.lng, endPoint.lat]
                    ]
                },
                distance: getDistanceMeters(startPoint.lat, startPoint.lng, endPoint.lat, endPoint.lng),
                duration: 0,
                isFallback: true
            };
        }
        return route;
    } catch (error) {
        return {
            geometry: {
                coordinates: [
                    [startPoint.lng, startPoint.lat],
                    [endPoint.lng, endPoint.lat]
                ]
            },
            distance: getDistanceMeters(startPoint.lat, startPoint.lng, endPoint.lat, endPoint.lng),
            duration: 0,
            isFallback: true
        };
    }
}

async function drawIncomingOrderRoute(payload = {}) {
    const mapEl = document.getElementById('orderRequestMap');
    if (!mapEl || typeof L === 'undefined') return;

    if (!incomingOrderMap) {
        const initialPoint = currentRiderPoint || getLastKnownLocation();
        incomingOrderMap = L.map('orderRequestMap', {
            zoomControl: true,
            attributionControl: true
        }).setView(
            initialPoint ? [initialPoint.lat, initialPoint.lng] : [0, 0],
            initialPoint ? LIVE_MAP_FOCUS_ZOOM : 2
        );

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '© OpenStreetMap contributors'
        }).addTo(incomingOrderMap);
    }

    if (incomingRouteLayer) incomingOrderMap.removeLayer(incomingRouteLayer);
    if (incomingPickupMarker) incomingOrderMap.removeLayer(incomingPickupMarker);
    if (incomingDropMarker) incomingOrderMap.removeLayer(incomingDropMarker);
    if (incomingRiderMarker) incomingOrderMap.removeLayer(incomingRiderMarker);
    if (incomingRiderToPickupLayer) incomingOrderMap.removeLayer(incomingRiderToPickupLayer);

    setOrderRequestStatus('Loading route map...');

    const [pickupPoint, dropPoint] = await Promise.all([
        resolveIncomingPoint(payload, 'pickup'),
        resolveIncomingPoint(payload, 'drop')
    ]);

    if (pickupPoint) {
        incomingPickupMarker = L.marker([pickupPoint.lat, pickupPoint.lng]).addTo(incomingOrderMap)
            .bindPopup('Pickup');
    }

    if (dropPoint) {
        incomingDropMarker = L.marker([dropPoint.lat, dropPoint.lng]).addTo(incomingOrderMap)
            .bindPopup('Delivery');
    }

    if (pickupPoint && dropPoint) {
        const roadRoute = await fetchRoadRoute(pickupPoint, dropPoint);
        if (roadRoute) {
            const latLngs = roadRoute.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
            incomingRouteLayer = L.polyline(latLngs, {
                color: '#16a34a',
                weight: 4,
                opacity: 0.8
            }).addTo(incomingOrderMap);

            const km = (Number(roadRoute.distance || 0) / 1000).toFixed(1);
            const mins = Math.max(1, Math.round(Number(roadRoute.duration || 0) / 60));
            setOrderRequestStatus(`Green: Pickup -> Delivery (${km} km, ~${mins} min).`);
        } else {
            setOrderRequestStatus('Road route unavailable for pickup to delivery.');
        }

        if (currentRiderPoint) {
            incomingRiderMarker = L.marker([currentRiderPoint.lat, currentRiderPoint.lng], { icon: createRiderIcon() }).addTo(incomingOrderMap)
                .bindPopup('Your Location');
            const riderToPickupRoute = await fetchRoadRoute(currentRiderPoint, pickupPoint);
            if (riderToPickupRoute?.geometry?.coordinates) {
                const riderToPickupLatLngs = riderToPickupRoute.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
                incomingRiderToPickupLayer = L.polyline(riderToPickupLatLngs, {
                    color: '#2563eb',
                    weight: 3,
                    opacity: 0.85
                }).addTo(incomingOrderMap);
                setOrderRequestStatus(`${document.getElementById('orderRequestStatus').textContent} Blue: You -> Pickup.`);
            } else {
                setOrderRequestStatus(`${document.getElementById('orderRequestStatus').textContent} Rider-to-pickup road route unavailable.`);
            }
        }

        const layers = [];
        if (incomingRouteLayer) layers.push(incomingRouteLayer);
        if (incomingRiderToPickupLayer) layers.push(incomingRiderToPickupLayer);
        if (layers.length > 0) {
            const group = L.featureGroup(layers);
            incomingOrderMap.fitBounds(group.getBounds(), { padding: [30, 30] });
        }
    } else if (pickupPoint || dropPoint) {
        const onePoint = pickupPoint || dropPoint;
        incomingOrderMap.setView([onePoint.lat, onePoint.lng], 15);
        setOrderRequestStatus('Only one location found. You can still accept or reject.');
    } else {
        const fallbackPoint = currentRiderPoint || getLastKnownLocation();
        if (fallbackPoint) {
            incomingOrderMap.setView([fallbackPoint.lat, fallbackPoint.lng], LIVE_MAP_FOCUS_ZOOM);
        } else {
            incomingOrderMap.setView([0, 0], 2);
        }
        setOrderRequestStatus('Route map unavailable for this order.');
    }

    setTimeout(() => incomingOrderMap.invalidateSize(), 50);
}

function getCurrentPosition(options = {}) {
    const geoOptions = {
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 60000,
        ...options
    };
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            reject(new Error('Geolocation not supported'));
            return;
        }
        navigator.geolocation.getCurrentPosition(
            resolve,
            reject,
            geoOptions
        );
    });
}

function saveLastKnownLocation(lat, lng) {
    if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return;
    try {
        localStorage.setItem(LAST_KNOWN_LOCATION_KEY, JSON.stringify({
            lat: Number(lat),
            lng: Number(lng),
            updatedAt: Date.now()
        }));
    } catch (error) {
        // Ignore storage failures.
    }
}

function getLastKnownLocation() {
    try {
        const raw = localStorage.getItem(LAST_KNOWN_LOCATION_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        const lat = Number(parsed?.lat);
        const lng = Number(parsed?.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        return { lat, lng };
    } catch (error) {
        return null;
    }
}

function stopLocationTracking() {
    if (locationWatchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(locationWatchId);
        locationWatchId = null;
    }
}

function startLocationTracking() {
    if (!navigator.geolocation || locationWatchId !== null) return;

    locationWatchId = navigator.geolocation.watchPosition(
        async (position) => {
            const lat = position.coords.latitude;
            const lng = position.coords.longitude;
            const accuracy = position.coords.accuracy;
            currentRiderPoint = { lat, lng };
            saveLastKnownLocation(lat, lng);

            if (map) {
                await updateMapMarker(lat, lng, accuracy);
            } else {
                await sendRiderLocationUpdate(lat, lng, '', false);
            }
        },
        (error) => {
            console.error('Live location tracking error:', error);
        },
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
}

async function updateMapMarker(lat, lng, accuracy = null, options = {}) {
    const {
        focusMap = false,
        forcePopup = false,
        zoomLevel = RIDER_MAP_IMPLICIT_ZOOM
    } = options;
    currentRiderPoint = { lat, lng };
    saveLastKnownLocation(lat, lng);
    if (!map) return;

    let popupHtml = `
        <b>Current Location</b><br>
        Lat: ${Number(lat).toFixed(6)}, Lng: ${Number(lng).toFixed(6)}
    `;
    let resolvedAddress = '';
    if (Number.isFinite(accuracy)) {
        popupHtml += `<br>Accuracy: ±${Math.round(accuracy)} m`;
    }

    if (!riderMarker) {
        riderMarker = L.marker([lat, lng], { icon: createRiderIcon() }).addTo(map);
    } else {
        riderMarker.setLatLng([lat, lng]);
    }
    riderMarker.bindPopup(popupHtml);

    if (focusMap) {
        map.setView([lat, lng], zoomLevel);
    }
    if (forcePopup) {
        riderMarker.openPopup();
    }

    try {
        const response = await authFetch(`/api/rider/map/reverse-geocode?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`);
        if (response.ok) {
            const data = await response.json();
            if (data?.address) {
                resolvedAddress = data.address;
                popupHtml = `<b>Current Location</b><br>${data.address}`;
                popupHtml += `<br>Lat: ${Number(lat).toFixed(6)}, Lng: ${Number(lng).toFixed(6)}`;
                if (Number.isFinite(accuracy)) {
                    popupHtml += `<br>Accuracy: ±${Math.round(accuracy)} m`;
                }
            }
        }
        if (!resolvedAddress) {
            popupHtml = `<b>Current Location</b><br>Lat: ${Number(lat).toFixed(6)}, Lng: ${Number(lng).toFixed(6)}`;
            if (Number.isFinite(accuracy)) {
                popupHtml += `<br>Accuracy: ±${Math.round(accuracy)} m`;
            }
        }
    } catch (error) {
        console.error('Geocoding error:', error);
    }

    if (riderMarker) {
        riderMarker.bindPopup(popupHtml);
        if (forcePopup) riderMarker.openPopup();
    }

    await sendRiderLocationUpdate(lat, lng, resolvedAddress);
    if (trackedOrderId && ordersIndex[trackedOrderId]) {
        await renderTrackedOrderMap(ordersIndex[trackedOrderId], false);
    }
}

async function initMap() {
    if (map) {
        setTimeout(() => map.invalidateSize(), 0);
    } else if (!mapInitPromise) {
        mapInitPromise = (async () => {
            map = L.map('mapContainer');

            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '© OpenStreetMap contributors'
            }).addTo(map);

            L.control.scale().addTo(map);

            const initialPoint = currentRiderPoint || getLastKnownLocation();
            if (initialPoint) {
                map.setView([initialPoint.lat, initialPoint.lng], RIDER_MAP_IMPLICIT_ZOOM);
            } else {
                map.setView([0, 0], 2);
            }
            return map;
        })();
    }

    if (!map && mapInitPromise) {
        try {
            await mapInitPromise;
        } finally {
            mapInitPromise = null;
        }
    } else {
        mapInitPromise = null;
    }

    try {
        const position = await getCurrentPosition({
            enableHighAccuracy: false,
            timeout: 8000,
            maximumAge: 60000
        });
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const accuracy = position.coords.accuracy;
        setTimeout(() => map.invalidateSize(), 0);
        await updateMapMarker(lat, lng, accuracy, {
            focusMap: true,
            forcePopup: true,
            zoomLevel: LIVE_MAP_FOCUS_ZOOM
        });
        startLocationTracking();
    } catch (error) {
        console.error('Could not read current location:', error);
        setTimeout(() => map.invalidateSize(), 0);
        alert('Unable to fetch current location right now. Please allow location permission and tap "My Location".');
    }
}

async function refreshLocation() {
    if (!map) {
        await initMap();
        return;
    }

    try {
        const position = await getCurrentPosition({
            enableHighAccuracy: false,
            timeout: 8000,
            maximumAge: 60000
        });
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const accuracy = position.coords.accuracy;
        await updateMapMarker(lat, lng, accuracy, {
            focusMap: true,
            forcePopup: true,
            zoomLevel: LIVE_MAP_FOCUS_ZOOM
        });
        startLocationTracking();
    } catch (error) {
        alert('Could not get current location.');
    }
}

function panMap(direction) {
    if (!map) return;
    const offset = 150;
    if (direction === 'north') map.panBy([0, -offset]);
    if (direction === 'south') map.panBy([0, offset]);
    if (direction === 'east') map.panBy([offset, 0]);
    if (direction === 'west') map.panBy([-offset, 0]);
}


if (typeof window !== 'undefined') {
    const bindGlobal = (name, getter, setter) => {
        Object.defineProperty(window, name, {
            configurable: true,
            enumerable: true,
            get: getter,
            set: setter
        });
    };

    bindGlobal('map', () => map, (value) => { map = value; });
    bindGlobal('currentRiderPoint', () => currentRiderPoint, (value) => { currentRiderPoint = value; });
    bindGlobal('trackedOrderId', () => trackedOrderId, (value) => { trackedOrderId = value; });
    bindGlobal('trackedOrderPickupPoint', () => trackedOrderPickupPoint, (value) => { trackedOrderPickupPoint = value; });
    bindGlobal('trackedOrderDropPoint', () => trackedOrderDropPoint, (value) => { trackedOrderDropPoint = value; });

    window.RIDER_MAP_IMPLICIT_ZOOM = RIDER_MAP_IMPLICIT_ZOOM;
    window.LIVE_MAP_FOCUS_ZOOM = LIVE_MAP_FOCUS_ZOOM;

    Object.assign(window, {
        createPinIcon,
        createRiderIcon,
        clearTrackedOrderLayers,
        fitMapToLayers,
        renderTrackedOrderMap,
        parseLatLng,
        getRestaurantAddress,
        getCustomerAddress,
        resolveOrderPoint,
        getDistanceMeters,
        sendRiderLocationUpdate,
        geocodeAddress,
        resolveIncomingPoint,
        fetchRoadRoute,
        drawIncomingOrderRoute,
        getCurrentPosition,
        saveLastKnownLocation,
        getLastKnownLocation,
        stopLocationTracking,
        startLocationTracking,
        updateMapMarker,
        initMap,
        refreshLocation,
        panMap
    });
}

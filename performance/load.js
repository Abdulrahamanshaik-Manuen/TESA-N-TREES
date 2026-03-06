import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = 'http://localhost:3000';  // Or your actual IP/port
const BRAND = "teasntrees";

export const options = {
    stages: [
        { duration: '10s', target: 10 },   // 10 riders join
        { duration: '20s', target: 30 },   // increase to 30 riders
        { duration: '20s', target: 30 },   // keep 30 riders
        { duration: '10s', target: 0 },    // stop
    ],
    thresholds: {
        checks: ['rate>0.99'],
        http_req_duration: ['p(95)<500'],
    },
};

export default function () {

    const params = {
        headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer YOUR_RIDER_TOKEN'
        }
    };

    const riderOrdersAPI = BASE_URL + '/api/' + BRAND + 'k6/rider/orders';

    const res = http.get(riderOrdersAPI, params);

    check(res, {
        'Rider Orders API status 200': (r) => r.status === 200,
    });

    sleep(1);
}



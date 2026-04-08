import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const RIDER_LOGIN_URL = `${BASE_URL}/api/rider/login`;
const RIDER_DOCUMENTS_URL = `${BASE_URL}/api/rider/documents`;

const DEFAULT_TEST_RIDER_PHONES = [
    '9876543210',
    '9876543211',
    '9876543212',
];

const RIDER_PHONE = String(__ENV.RIDER_PHONE || '').trim();
const RIDER_PHONES = String(__ENV.RIDER_PHONES || '')
    .split(',')
    .map((phone) => String(phone || '').trim())
    .filter(Boolean);

export const options = {
    stages: [
        { duration: '10s', target: 1 },
        { duration: '20s', target: 1 },
        { duration: '20s', target: 1 },
        { duration: '10s', target: 0 },
    ],
    thresholds: {
        checks: ['rate>0.95'],
        http_req_duration: ['p(95)<3000'],
    },
};

function getJsonRequest(body, extraHeaders = {}) {
    return {
        body: JSON.stringify(body),
        params: {
            headers: {
                'Content-Type': 'application/json',
                'x-load-test': 'true',
                ...extraHeaders,
            },
            timeout: '20s',
        },
    };
}

function logFailure(label, res) {
    if (res.status >= 400 || res.error) {
        const errorCode = res.error_code ? ` error_code=${res.error_code}` : '';
        const error = res.error ? ` error=${res.error}` : '';
        console.error(
            `[k6] ${label} status=${res.status || 'NO_RESPONSE'}${errorCode}${error} vu=${__VU} iter=${__ITER} body=${String(res.body || '').slice(0, 300)}`
        );
    }
}

function getJsonValue(res, path) {
    try {
        return path ? res.json(path) : res.json();
    } catch (error) {
        return undefined;
    }
}

function isSuccessJson(res) {
    return getJsonValue(res, 'success') === true;
}

function getDeleteTargetPhone() {
    if (RIDER_PHONES.length > 0) {
        const index = __ITER % RIDER_PHONES.length;
        return RIDER_PHONES[index];
    }

    if (RIDER_PHONE) {
        return RIDER_PHONE;
    }

    if (DEFAULT_TEST_RIDER_PHONES.length > 0) {
        const index = __ITER % DEFAULT_TEST_RIDER_PHONES.length;
        return DEFAULT_TEST_RIDER_PHONES[index];
    }

    return '';
}

function loginRiderForDelete(phone) {
    if (!phone) {
        return null;
    }

    const sendOtpRequest = getJsonRequest({
        phone,
        action: 'send_otp',
        testMode: true,
    });
    const sendOtpRes = http.post(RIDER_LOGIN_URL, sendOtpRequest.body, sendOtpRequest.params);

    check(sendOtpRes, {
        'POST /api/rider/login send_otp reachable': (r) => r.status > 0,
        'POST /api/rider/login send_otp success': (r) => r.status === 200,
        'POST /api/rider/login send_otp returns otp': (r) => r.status === 200 && typeof getJsonValue(r, 'otp') !== 'undefined',
    });

    if (sendOtpRes.status !== 200) {
        logFailure('/api/rider/login send_otp', sendOtpRes);
        return null;
    }

    const otp = getJsonValue(sendOtpRes, 'otp');
    if (!otp) {
        console.error('[k6] /api/rider/login send_otp returned no otp for load test');
        return null;
    }

    const loginRequest = getJsonRequest({
        phone,
        otp,
        testMode: true,
    });
    const loginRes = http.post(RIDER_LOGIN_URL, loginRequest.body, loginRequest.params);

    check(loginRes, {
        'POST /api/rider/login reachable': (r) => r.status > 0,
        'POST /api/rider/login success': (r) => r.status === 200,
        'POST /api/rider/login returns token': (r) => r.status === 200 && typeof getJsonValue(r, 'token') === 'string',
    });

    if (loginRes.status !== 200) {
        logFailure('/api/rider/login', loginRes);
        return null;
    }

    return getJsonValue(loginRes, 'token');
}

export default function () {
    const deletePhone = getDeleteTargetPhone();
    const riderToken = loginRiderForDelete(deletePhone);
    if (!riderToken) {
        if (!deletePhone) {
            console.error('[k6] could not find any rider phone for load test');
        }
        sleep(1);
        return;
    }

    const documentsRes = http.get(RIDER_DOCUMENTS_URL, {
        headers: {
            'x-load-test': 'true',
            Authorization: `Bearer ${riderToken}`,
        },
        timeout: '20s',
    });

    check(documentsRes, {
        'GET /api/rider/documents reachable': (r) => r.status > 0,
        'GET /api/rider/documents success': (r) => r.status === 200,
        'GET /api/rider/documents returns success': (r) => r.status === 200 && isSuccessJson(r),
        'GET /api/rider/documents has documents': (r) => r.status === 200 && typeof getJsonValue(r, 'documents') === 'object',
    });

    if (documentsRes.status !== 200) {
        logFailure('/api/rider/documents', documentsRes);
    }

    sleep(1);
}

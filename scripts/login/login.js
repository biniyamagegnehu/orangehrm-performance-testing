import http from 'k6/http';
import { check } from 'k6';
import { Rate, Trend } from 'k6/metrics';

// Custom metrics for the end-to-end login transaction
const loginTransactionDuration = new Trend('login_transaction_duration', true);
const loginSuccessRate = new Rate('login_success_rate');

const DEFAULT_BASE_URL = 'http://localhost/orangehrm/web/index.php';
const BASE_URL = (__ENV.OHRM_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
const USERNAME = __ENV.OHRM_USERNAME || '';
const PASSWORD = __ENV.OHRM_PASSWORD || '';

// Initial smoke test configuration (1 VU, 1 iteration) with provisional thresholds.
// Adjust thresholds after collecting baseline measurements.
export const options = {
    vus: 1,
    iterations: 1,
    tags: {
        module: 'login',
    },
    thresholds: {
        http_req_failed: ['rate<0.01'],
        checks: ['rate>0.99'],
        login_success_rate: ['rate>0.99'],
        login_transaction_duration: ['p(95)<1500'],
    },
};

function inspectCredentialShape(value) {
    return {
        present: Boolean(value && value.length > 0),
        length: value ? value.length : 0,
        edgeWhitespace: value ? /^\s|\s$/.test(value) : false,
        controlChars: value ? /[\x00-\x1f\x7f]/.test(value) : false,
    };
}

export function setup() {
    const userShape = inspectCredentialShape(USERNAME);
    const passShape = inspectCredentialShape(PASSWORD);

    console.info(
        `Credential diagnostics: baseUrlPresent=${Boolean(__ENV.OHRM_BASE_URL)}, ` +
            `usernamePresent=${userShape.present} (len=${userShape.length}, edgeWhitespace=${userShape.edgeWhitespace}, controlChars=${userShape.controlChars}), ` +
            `passwordPresent=${passShape.present} (len=${passShape.length}, edgeWhitespace=${passShape.edgeWhitespace}, controlChars=${passShape.controlChars})`
    );

    if (!USERNAME || !PASSWORD) {
        throw new Error(
            'Missing required environment variables: OHRM_USERNAME and OHRM_PASSWORD must be set.'
        );
    }
}

/**
 * Extract the CSRF token from OrangeHRM's <auth-login :token="&quot;...&quot;">
 * Vue component prop, with a fallback for standard hidden _token inputs.
 */
function extractCsrfToken(html) {
    if (!html) {
        return null;
    }

    const vuePropMatch = html.match(/:token=["'](?:&quot;|")([^"&']+)(?:&quot;|")["']/);
    if (vuePropMatch && vuePropMatch[1]) {
        return vuePropMatch[1];
    }

    const inputMatch = html.match(/name=["']_token["'][^>]*value=["']([^"']+)["']/i);
    if (inputMatch && inputMatch[1]) {
        return inputMatch[1];
    }

    return null;
}

function extractAuthError(html) {
    if (!html) {
        return null;
    }

    const errorMatch = html.match(/:error="([^"]+)"/);
    if (!errorMatch || !errorMatch[1]) {
        return null;
    }

    const decoded = errorMatch[1].replace(/&quot;/g, '"');
    try {
        const parsed = JSON.parse(decoded);
        return {
            code: parsed.error || 'unknown',
            message: parsed.message || 'Unknown authentication error',
        };
    } catch (_) {
        return {
            code: 'unparsed',
            message: decoded,
        };
    }
}

function resolveRedirectUrl(baseUrl, locationHeader) {
    if (!locationHeader) {
        return null;
    }
    if (/^https?:\/\//i.test(locationHeader)) {
        return locationHeader;
    }
    const originMatch = baseUrl.match(/^(https?:\/\/[^/]+)/i);
    if (!originMatch) {
        return locationHeader;
    }
    if (locationHeader.startsWith('/')) {
        return `${originMatch[1]}${locationHeader}`;
    }
    return `${baseUrl}/${locationHeader}`;
}

export default function () {
    const txStart = Date.now();
    let transactionSucceeded = false;
    const jar = http.cookieJar();

    try {
        // 1. Request the OrangeHRM login page
        const loginPageRes = http.get(`${BASE_URL}/auth/login`, {
            tags: {
                module: 'login',
                operation: 'login_page',
            },
        });

        const loginPageOk = check(loginPageRes, {
            'login page returns HTTP 200': (r) => r.status === 200,
            'login page is HTML': (r) =>
                Boolean(r.headers['Content-Type'] && r.headers['Content-Type'].includes('text/html')),
            'login page renders auth-login component': (r) =>
                Boolean(r.body && r.body.includes('<auth-login')),
        });

        if (!loginPageOk) {
            console.error(
                `Login page check failed (status=${loginPageRes.status}, url=${loginPageRes.url}). Stopping iteration.`
            );
            return;
        }

        const cookiesBeforeAuth = jar.cookiesForURL(`${BASE_URL}/auth/validate`);
        const hasSessionCookieBeforeAuth = Boolean(
            cookiesBeforeAuth._orangehrm && cookiesBeforeAuth._orangehrm.length > 0
        );
        check(hasSessionCookieBeforeAuth, {
            'session cookie established before authentication': (ok) => ok === true,
        });

        // 2. Extract the CSRF token safely without logging sensitive values
        const csrfToken = extractCsrfToken(loginPageRes.body);
        const tokenExtracted = check(csrfToken, {
            'CSRF token extracted from login page': (t) => typeof t === 'string' && t.length > 0,
        });

        if (!tokenExtracted) {
            console.error('Failed to extract CSRF token from login page HTML. Stopping iteration.');
            return;
        }

        // 3. Submit login credentials without auto-redirect so we can inspect the redirect hop
        const formPayload = {
            _token: csrfToken,
            username: USERNAME,
            password: PASSWORD,
        };
        const postRes = http.post(
            `${BASE_URL}/auth/validate`,
            formPayload,
            {
                redirects: 0,
                tags: {
                    module: 'login',
                    operation: 'authentication',
                },
            }
        );

        const redirectHistory = [`POST /auth/validate -> ${postRes.status}`];
        let authRes = postRes;
        let hops = 0;

        while (authRes.status >= 300 && authRes.status < 400 && hops < 5) {
            const location = authRes.headers['Location'] || authRes.headers['location'];
            const nextUrl = resolveRedirectUrl(BASE_URL, location);
            if (!nextUrl) {
                break;
            }
            hops += 1;
            authRes = http.get(nextUrl, {
                redirects: 0,
                tags: {
                    module: 'login',
                    operation: 'authentication',
                },
            });
            redirectHistory.push(`GET ${nextUrl} -> ${authRes.status}`);
        }

        const cookiesAfterAuth = jar.cookiesForURL(`${BASE_URL}/dashboard/index`);
        const hasSessionCookieAfterAuth = Boolean(
            cookiesAfterAuth._orangehrm && cookiesAfterAuth._orangehrm.length > 0
        );
        const authError = extractAuthError(authRes.body);

        const authOk = check(authRes, {
            'authentication redirect completes with HTTP 200': (r) => r.status === 200,
            'authentication redirects away from login page': (r) =>
                Boolean(r.url && !r.url.includes('/auth/login')),
            'authenticated response does not show login component': (r) =>
                Boolean(r.body && !r.body.includes('<auth-login')),
            'authenticated response does not contain login or CSRF error': () => !authError,
        });

        if (!authOk) {
            const errorSummary = authError
                ? `authError=${authError.code} (${authError.message})`
                : 'authError=none';
            console.error(
                `Authentication failed (status=${authRes.status}, finalUrl=${authRes.url}, ` +
                    `sessionCookieBefore=${hasSessionCookieBeforeAuth}, sessionCookieAfter=${hasSessionCookieAfterAuth}, ` +
                    `formFields=[${Object.keys(formPayload).join(',')}], ` +
                    `${errorSummary}, redirects=[${redirectHistory.join(' ; ')}]). Stopping iteration.`
            );
            return;
        }

        // 4. Request the authenticated dashboard page explicitly
        const dashboardRes = http.get(`${BASE_URL}/dashboard/index`, {
            tags: {
                module: 'login',
                operation: 'authenticated_dashboard',
            },
        });

        const dashboardOk = check(dashboardRes, {
            'dashboard returns HTTP 200': (r) => r.status === 200,
            'dashboard response is HTML': (r) =>
                Boolean(r.headers['Content-Type'] && r.headers['Content-Type'].includes('text/html')),
            'dashboard URL remains on dashboard route': (r) =>
                Boolean(r.url && r.url.includes('/dashboard/index') && !r.url.includes('/auth/login')),
            'dashboard renders authenticated app shell instead of login': (r) =>
                Boolean(
                    r.body &&
                        !r.body.includes('<auth-login') &&
                        r.body.includes('window.appGlobal')
                ),
        });

        if (!dashboardOk) {
            console.error(
                `Authenticated dashboard check failed (status=${dashboardRes.status}, url=${dashboardRes.url}).`
            );
            return;
        }

        transactionSucceeded = true;
    } finally {
        loginTransactionDuration.add(Date.now() - txStart);
        loginSuccessRate.add(transactionSucceeded);
    }
}

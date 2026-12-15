import http from 'k6/http';
import { check } from 'k6';
import {
    loginSuccessRate,
    loginTransactionDuration,
    recordHttpStatus,
} from './metrics.js';

export const DEFAULT_BASE_URL = 'http://localhost/orangehrm/web/index.php';
export const SESSION_COOKIE_NAME = '_orangehrm';

// Per-VU module state (isolated per VU in k6's execution model)
let vuAuthenticated = false;

export function getBaseUrl() {
    return (__ENV.OHRM_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

export function validateCredentialsEnv(username, password) {
    if (!username || !password) {
        throw new Error(
            'Missing required environment variables: OHRM_USERNAME and OHRM_PASSWORD must be set.'
        );
    }
}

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

/**
 * Authenticates the current VU against OrangeHRM 5.9.1 using its isolated
 * k6 cookie jar. Authentication requests are tagged with module='login' so
 * API module metrics remain separate.
 *
 * @param {string} baseUrl
 * @param {string} username
 * @param {string} password
 * @returns {boolean} true if the VU session is authenticated
 */
export function authenticateOrangeHRM(baseUrl, username, password, options = {}) {
    const suppressChecks = Boolean(options && options.suppressChecks);

    // Clear any lingering untracked session cookie before requesting /auth/login
    // so OrangeHRM renders the login form instead of redirecting to the dashboard.
    resetVuSession(baseUrl);

    const loginPageTags = {
        module: 'login',
        operation: 'login_page',
    };
    const loginPageRes = http.get(`${baseUrl}/auth/login`, {
        tags: loginPageTags,
    });
    recordHttpStatus(loginPageRes, loginPageTags);

    const loginPageOk = suppressChecks
        ? loginPageRes.status === 200 &&
          Boolean(loginPageRes.body && loginPageRes.body.includes('<auth-login'))
        : check(loginPageRes, {
              'auth: login page returns HTTP 200': (r) => r.status === 200,
              'auth: login page renders auth-login component': (r) =>
                  Boolean(r.body && r.body.includes('<auth-login')),
          });

    if (!loginPageOk) {
        console.error(`Auth login page failed (status=${loginPageRes.status}).`);
        return false;
    }

    const csrfToken = extractCsrfToken(loginPageRes.body);
    const tokenOk = suppressChecks
        ? typeof csrfToken === 'string' && csrfToken.length > 0
        : check(csrfToken, {
              'auth: CSRF token extracted': (t) => typeof t === 'string' && t.length > 0,
          });

    if (!tokenOk) {
        console.error('Auth failed: could not extract CSRF token.');
        return false;
    }

    const authTags = {
        module: 'login',
        operation: 'authentication',
    };
    const postRes = http.post(
        `${baseUrl}/auth/validate`,
        {
            _token: csrfToken,
            username: username,
            password: password,
        },
        {
            redirects: 0,
            tags: authTags,
        }
    );
    recordHttpStatus(postRes, authTags);

    let authRes = postRes;
    let hops = 0;
    while (authRes.status >= 300 && authRes.status < 400 && hops < 5) {
        const location = authRes.headers['Location'] || authRes.headers['location'];
        const nextUrl = resolveRedirectUrl(baseUrl, location);
        if (!nextUrl) {
            break;
        }
        hops += 1;
        authRes = http.get(nextUrl, {
            redirects: 0,
            tags: authTags,
        });
        recordHttpStatus(authRes, authTags);
    }

    const authError = extractAuthError(authRes.body);
    const authOk = suppressChecks
        ? authRes.status === 200 &&
          Boolean(authRes.url && !authRes.url.includes('/auth/login')) &&
          !authError
        : check(authRes, {
              'auth: login completes with HTTP 200': (r) => r.status === 200,
              'auth: redirects away from login page': (r) =>
                  Boolean(r.url && !r.url.includes('/auth/login')),
              'auth: no login or CSRF error returned': () => !authError,
          });

    if (!authOk) {
        vuAuthenticated = false;
        const errInfo = authError ? `${authError.code} (${authError.message})` : 'none';
        console.error(
            `Auth failed (status=${authRes.status}, url=${authRes.url}, error=${errInfo}).`
        );
        return false;
    }

    vuAuthenticated = true;
    return true;
}

export function hasSessionCookie(baseUrl) {
    const cookies = http.cookieJar().cookiesForURL(baseUrl);
    return Boolean(cookies[SESSION_COOKIE_NAME] && cookies[SESSION_COOKIE_NAME].length > 0);
}

export function resetVuSession(baseUrl) {
    vuAuthenticated = false;
    if (typeof baseUrl !== 'string') {
        return;
    }
    const trimmed = baseUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^/]+/i.test(trimmed)) {
        return;
    }
    const jar = http.cookieJar();
    if (typeof jar.delete === 'function') {
        jar.delete(trimmed, SESSION_COOKIE_NAME);
    }
}

export function isSessionExpiredResponse(res) {
    if (!res) {
        return false;
    }
    if (res.status === 401) {
        return true;
    }
    if (res.url && res.url.includes('/auth/login')) {
        return true;
    }
    if (
        res.status === 200 &&
        res.headers['Content-Type'] &&
        res.headers['Content-Type'].includes('text/html') &&
        res.body &&
        res.body.includes('<auth-login')
    ) {
        return true;
    }
    return false;
}

/**
 * Ensures the current VU has an active authenticated session, reusing its
 * existing cookie jar across iterations when noCookiesReset: true is set.
 *
 * @param {string} baseUrl
 * @param {string} username
 * @param {string} password
 * @returns {boolean}
 */
export function ensureAuthenticated(baseUrl, username, password, options = {}) {
    if (vuAuthenticated && hasSessionCookie(baseUrl)) {
        return true;
    }
    return authenticateOrangeHRM(baseUrl, username, password, options);
}

/**
 * Executes a read-only API request using the VU's authenticated session.
 * If the server indicates the session expired, re-authenticates and retries
 * the request at most once.
 *
 * @param {string} baseUrl
 * @param {string} username
 * @param {string} password
 * @param {Function} requestFn
 * @param {object} [options]
 * @returns {{ authenticated: boolean, res: object|null, retried: boolean }}
 */
export function executeAuthenticatedRequest(baseUrl, username, password, requestFn, options = {}) {
    if (!ensureAuthenticated(baseUrl, username, password, options)) {
        return { authenticated: false, res: null, retried: false };
    }

    let res = requestFn();
    if (!isSessionExpiredResponse(res)) {
        return { authenticated: true, res: res, retried: false };
    }

    // Session expired or invalidated: re-authenticate and retry once.
    resetVuSession(baseUrl);
    if (!authenticateOrangeHRM(baseUrl, username, password, options)) {
        return { authenticated: false, res: res, retried: true };
    }

    res = requestFn();
    return { authenticated: !isSessionExpiredResponse(res), res: res, retried: true };
}

/**
 * Executes a complete fresh OrangeHRM login transaction (login page -> CSRF ->
 * POST /auth/validate -> redirect -> GET /dashboard/index), clearing any prior
 * session cookie on the current VU so every login iteration is independent and
 * cannot leak an untracked session into a subsequently recycled VU.
 */
export function runLoginTransaction(baseUrl, username, password) {
    const txStart = Date.now();
    let transactionSucceeded = false;

    // Ensure a fresh unauthenticated state before starting the login transaction.
    resetVuSession(baseUrl);

    try {
        const loginPageTags = { module: 'login', operation: 'login_page' };
        const loginPageRes = http.get(`${baseUrl}/auth/login`, {
            tags: loginPageTags,
        });
        recordHttpStatus(loginPageRes, loginPageTags);

        const loginPageOk = check(loginPageRes, {
            'login page returns HTTP 200': (r) => r.status === 200,
            'login page is HTML': (r) =>
                Boolean(r.headers['Content-Type'] && r.headers['Content-Type'].includes('text/html')),
            'login page renders auth-login component': (r) =>
                Boolean(r.body && r.body.includes('<auth-login')),
        });

        if (!loginPageOk) {
            return false;
        }

        const csrfToken = extractCsrfToken(loginPageRes.body);
        const tokenExtracted = check(csrfToken, {
            'CSRF token extracted from login page': (t) => typeof t === 'string' && t.length > 0,
        });

        if (!tokenExtracted) {
            return false;
        }

        const authTags = { module: 'login', operation: 'authentication' };
        const postRes = http.post(
            `${baseUrl}/auth/validate`,
            {
                _token: csrfToken,
                username: username,
                password: password,
            },
            {
                redirects: 0,
                tags: authTags,
            }
        );
        recordHttpStatus(postRes, authTags);

        let authRes = postRes;
        let hops = 0;
        while (authRes.status >= 300 && authRes.status < 400 && hops < 5) {
            const location = authRes.headers['Location'] || authRes.headers['location'];
            const nextUrl = resolveRedirectUrl(baseUrl, location);
            if (!nextUrl) {
                break;
            }
            hops += 1;
            authRes = http.get(nextUrl, {
                redirects: 0,
                tags: authTags,
            });
            recordHttpStatus(authRes, authTags);
        }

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
            return false;
        }

        const dashboardTags = { module: 'login', operation: 'authenticated_dashboard' };
        const dashboardRes = http.get(`${baseUrl}/dashboard/index`, {
            tags: dashboardTags,
        });
        recordHttpStatus(dashboardRes, dashboardTags);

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
            return false;
        }

        transactionSucceeded = true;
        return true;
    } finally {
        resetVuSession(baseUrl);
        loginTransactionDuration.add(Date.now() - txStart);
        loginSuccessRate.add(transactionSucceeded);
    }
}

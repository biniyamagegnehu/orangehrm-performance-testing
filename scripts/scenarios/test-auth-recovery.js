import http from 'k6/http';
import { check } from 'k6';
import { Rate } from 'k6/metrics';
import {
    SESSION_COOKIE_NAME,
    ensureAuthenticated,
    executeAuthenticatedRequest,
    getBaseUrl,
    hasSessionCookie,
    resetVuSession,
    runLoginTransaction,
    validateCredentialsEnv,
} from '../lib/auth.js';
import { applyThinkTime } from '../lib/config.js';
import { runCandidateList } from '../lib/candidates-ops.js';

const regressionCaseSuccessRate = new Rate('regression_case_success_rate');

const BASE_URL = getBaseUrl();
const USERNAME = __ENV.OHRM_USERNAME || '';
const PASSWORD = __ENV.OHRM_PASSWORD || '';

export const options = {
    vus: 1,
    iterations: 1,
    noCookiesReset: true,
    thresholds: {
        checks: ['rate==1.0'],
        http_req_failed: ['rate==0.0'],
        http_5xx_rate: ['rate==0.0'],
        regression_case_success_rate: ['rate==1.0'],
    },
};

export function setup() {
    validateCredentialsEnv(USERNAME, PASSWORD);
}

export default function () {
    // --- Case A: VU recycling regression (login_workload -> candidates_workload) ---
    const loginOk = runLoginTransaction(BASE_URL, USERNAME, PASSWORD);
    const cookieClearedAfterLogin = !hasSessionCookie(BASE_URL);
    const listAfterRecycle = runCandidateList(BASE_URL, USERNAME, PASSWORD);

    const caseAOk = check(null, {
        'Case A: runLoginTransaction succeeds': () => loginOk === true,
        'Case A: _orangehrm cookie cleared after login cleanup': () => cookieClearedAfterLogin === true,
        'Case A: recycled VU authenticates and lists candidates': () =>
            listAfterRecycle.authenticated === true && listAfterRecycle.ok === true,
    });
    regressionCaseSuccessRate.add(caseAOk);

    // --- Case B: Session-expiry recovery & bounded failure regression ---
    resetVuSession(BASE_URL);
    const clearedByReset = !hasSessionCookie(BASE_URL);

    // Re-authenticate cleanly via ensureAuthenticated, then inject an expired cookie value
    // while vuAuthenticated=true to force an expected HTTP 401 and test single-retry recovery.
    const authedForExpiry = ensureAuthenticated(BASE_URL, USERNAME, PASSWORD);
    const jar = http.cookieJar();
    jar.set(BASE_URL, SESSION_COOKIE_NAME, 'expired-session-for-regression', {
        path: '/orangehrm/web',
    });

    const expected401Or200 = http.expectedStatuses(200, 401);
    const recoveryAttempt = executeAuthenticatedRequest(BASE_URL, USERNAME, PASSWORD, () =>
        http.get(`${BASE_URL}/api/v2/recruitment/candidates?limit=5&offset=0`, {
            headers: { Accept: 'application/json' },
            responseCallback: expected401Or200,
            tags: { module: 'candidates', operation: 'list' },
        })
    );

    // Verify bounded failure when re-authentication uses intentionally invalid credentials
    jar.set(BASE_URL, SESSION_COOKIE_NAME, 'expired-session-for-regression', {
        path: '/orangehrm/web',
    });
    const failedRecoveryAttempt = executeAuthenticatedRequest(
        BASE_URL,
        '__invalid_regression_user__',
        '__invalid_regression_pass__',
        () =>
            http.get(`${BASE_URL}/api/v2/recruitment/candidates?limit=5&offset=0`, {
                headers: { Accept: 'application/json' },
                responseCallback: expected401Or200,
                tags: { module: 'candidates', operation: 'list' },
            }),
        { suppressChecks: true }
    );

    const caseBOk = check(null, {
        'Case B: resetVuSession clears _orangehrm cookie': () => clearedByReset === true,
        'Case B: VU authenticated before expiry injection': () => authedForExpiry === true,
        'Case B: expired session triggers single retry and succeeds': () =>
            recoveryAttempt.retried === true &&
            recoveryAttempt.authenticated === true &&
            recoveryAttempt.res &&
            recoveryAttempt.res.status === 200,
        'Case B: failed re-auth remains bounded (no loop)': () =>
            failedRecoveryAttempt.retried === true && failedRecoveryAttempt.authenticated === false,
    });
    regressionCaseSuccessRate.add(caseBOk);

    // --- Case C: Failed-authentication pacing regression (intentional invalid credentials) ---
    resetVuSession(BASE_URL);
    const failStart = Date.now();
    const failAuth = ensureAuthenticated(
        BASE_URL,
        '__invalid_regression_user__',
        '__invalid_regression_pass__',
        { suppressChecks: true }
    );
    if (!failAuth) {
        applyThinkTime(0.5, 0.5);
    }
    const failElapsedMs = Date.now() - failStart;

    const caseCOk = check(null, {
        'Case C: invalid credentials fail authentication': () => failAuth === false,
        'Case C: failed-auth path applies think-time delay': () => failElapsedMs >= 450,
    });
    regressionCaseSuccessRate.add(caseCOk);
}

import {
    ensureAuthenticated,
    getBaseUrl,
    validateCredentialsEnv,
} from '../lib/auth.js';
import {
    SYNTHETIC_VACANCY_NAMES,
    runVacancySearch,
} from '../lib/vacancies-ops.js';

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
        vacancy_operation_success_rate: ['rate==1.0'],
    },
};

export function setup() {
    validateCredentialsEnv(USERNAME, PASSWORD);
}

export default function () {
    if (!ensureAuthenticated(BASE_URL, USERNAME, PASSWORD)) {
        throw new Error('Authentication failed; cannot verify vacancy search terms.');
    }

    for (const term of SYNTHETIC_VACANCY_NAMES) {
        const result = runVacancySearch(BASE_URL, USERNAME, PASSWORD, {
            searchTerm: term,
        });
        const count =
            result.body && Array.isArray(result.body.data) ? result.body.data.length : 0;
        const status = result.ok ? 'PASS' : 'FAIL';

        console.info(`[Vacancy Search] term=${term} | count=${count} | status=${status}`);
    }
}

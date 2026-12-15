import {
    ensureAuthenticated,
    getBaseUrl,
    validateCredentialsEnv,
} from '../lib/auth.js';
import {
    applyThinkTime,
    buildWorkloadOptions,
    getScenarioName,
} from '../lib/config.js';
import {
    buildThresholds,
    vacancyOperationSuccessRate,
} from '../lib/metrics.js';
import {
    runVacancyFilter,
    runVacancyList,
    runVacancyPagination,
    runVacancySearch,
    selectVacancyOperation,
} from '../lib/vacancies-ops.js';

const BASE_URL = getBaseUrl();
const USERNAME = __ENV.OHRM_USERNAME || '';
const PASSWORD = __ENV.OHRM_PASSWORD || '';
const SCENARIO_NAME = getScenarioName();

// Per-VU session reuse enabled via noCookiesReset: true inside buildWorkloadOptions.
export const options = buildWorkloadOptions('vacancies', {
    thresholds: buildThresholds('vacancies'),
});

export function setup() {
    validateCredentialsEnv(USERNAME, PASSWORD);
}

export default function () {
    // Each VU authenticates once into its own isolated k6 cookie jar.
    if (!ensureAuthenticated(BASE_URL, USERNAME, PASSWORD)) {
        vacancyOperationSuccessRate.add(false);
        console.error('Vacancies test aborted for iteration: VU authentication failed.');
        return;
    }

    // Offset search rotation by VU identity so concurrent VUs do not collide on iteration 0.
    const rotationIndex = (__VU - 1) + __ITER;

    if (SCENARIO_NAME === 'smoke') {
        const listResult = runVacancyList(BASE_URL, USERNAME, PASSWORD);
        const totalVacancies =
            listResult.body && listResult.body.meta ? listResult.body.meta.total : 0;

        runVacancyFilter(BASE_URL, USERNAME, PASSWORD, { totalVacancies });
        runVacancySearch(BASE_URL, USERNAME, PASSWORD, { rotationIndex });
        runVacancyPagination(BASE_URL, USERNAME, PASSWORD);
        return;
    }

    const operation = selectVacancyOperation();
    if (operation === 'list') {
        runVacancyList(BASE_URL, USERNAME, PASSWORD);
    } else if (operation === 'filter') {
        runVacancyFilter(BASE_URL, USERNAME, PASSWORD);
    } else if (operation === 'search') {
        runVacancySearch(BASE_URL, USERNAME, PASSWORD, { rotationIndex });
    } else {
        runVacancyPagination(BASE_URL, USERNAME, PASSWORD);
    }

    applyThinkTime();
}

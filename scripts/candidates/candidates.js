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
    candidateOperationSuccessRate,
} from '../lib/metrics.js';
import {
    runCandidateFilter,
    runCandidateList,
    runCandidatePagination,
    runCandidateSearch,
    selectCandidateOperation,
} from '../lib/candidates-ops.js';

const BASE_URL = getBaseUrl();
const USERNAME = __ENV.OHRM_USERNAME || '';
const PASSWORD = __ENV.OHRM_PASSWORD || '';
const SCENARIO_NAME = getScenarioName();

// Per-VU session reuse enabled via noCookiesReset: true inside buildWorkloadOptions.
export const options = buildWorkloadOptions('candidates', {
    thresholds: buildThresholds('candidates'),
});

export function setup() {
    validateCredentialsEnv(USERNAME, PASSWORD);
}

export default function () {
    // Each VU authenticates once into its own isolated k6 cookie jar.
    if (!ensureAuthenticated(BASE_URL, USERNAME, PASSWORD)) {
        candidateOperationSuccessRate.add(false);
        console.error('Candidates test aborted for iteration: VU authentication failed.');
        return;
    }

    // Offset search rotation by VU identity so concurrent VUs do not collide on iteration 0.
    const rotationIndex = (__VU - 1) + __ITER;

    if (SCENARIO_NAME === 'smoke') {
        const listResult = runCandidateList(BASE_URL, USERNAME, PASSWORD);
        const totalCandidates =
            listResult.body && listResult.body.meta ? listResult.body.meta.total : 0;

        runCandidateFilter(BASE_URL, USERNAME, PASSWORD, { totalCandidates });
        runCandidateSearch(BASE_URL, USERNAME, PASSWORD, { rotationIndex });
        runCandidatePagination(BASE_URL, USERNAME, PASSWORD);
        return;
    }

    const operation = selectCandidateOperation();
    if (operation === 'list') {
        runCandidateList(BASE_URL, USERNAME, PASSWORD);
    } else if (operation === 'filter') {
        runCandidateFilter(BASE_URL, USERNAME, PASSWORD);
    } else if (operation === 'search') {
        runCandidateSearch(BASE_URL, USERNAME, PASSWORD, { rotationIndex });
    } else {
        runCandidatePagination(BASE_URL, USERNAME, PASSWORD);
    }

    applyThinkTime();
}

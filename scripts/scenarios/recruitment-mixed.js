import {
    ensureAuthenticated,
    getBaseUrl,
    runLoginTransaction,
    validateCredentialsEnv,
} from '../lib/auth.js';
import {
    MAX_LOCAL_VUS,
    SUMMARY_TREND_STATS,
    applyThinkTime,
    getScenarioName,
    getThinkTimeConfig,
} from '../lib/config.js';
import {
    buildThresholds,
    candidateOperationSuccessRate,
    vacancyOperationSuccessRate,
} from '../lib/metrics.js';
import {
    runCandidateFilter,
    runCandidateList,
    runCandidatePagination,
    runCandidateSearch,
    selectCandidateOperation,
} from '../lib/candidates-ops.js';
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

const DURATION_PATTERN = /^(?:\d+(?:ms|s|m|h))+$/;

function parseTotalVusOverride(raw) {
    if (raw === undefined || raw === '') {
        return null;
    }
    if (!/^\d+$/.test(String(raw).trim())) {
        throw new Error(`Invalid OHRM_VUS="${raw}": must be a positive integer.`);
    }
    const value = Number.parseInt(String(raw).trim(), 10);
    if (!Number.isInteger(value) || value < 1) {
        throw new Error(`Invalid OHRM_VUS="${raw}": must be at least 1.`);
    }
    if (value > MAX_LOCAL_VUS) {
        throw new Error(
            `Unsafe OHRM_VUS=${value}: exceeds MAX_LOCAL_VUS (${MAX_LOCAL_VUS}). ` +
                `Total integrated VUs are capped at ${MAX_LOCAL_VUS}.`
        );
    }
    return value;
}

function validateDurationOverride(raw, envName) {
    if (raw === undefined || raw === '') {
        return null;
    }
    const trimmed = String(raw).trim();
    if (!DURATION_PATTERN.test(trimmed)) {
        throw new Error(
            `Invalid ${envName}="${raw}": expected a valid k6 duration (e.g., "30s", "5m", "15m").`
        );
    }
    return trimmed;
}

function getScenarioPeakVus(scenario) {
    if (typeof scenario.vus === 'number') {
        return scenario.vus;
    }
    let peak = typeof scenario.startVUs === 'number' ? scenario.startVUs : 0;
    if (Array.isArray(scenario.stages)) {
        for (const st of scenario.stages) {
            if (st.target > peak) {
                peak = st.target;
            }
        }
    }
    return peak;
}

/**
 * Enforces the total concurrent VU cap across all scenarios combined.
 * For soak, login_workload finishes at 2m30s before candidates/vacancies start at 2m30s,
 * so peak concurrency is max(loginPeak, candidatesPeak + vacanciesPeak).
 */
function assertIntegratedVuCap(scenarios, scenarioName) {
    const loginPeak = getScenarioPeakVus(scenarios.login_workload);
    const candPeak = getScenarioPeakVus(scenarios.candidates_workload);
    const vacPeak = getScenarioPeakVus(scenarios.vacancies_workload);

    const maxConcurrentVus =
        scenarioName === 'soak'
            ? Math.max(loginPeak, candPeak + vacPeak)
            : loginPeak + candPeak + vacPeak;

    if (maxConcurrentVus > MAX_LOCAL_VUS) {
        throw new Error(
            `Unsafe integrated VU allocation (${maxConcurrentVus}) in "${scenarioName}": ` +
                `exceeds MAX_LOCAL_VUS (${MAX_LOCAL_VUS}).`
        );
    }
    if (scenarioName === 'steady' && maxConcurrentVus > 3) {
        throw new Error(
            `Steady integrated workload is capped at 3 total VUs initially (got ${maxConcurrentVus}).`
        );
    }
    if (scenarioName === 'soak' && maxConcurrentVus > 2) {
        throw new Error(
            `Soak integrated workload is capped at 2 total VUs initially (got ${maxConcurrentVus}).`
        );
    }
}

function buildIntegratedScenarios(scenarioName) {
    const totalVusOverride = parseTotalVusOverride(__ENV.OHRM_VUS);
    const rampUp = validateDurationOverride(__ENV.OHRM_RAMP_UP, 'OHRM_RAMP_UP');
    const hold = validateDurationOverride(__ENV.OHRM_HOLD, 'OHRM_HOLD');
    const rampDown = validateDurationOverride(__ENV.OHRM_RAMP_DOWN, 'OHRM_RAMP_DOWN');
    getThinkTimeConfig();

    if (scenarioName === 'smoke') {
        if (totalVusOverride !== null && totalVusOverride !== 3) {
            throw new Error('Smoke integrated profile uses 1 VU per module (3 total VUs).');
        }
        return {
            login_workload: {
                executor: 'per-vu-iterations',
                exec: 'loginScenario',
                vus: 1,
                iterations: 1,
                maxDuration: '2m',
                gracefulStop: '30s',
                tags: { module: 'login', scenario: scenarioName },
            },
            candidates_workload: {
                executor: 'per-vu-iterations',
                exec: 'candidatesScenario',
                vus: 1,
                iterations: 1,
                maxDuration: '2m',
                gracefulStop: '30s',
                tags: { module: 'candidates', scenario: scenarioName },
            },
            vacancies_workload: {
                executor: 'per-vu-iterations',
                exec: 'vacanciesScenario',
                vus: 1,
                iterations: 1,
                maxDuration: '2m',
                gracefulStop: '30s',
                tags: { module: 'vacancies', scenario: scenarioName },
            },
        };
    }

    if (scenarioName === 'baseline') {
        if (totalVusOverride !== null && totalVusOverride !== 3) {
            throw new Error('Baseline integrated profile uses 1 VU per module (3 total VUs).');
        }
        const duration = hold || '2m';
        return {
            login_workload: {
                executor: 'constant-vus',
                exec: 'loginScenario',
                vus: 1,
                duration: duration,
                gracefulStop: '30s',
                tags: { module: 'login', scenario: scenarioName },
            },
            candidates_workload: {
                executor: 'constant-vus',
                exec: 'candidatesScenario',
                vus: 1,
                duration: duration,
                gracefulStop: '30s',
                tags: { module: 'candidates', scenario: scenarioName },
            },
            vacancies_workload: {
                executor: 'constant-vus',
                exec: 'vacanciesScenario',
                vus: 1,
                duration: duration,
                gracefulStop: '30s',
                tags: { module: 'vacancies', scenario: scenarioName },
            },
        };
    }

    if (scenarioName === 'steady') {
        if (totalVusOverride !== null && totalVusOverride > 3) {
            throw new Error(
                `Unsafe OHRM_VUS=${totalVusOverride} for integrated steady: initial cap is 3 total VUs.`
            );
        }
        const ru = rampUp || '30s';
        const h = hold || '5m';
        const rd = rampDown || '30s';
        return {
            login_workload: {
                executor: 'ramping-vus',
                exec: 'loginScenario',
                startVUs: 0,
                stages: [
                    { duration: ru, target: 1 },
                    { duration: h, target: 1 },
                    { duration: rd, target: 0 },
                ],
                gracefulRampDown: '30s',
                gracefulStop: '30s',
                tags: { module: 'login', scenario: scenarioName },
            },
            candidates_workload: {
                executor: 'ramping-vus',
                exec: 'candidatesScenario',
                startVUs: 0,
                stages: [
                    { duration: ru, target: 1 },
                    { duration: h, target: 1 },
                    { duration: rd, target: 0 },
                ],
                gracefulRampDown: '30s',
                gracefulStop: '30s',
                tags: { module: 'candidates', scenario: scenarioName },
            },
            vacancies_workload: {
                executor: 'ramping-vus',
                exec: 'vacanciesScenario',
                startVUs: 0,
                stages: [
                    { duration: ru, target: 1 },
                    { duration: h, target: 1 },
                    { duration: rd, target: 0 },
                ],
                gracefulRampDown: '30s',
                gracefulStop: '30s',
                tags: { module: 'vacancies', scenario: scenarioName },
            },
        };
    }

    if (scenarioName === 'spike') {
        const peakTotal = totalVusOverride !== null ? totalVusOverride : MAX_LOCAL_VUS;
        if (peakTotal < 3) {
            throw new Error('Integrated spike requires at least 3 total VUs (1 per module).');
        }
        const loginPeak = Math.max(1, Math.floor(peakTotal * 0.25));
        const remaining = peakTotal - loginPeak;
        const candPeak = Math.ceil(remaining / 2);
        const vacPeak = remaining - candPeak;

        const ru = rampUp || '15s';
        const h = hold || '1m';
        const rd = rampDown || '15s';

        return {
            login_workload: {
                executor: 'ramping-vus',
                exec: 'loginScenario',
                startVUs: 1,
                stages: [
                    { duration: '1m', target: 1 },
                    { duration: ru, target: loginPeak },
                    { duration: h, target: loginPeak },
                    { duration: rd, target: 1 },
                    { duration: '2m', target: 1 },
                ],
                gracefulRampDown: '30s',
                gracefulStop: '30s',
                tags: { module: 'login', scenario: scenarioName },
            },
            candidates_workload: {
                executor: 'ramping-vus',
                exec: 'candidatesScenario',
                startVUs: 1,
                stages: [
                    { duration: '1m', target: 1 },
                    { duration: ru, target: candPeak },
                    { duration: h, target: candPeak },
                    { duration: rd, target: 1 },
                    { duration: '2m', target: 1 },
                ],
                gracefulRampDown: '30s',
                gracefulStop: '30s',
                tags: { module: 'candidates', scenario: scenarioName },
            },
            vacancies_workload: {
                executor: 'ramping-vus',
                exec: 'vacanciesScenario',
                startVUs: 1,
                stages: [
                    { duration: '1m', target: 1 },
                    { duration: ru, target: vacPeak },
                    { duration: h, target: vacPeak },
                    { duration: rd, target: 1 },
                    { duration: '2m', target: 1 },
                ],
                gracefulRampDown: '30s',
                gracefulStop: '30s',
                tags: { module: 'vacancies', scenario: scenarioName },
            },
        };
    }

    // soak: max 2 concurrent VUs initially; login runs in initial 2m30s window,
    // followed by candidates (1 VU) + vacancies (1 VU) for the 15m sustained hold.
    if (totalVusOverride !== null && totalVusOverride > 2) {
        throw new Error(
            `Unsafe OHRM_VUS=${totalVusOverride} for integrated soak: initial cap is 2 total VUs.`
        );
    }
    const ru = rampUp || '1m';
    const h = hold || '15m';
    const rd = rampDown || '1m';

    return {
        login_workload: {
            executor: 'ramping-vus',
            exec: 'loginScenario',
            startTime: '0s',
            startVUs: 0,
            stages: [
                { duration: '30s', target: 1 },
                { duration: '1m30s', target: 1 },
                { duration: '30s', target: 0 },
            ],
            gracefulRampDown: '0s',
            gracefulStop: '10s',
            tags: { module: 'login', scenario: scenarioName },
        },
        candidates_workload: {
            executor: 'ramping-vus',
            exec: 'candidatesScenario',
            startTime: '2m45s',
            startVUs: 0,
            stages: [
                { duration: ru, target: 1 },
                { duration: h, target: 1 },
                { duration: rd, target: 0 },
            ],
            gracefulRampDown: '30s',
            gracefulStop: '30s',
            tags: { module: 'candidates', scenario: scenarioName },
        },
        vacancies_workload: {
            executor: 'ramping-vus',
            exec: 'vacanciesScenario',
            startTime: '2m45s',
            startVUs: 0,
            stages: [
                { duration: ru, target: 1 },
                { duration: h, target: 1 },
                { duration: rd, target: 0 },
            ],
            gracefulRampDown: '30s',
            gracefulStop: '30s',
            tags: { module: 'vacancies', scenario: scenarioName },
        },
    };
}

const integratedScenarios = buildIntegratedScenarios(SCENARIO_NAME);
assertIntegratedVuCap(integratedScenarios, SCENARIO_NAME);

export const options = {
    scenarios: integratedScenarios,
    summaryTrendStats: SUMMARY_TREND_STATS,
    // Keep cookie jars persistent for candidates/vacancies VUs; loginScenario clears its own jar.
    noCookiesReset: true,
    thresholds: buildThresholds('integrated'),
    tags: {
        scenario: SCENARIO_NAME,
    },
};

export function setup() {
    validateCredentialsEnv(USERNAME, PASSWORD);
}

export function loginScenario() {
    runLoginTransaction(BASE_URL, USERNAME, PASSWORD);
    if (SCENARIO_NAME !== 'smoke') {
        applyThinkTime();
    }
}

export function candidatesScenario() {
    if (!ensureAuthenticated(BASE_URL, USERNAME, PASSWORD)) {
        candidateOperationSuccessRate.add(false);
        console.error('Integrated candidates iteration aborted: VU authentication failed.');
        if (SCENARIO_NAME !== 'smoke') {
            applyThinkTime();
        }
        return;
    }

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

export function vacanciesScenario() {
    if (!ensureAuthenticated(BASE_URL, USERNAME, PASSWORD)) {
        vacancyOperationSuccessRate.add(false);
        console.error('Integrated vacancies iteration aborted: VU authentication failed.');
        if (SCENARIO_NAME !== 'smoke') {
            applyThinkTime();
        }
        return;
    }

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

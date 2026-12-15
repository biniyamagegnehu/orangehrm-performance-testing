import { sleep } from 'k6';

export const MAX_LOCAL_VUS = 8;
export const SUPPORTED_SCENARIOS = ['smoke', 'baseline', 'steady', 'spike', 'soak'];
export const SUMMARY_TREND_STATS = ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'];

const DURATION_PATTERN = /^(?:\d+(?:ms|s|m|h))+$/;

function parsePositiveInt(raw, envName, maxAllowed) {
    if (raw === undefined || raw === '') {
        return null;
    }
    if (!/^\d+$/.test(String(raw).trim())) {
        throw new Error(`Invalid ${envName}="${raw}": must be a positive integer.`);
    }
    const value = Number.parseInt(String(raw).trim(), 10);
    if (!Number.isInteger(value) || value < 1) {
        throw new Error(`Invalid ${envName}="${raw}": must be at least 1.`);
    }
    if (maxAllowed !== undefined && value > maxAllowed) {
        throw new Error(
            `Unsafe ${envName}=${value}: exceeds MAX_LOCAL_VUS (${maxAllowed}). ` +
                `Local execution is capped at ${maxAllowed} VUs.`
        );
    }
    return value;
}

function validateDuration(raw, envName) {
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

function parseThinkBound(raw, envName, defaultValue) {
    if (raw === undefined || raw === '') {
        return defaultValue;
    }
    const trimmed = String(raw).trim();
    const value = Number(trimmed);
    if (!Number.isFinite(value) || value < 0) {
        throw new Error(`Invalid ${envName}="${raw}": must be a non-negative number of seconds.`);
    }
    return value;
}

export function getThinkTimeConfig() {
    const min = parseThinkBound(__ENV.OHRM_THINK_MIN, 'OHRM_THINK_MIN', 1);
    const max = parseThinkBound(__ENV.OHRM_THINK_MAX, 'OHRM_THINK_MAX', 3);
    if (min > max) {
        throw new Error(
            `Invalid think-time bounds: OHRM_THINK_MIN (${min}) cannot exceed OHRM_THINK_MAX (${max}).`
        );
    }
    return { min, max };
}

/**
 * Sleeps for a randomized think-time duration between min and max seconds.
 * Reads validated bounds from OHRM_THINK_MIN / OHRM_THINK_MAX when omitted.
 */
export function applyThinkTime(minSeconds, maxSeconds) {
    let min = minSeconds;
    let max = maxSeconds;
    if (min === undefined || max === undefined) {
        const cfg = getThinkTimeConfig();
        min = min === undefined ? cfg.min : min;
        max = max === undefined ? cfg.max : max;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || min > max) {
        throw new Error(`Invalid think-time range: min=${min}, max=${max}.`);
    }
    if (max === 0) {
        return;
    }
    const duration = min + Math.random() * (max - min);
    if (duration > 0) {
        sleep(duration);
    }
}

export function getScenarioName() {
    const raw = (__ENV.OHRM_SCENARIO || 'smoke').trim().toLowerCase();
    if (!SUPPORTED_SCENARIOS.includes(raw)) {
        throw new Error(
            `Unsupported OHRM_SCENARIO="${raw}". Supported scenarios: ${SUPPORTED_SCENARIOS.join(', ')}.`
        );
    }
    return raw;
}

function validateStagesWithinCap(stages, scenarioName) {
    for (const stage of stages) {
        if (stage.target > MAX_LOCAL_VUS) {
            throw new Error(
                `Unsafe stage target ${stage.target} in "${scenarioName}": exceeds MAX_LOCAL_VUS (${MAX_LOCAL_VUS}).`
            );
        }
    }
}

function buildScenarioDefinition(scenarioName) {
    const vusOverride = parsePositiveInt(__ENV.OHRM_VUS, 'OHRM_VUS', MAX_LOCAL_VUS);
    const rampUpOverride = validateDuration(__ENV.OHRM_RAMP_UP, 'OHRM_RAMP_UP');
    const holdOverride = validateDuration(__ENV.OHRM_HOLD, 'OHRM_HOLD');
    const rampDownOverride = validateDuration(__ENV.OHRM_RAMP_DOWN, 'OHRM_RAMP_DOWN');

    // Validate think-time env vars upfront so invalid bounds fail before test start.
    getThinkTimeConfig();

    if (scenarioName === 'smoke') {
        const vus = vusOverride !== null ? vusOverride : 1;
        return {
            executor: 'per-vu-iterations',
            vus: vus,
            iterations: 1,
            maxDuration: '2m',
            gracefulStop: '30s',
        };
    }

    if (scenarioName === 'baseline') {
        const vus = vusOverride !== null ? vusOverride : 1;
        return {
            executor: 'constant-vus',
            vus: vus,
            duration: holdOverride || '2m',
            gracefulStop: '30s',
        };
    }

    if (scenarioName === 'steady') {
        const targetVus = vusOverride !== null ? vusOverride : 3;
        const stages = [
            { duration: rampUpOverride || '30s', target: targetVus },
            { duration: holdOverride || '5m', target: targetVus },
            { duration: rampDownOverride || '30s', target: 0 },
        ];
        validateStagesWithinCap(stages, scenarioName);
        return {
            executor: 'ramping-vus',
            startVUs: 0,
            stages: stages,
            gracefulRampDown: '30s',
            gracefulStop: '30s',
        };
    }

    if (scenarioName === 'spike') {
        const peakVus = vusOverride !== null ? vusOverride : MAX_LOCAL_VUS;
        const stages = [
            { duration: '1m', target: 1 },
            { duration: rampUpOverride || '15s', target: peakVus },
            { duration: holdOverride || '1m', target: peakVus },
            { duration: rampDownOverride || '15s', target: 1 },
            { duration: '2m', target: 1 },
        ];
        validateStagesWithinCap(stages, scenarioName);
        return {
            executor: 'ramping-vus',
            startVUs: 1,
            stages: stages,
            gracefulRampDown: '30s',
            gracefulStop: '30s',
        };
    }

    // soak: conservative 2 VUs initially
    const soakVus = vusOverride !== null ? vusOverride : 2;
    const stages = [
        { duration: rampUpOverride || '1m', target: soakVus },
        { duration: holdOverride || '15m', target: soakVus },
        { duration: rampDownOverride || '1m', target: 0 },
    ];
    validateStagesWithinCap(stages, scenarioName);
    return {
        executor: 'ramping-vus',
        startVUs: 0,
        stages: stages,
        gracefulRampDown: '30s',
        gracefulStop: '30s',
    };
}

/**
 * Builds k6 options for a module using OHRM_SCENARIO and validated overrides.
 * Preserves per-VU cookie isolation (noCookiesReset: true for non-login modules).
 */
export function buildWorkloadOptions(moduleName, extraOptions = {}) {
    const scenarioName = getScenarioName();
    const scenarioConfig = buildScenarioDefinition(scenarioName);

    const options = {
        scenarios: {
            [scenarioName]: scenarioConfig,
        },
        summaryTrendStats: SUMMARY_TREND_STATS,
        noCookiesReset: extraOptions.noCookiesReset !== undefined
            ? extraOptions.noCookiesReset
            : moduleName !== 'login',
        tags: Object.assign(
            {
                module: moduleName,
                scenario: scenarioName,
            },
            extraOptions.tags || {}
        ),
    };

    if (extraOptions.thresholds) {
        options.thresholds = extraOptions.thresholds;
    }

    return options;
}

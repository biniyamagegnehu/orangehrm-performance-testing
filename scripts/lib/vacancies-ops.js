import http from 'k6/http';
import { check } from 'k6';
import { executeAuthenticatedRequest } from './auth.js';
import {
    recordHttpStatus,
    vacancyFilterDuration,
    vacancyListDuration,
    vacancyOperationSuccessRate,
    vacancyPaginationDuration,
    vacancyPaginationPageDuration,
    vacancySearchDuration,
} from './metrics.js';

export const SYNTHETIC_VACANCY_PREFIX = 'PERF_TEST_';
export const SYNTHETIC_VACANCY_NAMES = [
    'PERF_TEST_Backend_Engineer_01',
    'PERF_TEST_Frontend_Engineer_02',
    'PERF_TEST_Frontend_Engineer_03',
    'PERF_TEST_QA_Engineer_04',
    'PERF_TEST_FullStack_Engineer_05',
];

export const VACANCY_OPERATION_WEIGHTS = {
    list: 0.4,
    filter: 0.25,
    search: 0.2,
    pagination: 0.15,
};

function getVacanciesEndpoint(baseUrl) {
    return `${baseUrl}/api/v2/recruitment/vacancies`;
}

function parseJsonBody(res) {
    try {
        return JSON.parse(res.body);
    } catch (_) {
        return null;
    }
}

// Validates fields returned by OrangeHRM VacancyModel (default model)
function isValidVacancyRecord(record) {
    return Boolean(
        record &&
            typeof record.id === 'number' &&
            typeof record.name === 'string' &&
            typeof record.status === 'boolean' &&
            typeof record.isPublished === 'boolean' &&
            'description' in record &&
            'numOfPositions' in record
    );
}

function hasValidCollectionEnvelope(res, body) {
    return Boolean(
        res &&
            res.status === 200 &&
            res.url &&
            !res.url.includes('/auth/login') &&
            res.headers['Content-Type'] &&
            res.headers['Content-Type'].includes('application/json') &&
            body &&
            Array.isArray(body.data) &&
            body.meta &&
            typeof body.meta.total === 'number'
    );
}

function getVacancyRequestParams(operation) {
    return {
        headers: {
            Accept: 'application/json',
        },
        tags: {
            module: 'vacancies',
            operation: operation,
        },
    };
}

/**
 * Selects a synthetic vacancy name for `name` search,
 * rotating deterministically across SYNTHETIC_VACANCY_NAMES.
 */
export function selectVacancySearchTerm(rotationIndex) {
    const idx =
        typeof rotationIndex === 'number' && Number.isInteger(rotationIndex) && rotationIndex >= 0
            ? rotationIndex
            : typeof __ITER === 'number'
              ? __ITER
              : 0;
    return SYNTHETIC_VACANCY_NAMES[idx % SYNTHETIC_VACANCY_NAMES.length];
}

/**
 * Selects a vacancy operation using the configured 40/25/20/15 distribution.
 * Accepts an optional randomValue in [0, 1) for deterministic testing.
 */
export function selectVacancyOperation(randomValue = Math.random()) {
    const r = Number(randomValue);
    if (!Number.isFinite(r) || r < 0 || r >= 1) {
        throw new Error(`Invalid randomValue=${randomValue}: expected a number in [0, 1).`);
    }
    if (r < 0.4) {
        return 'list';
    }
    if (r < 0.65) {
        return 'filter';
    }
    if (r < 0.85) {
        return 'search';
    }
    return 'pagination';
}

export function runVacancyList(baseUrl, username, password, options = {}) {
    const limit = options.limit || 50;
    const offset = options.offset || 0;
    const url = `${getVacanciesEndpoint(baseUrl)}?limit=${limit}&offset=${offset}`;
    const tags = { module: 'vacancies', operation: 'list' };

    const attempt = executeAuthenticatedRequest(baseUrl, username, password, () =>
        http.get(url, getVacancyRequestParams('list'))
    );
    if (attempt.res) {
        recordHttpStatus(attempt.res, tags);
    }
    if (!attempt.authenticated || !attempt.res) {
        vacancyOperationSuccessRate.add(false);
        return { ok: false, authenticated: false, res: attempt.res, body: null };
    }

    const res = attempt.res;
    const body = parseJsonBody(res);
    const ok = check(res, {
        'list: returns HTTP 200 JSON': () => hasValidCollectionEnvelope(res, body),
        'list: meta.total is non-negative': () =>
            Boolean(body && body.meta && body.meta.total >= 0),
        'list: vacancy items contain expected fields': () =>
            Boolean(
                body &&
                    Array.isArray(body.data) &&
                    (body.data.length === 0 || body.data.every(isValidVacancyRecord))
            ),
    });

    vacancyListDuration.add(res.timings.duration);
    vacancyOperationSuccessRate.add(ok);
    return { ok, authenticated: true, res, body };
}

export function runVacancyFilter(baseUrl, username, password, options = {}) {
    const prefix = options.prefix || SYNTHETIC_VACANCY_PREFIX;
    const limit = options.limit || 50;
    const offset = options.offset || 0;
    const totalVacancies = typeof options.totalVacancies === 'number' ? options.totalVacancies : 0;
    const url = `${getVacanciesEndpoint(baseUrl)}?name=${encodeURIComponent(prefix)}&limit=${limit}&offset=${offset}`;
    const tags = { module: 'vacancies', operation: 'filter' };

    const attempt = executeAuthenticatedRequest(baseUrl, username, password, () =>
        http.get(url, getVacancyRequestParams('filter'))
    );
    if (attempt.res) {
        recordHttpStatus(attempt.res, tags);
    }
    if (!attempt.authenticated || !attempt.res) {
        vacancyOperationSuccessRate.add(false);
        return { ok: false, authenticated: false, res: attempt.res, body: null };
    }

    const res = attempt.res;
    const body = parseJsonBody(res);
    const ok = check(res, {
        'filter: returns HTTP 200 JSON': () => hasValidCollectionEnvelope(res, body),
        'filter: returns synthetic PERF_TEST vacancies': () =>
            Boolean(body && Array.isArray(body.data) && body.data.length > 0 && body.meta.total > 0),
        'filter: returned records match PERF_TEST_ prefix': () =>
            Boolean(
                body &&
                    Array.isArray(body.data) &&
                    body.data.every(
                        (v) => typeof v.name === 'string' && v.name.includes(prefix)
                    )
            ),
        'filter: filtered total does not exceed overall total': () =>
            Boolean(
                body && body.meta && (totalVacancies === 0 || body.meta.total <= totalVacancies)
            ),
    });

    vacancyFilterDuration.add(res.timings.duration);
    vacancyOperationSuccessRate.add(ok);
    return { ok, authenticated: true, res, body };
}

export function runVacancySearch(baseUrl, username, password, options = {}) {
    const searchTerm =
        options.searchTerm || selectVacancySearchTerm(options.rotationIndex);
    const limit = options.limit || 50;
    const offset = options.offset || 0;
    const url = `${getVacanciesEndpoint(baseUrl)}?name=${encodeURIComponent(searchTerm)}&limit=${limit}&offset=${offset}`;
    const tags = { module: 'vacancies', operation: 'search' };

    const attempt = executeAuthenticatedRequest(baseUrl, username, password, () =>
        http.get(url, getVacancyRequestParams('search'))
    );
    if (attempt.res) {
        recordHttpStatus(attempt.res, tags);
    }
    if (!attempt.authenticated || !attempt.res) {
        vacancyOperationSuccessRate.add(false);
        return { ok: false, authenticated: false, res: attempt.res, body: null, searchTerm };
    }

    const res = attempt.res;
    const body = parseJsonBody(res);
    const normalizedSearch = searchTerm.toLowerCase();

    const ok = check(res, {
        'search: returns HTTP 200 JSON': () => hasValidCollectionEnvelope(res, body),
        'search: returns at least one matching vacancy': () =>
            Boolean(body && Array.isArray(body.data) && body.data.length >= 1),
        'search: returned vacancies match search term': () =>
            Boolean(
                body &&
                    Array.isArray(body.data) &&
                    body.data.length > 0 &&
                    body.data.every(
                        (v) =>
                            typeof v.name === 'string' &&
                            v.name.toLowerCase().includes(normalizedSearch)
                    )
            ),
    });

    vacancySearchDuration.add(res.timings.duration);
    vacancyOperationSuccessRate.add(ok);
    return { ok, authenticated: true, res, body, searchTerm };
}

export function runVacancyPagination(baseUrl, username, password, options = {}) {
    const pageSize = options.pageSize || 2;
    const tags = { module: 'vacancies', operation: 'pagination' };
    const endpoint = getVacanciesEndpoint(baseUrl);
    const txStart = Date.now();

    const page1Attempt = executeAuthenticatedRequest(baseUrl, username, password, () =>
        http.get(`${endpoint}?limit=${pageSize}&offset=0`, getVacancyRequestParams('pagination'))
    );
    if (page1Attempt.res) {
        recordHttpStatus(page1Attempt.res, tags);
    }
    if (!page1Attempt.authenticated || !page1Attempt.res) {
        vacancyOperationSuccessRate.add(false);
        return { ok: false, authenticated: false, page1Res: page1Attempt.res, page2Res: null };
    }

    const page2Attempt = executeAuthenticatedRequest(baseUrl, username, password, () =>
        http.get(
            `${endpoint}?limit=${pageSize}&offset=${pageSize}`,
            getVacancyRequestParams('pagination')
        )
    );
    if (page2Attempt.res) {
        recordHttpStatus(page2Attempt.res, tags);
    }
    if (!page2Attempt.authenticated || !page2Attempt.res) {
        vacancyOperationSuccessRate.add(false);
        return {
            ok: false,
            authenticated: false,
            page1Res: page1Attempt.res,
            page2Res: page2Attempt.res,
        };
    }

    const page1Res = page1Attempt.res;
    const page2Res = page2Attempt.res;
    const page1Body = parseJsonBody(page1Res);
    const page2Body = parseJsonBody(page2Res);

    const page1Ids =
        page1Body && Array.isArray(page1Body.data) ? page1Body.data.map((v) => v.id) : [];
    const page2Ids =
        page2Body && Array.isArray(page2Body.data) ? page2Body.data.map((v) => v.id) : [];

    const ok = check(
        { page1Res, page2Res },
        {
            'pagination: page 1 returns HTTP 200 JSON': () =>
                hasValidCollectionEnvelope(page1Res, page1Body),
            'pagination: page 2 returns HTTP 200 JSON': () =>
                hasValidCollectionEnvelope(page2Res, page2Body),
            'pagination: page 1 respects limit': () =>
                Boolean(
                    page1Body &&
                        Array.isArray(page1Body.data) &&
                        page1Body.data.length <= pageSize &&
                        page1Body.data.length === Math.min(pageSize, page1Body.meta.total)
                ),
            'pagination: page 2 respects limit and offset without overlap': () => {
                if (!page2Body || !Array.isArray(page2Body.data) || !page1Body || !page1Body.meta) {
                    return false;
                }
                if (page2Body.data.length > pageSize) {
                    return false;
                }
                if (page1Body.meta.total <= pageSize) {
                    return page2Body.data.length === 0;
                }
                const page1IdSet = new Set(page1Ids);
                return page2Ids.length > 0 && page2Ids.every((id) => !page1IdSet.has(id));
            },
        }
    );

    // Record individual page request latencies separately from total 2-page transaction time.
    vacancyPaginationPageDuration.add(page1Res.timings.duration);
    vacancyPaginationPageDuration.add(page2Res.timings.duration);
    vacancyPaginationDuration.add(Date.now() - txStart);
    vacancyOperationSuccessRate.add(ok);

    return { ok, authenticated: true, page1Res, page2Res, page1Body, page2Body };
}

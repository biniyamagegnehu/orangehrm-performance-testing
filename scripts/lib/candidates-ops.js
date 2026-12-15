import http from 'k6/http';
import { check } from 'k6';
import { executeAuthenticatedRequest } from './auth.js';
import {
    candidateFilterDuration,
    candidateListDuration,
    candidateOperationSuccessRate,
    candidatePaginationDuration,
    candidatePaginationPageDuration,
    candidateSearchDuration,
    recordHttpStatus,
} from './metrics.js';

export const SYNTHETIC_CANDIDATE_KEYWORD = 'PERF_TEST';
export const SYNTHETIC_CANDIDATE_NAMES = ['Alex', 'Jamie', 'Jordan', 'Casey', 'Riley'];

export const CANDIDATE_OPERATION_WEIGHTS = {
    list: 0.4,
    filter: 0.25,
    search: 0.2,
    pagination: 0.15,
};

function getCandidatesEndpoint(baseUrl) {
    return `${baseUrl}/api/v2/recruitment/candidates`;
}

function parseJsonBody(res) {
    try {
        return JSON.parse(res.body);
    } catch (_) {
        return null;
    }
}

function isValidCandidateRecord(record) {
    return Boolean(
        record &&
            typeof record.id === 'number' &&
            typeof record.firstName === 'string' &&
            typeof record.lastName === 'string' &&
            'email' in record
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

function getCandidateRequestParams(operation) {
    return {
        headers: {
            Accept: 'application/json',
        },
        tags: {
            module: 'candidates',
            operation: operation,
        },
    };
}

/**
 * Selects a synthetic candidate first name for `candidateName` search,
 * rotating deterministically across SYNTHETIC_CANDIDATE_NAMES.
 */
export function selectCandidateSearchTerm(rotationIndex) {
    const idx =
        typeof rotationIndex === 'number' && Number.isInteger(rotationIndex) && rotationIndex >= 0
            ? rotationIndex
            : typeof __ITER === 'number'
              ? __ITER
              : 0;
    return SYNTHETIC_CANDIDATE_NAMES[idx % SYNTHETIC_CANDIDATE_NAMES.length];
}

/**
 * Selects a candidate operation using the configured 40/25/20/15 distribution.
 * Accepts an optional randomValue in [0, 1) for deterministic testing.
 */
export function selectCandidateOperation(randomValue = Math.random()) {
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

export function runCandidateList(baseUrl, username, password, options = {}) {
    const limit = options.limit || 50;
    const offset = options.offset || 0;
    const url = `${getCandidatesEndpoint(baseUrl)}?limit=${limit}&offset=${offset}`;
    const tags = { module: 'candidates', operation: 'list' };

    const attempt = executeAuthenticatedRequest(baseUrl, username, password, () =>
        http.get(url, getCandidateRequestParams('list'))
    );
    if (attempt.res) {
        recordHttpStatus(attempt.res, tags);
    }
    if (!attempt.authenticated || !attempt.res) {
        candidateOperationSuccessRate.add(false);
        return { ok: false, authenticated: false, res: attempt.res, body: null };
    }

    const res = attempt.res;
    const body = parseJsonBody(res);
    const ok = check(res, {
        'list: returns HTTP 200 JSON': () => hasValidCollectionEnvelope(res, body),
        'list: meta.total is non-negative': () =>
            Boolean(body && body.meta && body.meta.total >= 0),
        'list: candidate items contain expected fields': () =>
            Boolean(
                body &&
                    Array.isArray(body.data) &&
                    (body.data.length === 0 || body.data.every(isValidCandidateRecord))
            ),
    });

    candidateListDuration.add(res.timings.duration);
    candidateOperationSuccessRate.add(ok);
    return { ok, authenticated: true, res, body };
}

export function runCandidateFilter(baseUrl, username, password, options = {}) {
    const keyword = options.keyword || SYNTHETIC_CANDIDATE_KEYWORD;
    const limit = options.limit || 50;
    const offset = options.offset || 0;
    const totalCandidates = typeof options.totalCandidates === 'number' ? options.totalCandidates : 0;
    const url = `${getCandidatesEndpoint(baseUrl)}?keywords=${encodeURIComponent(keyword)}&limit=${limit}&offset=${offset}`;
    const tags = { module: 'candidates', operation: 'filter' };

    const attempt = executeAuthenticatedRequest(baseUrl, username, password, () =>
        http.get(url, getCandidateRequestParams('filter'))
    );
    if (attempt.res) {
        recordHttpStatus(attempt.res, tags);
    }
    if (!attempt.authenticated || !attempt.res) {
        candidateOperationSuccessRate.add(false);
        return { ok: false, authenticated: false, res: attempt.res, body: null };
    }

    const res = attempt.res;
    const body = parseJsonBody(res);
    const ok = check(res, {
        'filter: returns HTTP 200 JSON': () => hasValidCollectionEnvelope(res, body),
        'filter: returns synthetic PERF_TEST candidates': () =>
            Boolean(body && Array.isArray(body.data) && body.data.length > 0 && body.meta.total > 0),
        'filter: returned records match synthetic dataset': () =>
            Boolean(
                body &&
                    Array.isArray(body.data) &&
                    body.data.every(
                        (c) =>
                            typeof c.email === 'string' &&
                            c.email.toLowerCase().includes('perf.candidate')
                    )
            ),
        'filter: filtered total does not exceed overall total': () =>
            Boolean(
                body && body.meta && (totalCandidates === 0 || body.meta.total <= totalCandidates)
            ),
    });

    candidateFilterDuration.add(res.timings.duration);
    candidateOperationSuccessRate.add(ok);
    return { ok, authenticated: true, res, body };
}

export function runCandidateSearch(baseUrl, username, password, options = {}) {
    const searchTerm =
        options.searchTerm || selectCandidateSearchTerm(options.rotationIndex);
    const limit = options.limit || 50;
    const offset = options.offset || 0;
    const url = `${getCandidatesEndpoint(baseUrl)}?candidateName=${encodeURIComponent(searchTerm)}&limit=${limit}&offset=${offset}`;
    const tags = { module: 'candidates', operation: 'search' };

    const attempt = executeAuthenticatedRequest(baseUrl, username, password, () =>
        http.get(url, getCandidateRequestParams('search'))
    );
    if (attempt.res) {
        recordHttpStatus(attempt.res, tags);
    }
    if (!attempt.authenticated || !attempt.res) {
        candidateOperationSuccessRate.add(false);
        return { ok: false, authenticated: false, res: attempt.res, body: null, searchTerm };
    }

    const res = attempt.res;
    const body = parseJsonBody(res);
    const normalizedTerm = searchTerm.toLowerCase();

    const ok = check(res, {
        'search: returns HTTP 200 JSON': () => hasValidCollectionEnvelope(res, body),
        'search: returns at least one matching candidate': () =>
            Boolean(body && Array.isArray(body.data) && body.data.length >= 1),
        'search: returned candidates match candidateName filter': () =>
            Boolean(
                body &&
                    Array.isArray(body.data) &&
                    body.data.length > 0 &&
                    body.data.every((c) => {
                        const fullName = `${c.firstName || ''} ${c.middleName || ''} ${c.lastName || ''}`.toLowerCase();
                        return fullName.includes(normalizedTerm);
                    })
            ),
    });

    candidateSearchDuration.add(res.timings.duration);
    candidateOperationSuccessRate.add(ok);
    return { ok, authenticated: true, res, body, searchTerm };
}

export function runCandidatePagination(baseUrl, username, password, options = {}) {
    const pageSize = options.pageSize || 5;
    const tags = { module: 'candidates', operation: 'pagination' };
    const endpoint = getCandidatesEndpoint(baseUrl);
    const txStart = Date.now();

    const page1Attempt = executeAuthenticatedRequest(baseUrl, username, password, () =>
        http.get(`${endpoint}?limit=${pageSize}&offset=0`, getCandidateRequestParams('pagination'))
    );
    if (page1Attempt.res) {
        recordHttpStatus(page1Attempt.res, tags);
    }
    if (!page1Attempt.authenticated || !page1Attempt.res) {
        candidateOperationSuccessRate.add(false);
        return { ok: false, authenticated: false, page1Res: page1Attempt.res, page2Res: null };
    }

    const page2Attempt = executeAuthenticatedRequest(baseUrl, username, password, () =>
        http.get(
            `${endpoint}?limit=${pageSize}&offset=${pageSize}`,
            getCandidateRequestParams('pagination')
        )
    );
    if (page2Attempt.res) {
        recordHttpStatus(page2Attempt.res, tags);
    }
    if (!page2Attempt.authenticated || !page2Attempt.res) {
        candidateOperationSuccessRate.add(false);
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
        page1Body && Array.isArray(page1Body.data) ? page1Body.data.map((c) => c.id) : [];
    const page2Ids =
        page2Body && Array.isArray(page2Body.data) ? page2Body.data.map((c) => c.id) : [];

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
    candidatePaginationPageDuration.add(page1Res.timings.duration);
    candidatePaginationPageDuration.add(page2Res.timings.duration);
    candidatePaginationDuration.add(Date.now() - txStart);
    candidateOperationSuccessRate.add(ok);

    return { ok, authenticated: true, page1Res, page2Res, page1Body, page2Body };
}

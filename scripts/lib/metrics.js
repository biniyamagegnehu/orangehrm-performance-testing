import { Rate, Trend } from 'k6/metrics';

// Cross-module HTTP 5xx tracking (built-in http_req_duration is used for raw HTTP latency)
export const http5xxRate = new Rate('http_5xx_rate');

// Login module metrics
export const loginSuccessRate = new Rate('login_success_rate');
export const loginTransactionDuration = new Trend('login_transaction_duration', true);

// Candidates module metrics
export const candidateOperationSuccessRate = new Rate('candidate_operation_success_rate');
export const candidateListDuration = new Trend('candidate_list_duration', true);
export const candidateFilterDuration = new Trend('candidate_filter_duration', true);
export const candidateSearchDuration = new Trend('candidate_search_duration', true);
export const candidatePaginationDuration = new Trend('candidate_pagination_duration', true);
export const candidatePaginationPageDuration = new Trend('candidate_pagination_page_duration', true);

// Vacancies module metrics
export const vacancyOperationSuccessRate = new Rate('vacancy_operation_success_rate');
export const vacancyListDuration = new Trend('vacancy_list_duration', true);
export const vacancyFilterDuration = new Trend('vacancy_filter_duration', true);
export const vacancySearchDuration = new Trend('vacancy_search_duration', true);
export const vacancyPaginationDuration = new Trend('vacancy_pagination_duration', true);
export const vacancyPaginationPageDuration = new Trend('vacancy_pagination_page_duration', true);

const STANDARD_LATENCY_THRESHOLDS = [
    'avg<1000',
    'p(90)<1200',
    'p(95)<1500',
    'p(99)<3000',
    'max<5000',
];

// Multi-request end-to-end login transaction targets (4 sequential HTTP requests)
export const LOGIN_TRANSACTION_THRESHOLDS = [
    'avg<2000',
    'p(90)<2500',
    'p(95)<3000',
    'p(99)<4500',
    'max<6000',
];

/**
 * Records whether an HTTP response is an unexpected 5xx server error.
 * Preserves request tags so 5xx rates can be analyzed by module and operation.
 */
export function recordHttpStatus(res, tags = {}) {
    const is5xx = Boolean(res && res.status >= 500 && res.status < 600);
    http5xxRate.add(is5xx, tags);
    return is5xx;
}

/**
 * Builds provisional acceptance thresholds aligned with the test-case workbook.
 * Supports 'login', 'candidates', 'vacancies', and 'integrated' / 'mixed'.
 */
export function buildThresholds(moduleName) {
    const thresholds = {
        http_req_failed: ['rate<0.01'],
        http_5xx_rate: ['rate<0.005'],
        checks: ['rate>0.99'],
        http_req_duration: [...STANDARD_LATENCY_THRESHOLDS],
    };

    const includeLogin =
        moduleName === 'login' || moduleName === 'integrated' || moduleName === 'mixed';
    const includeCandidates =
        moduleName === 'candidates' || moduleName === 'integrated' || moduleName === 'mixed';
    const includeVacancies =
        moduleName === 'vacancies' || moduleName === 'integrated' || moduleName === 'mixed';

    if (includeLogin) {
        thresholds['http_req_duration{module:login}'] = [...STANDARD_LATENCY_THRESHOLDS];
        thresholds.login_success_rate = ['rate>0.99'];
        thresholds.login_transaction_duration = [...LOGIN_TRANSACTION_THRESHOLDS];
    }

    if (includeCandidates) {
        thresholds['http_req_duration{module:candidates}'] = [...STANDARD_LATENCY_THRESHOLDS];
        thresholds.candidate_operation_success_rate = ['rate>0.99'];
        thresholds.candidate_list_duration = [...STANDARD_LATENCY_THRESHOLDS];
        thresholds.candidate_filter_duration = [...STANDARD_LATENCY_THRESHOLDS];
        thresholds.candidate_search_duration = [...STANDARD_LATENCY_THRESHOLDS];
        thresholds.candidate_pagination_page_duration = [...STANDARD_LATENCY_THRESHOLDS];
        thresholds.candidate_pagination_duration = ['p(95)<1500'];
    }

    if (includeVacancies) {
        thresholds['http_req_duration{module:vacancies}'] = [...STANDARD_LATENCY_THRESHOLDS];
        thresholds.vacancy_operation_success_rate = ['rate>0.99'];
        thresholds.vacancy_list_duration = [...STANDARD_LATENCY_THRESHOLDS];
        thresholds.vacancy_filter_duration = [...STANDARD_LATENCY_THRESHOLDS];
        thresholds.vacancy_search_duration = [...STANDARD_LATENCY_THRESHOLDS];
        thresholds.vacancy_pagination_page_duration = [...STANDARD_LATENCY_THRESHOLDS];
        thresholds.vacancy_pagination_duration = ['p(95)<1500'];
    }

    return thresholds;
}

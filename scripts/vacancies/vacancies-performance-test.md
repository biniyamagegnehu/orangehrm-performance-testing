# OrangeHRM Vacancies Performance Test (`scripts/vacancies/vacancies.js`)

## Scope and Objective

`scripts/vacancies/vacancies.js` implements an independent **1-VU, 1-iteration functional smoke test** for the OrangeHRM OS 5.9.1 Recruitment Vacancies REST API. It validates authenticated read-only access, response contracts, filtering, searching, and pagination against the existing synthetic `PERF_TEST_*` vacancy dataset without mutating any records.

Steady-load, spike, soak, and mixed-workload scenarios are intentionally excluded until this smoke test passes live validation.

## OrangeHRM Version and Endpoint

- **Application**: Self-hosted OrangeHRM OS 5.9.1
- **Endpoint**: `GET {OHRM_BASE_URL}/api/v2/recruitment/vacancies`
- **Default response envelope**:
  - `data`: array of vacancy objects (`id`, `name`, `description`, `numOfPositions`, `status`, `isPublished` under default `VacancyModel`).
  - `meta.total`: integer count of matching vacancy records.

## Source Files Inspected

Verified directly in `<orangehrm-root>\src\plugins\orangehrmRecruitmentPlugin`:

- `Api/VacancyAPI.php` (`getAll()`, filter constants, model map)
- `Dto/VacancySearchFilterParams.php` (`ALLOWED_SORT_FIELDS`, filter properties, default `vacancy.name` sort)
- `Dao/VacancyDao.php` (`getVacanciesQueryBuilderWrapper()`, `getVacancyListPaginator()`)
- `Api/Model/VacancyModel.php` (default response attributes)

## Verified Query Parameters

- `name`: `LIKE %...%` filter against `vacancy.name`
- `status`: boolean filter against `vacancy.status`
- `jobTitleId`: integer filter against `jobTitle.id`
- `hiringManagerId`: integer filter against `hiringManager.empNumber`
- `vacancyId`: integer filter against `vacancy.id`
- `excludeInterviewers`: boolean role exclusion flag
- `model`: `default` | `summary` | `detailed`
- `sortField`, `sortOrder`, `limit`, `offset`: sorting and pagination parameters

## Authentication Approach

Each VU authenticates independently using `ensureAuthenticated()`, `executeAuthenticatedRequest()`, `getBaseUrl()`, and `validateCredentialsEnv()` from `scripts/lib/auth.js`, with `noCookiesReset: true` enabled in k6 `options`.

- On the VU's first iteration, `ensureAuthenticated()` establishes an authenticated `_orangehrm` session in that VU's isolated cookie jar.
- On subsequent iterations of the same VU, the existing session is reused with zero additional login requests.
- If an API response returns HTTP `401` or redirects to `/auth/login`, `executeAuthenticatedRequest()` re-authenticates once and retries that read-only request at most once.
- Authentication requests remain tagged with `module: 'login'` (`operation: 'login_page'` and `operation: 'authentication'`).
- Vacancy API requests are tagged with `module: 'vacancies'` so API metrics can be analyzed separately.
- Credentials are read from `OHRM_USERNAME` and `OHRM_PASSWORD` (never hardcoded or logged).

## Operations and Workload Behavior

Configured via `OHRM_SCENARIO` using `scripts/lib/config.js` and `scripts/lib/vacancies-ops.js`:

- **Smoke (`OHRM_SCENARIO=smoke`, default)**: Executes all four operations deterministically (`1` VU, `1` iteration, `8` HTTP requests, `20` checks, no think time).
- **Timed scenarios (`baseline`, `steady`, `spike`, `soak`)**: Selects one operation per iteration using `selectVacancyOperation()` (`40%` list, `25%` filter, `20%` search, `15%` pagination), applies `applyThinkTime()` (`1â€“3 s` default) after each transaction, and rotates `name` searches across all five `PERF_TEST_*` synthetic vacancies using `rotationIndex = (__VU - 1) + __ITER`.

1. **Vacancy Listing (`operation: 'list'`)**: `GET /api/v2/recruitment/vacancies?limit=50&offset=0`
2. **Vacancy Filtering (`operation: 'filter'`)**: `GET /api/v2/recruitment/vacancies?name=PERF_TEST_&limit=50&offset=0`
3. **Vacancy Searching (`operation: 'search'`)**: `GET /api/v2/recruitment/vacancies?name=<targetVacancyName>&limit=50&offset=0`
4. **Pagination (`operation: 'pagination'`)**: `limit=2&offset=0` (page 1) and `limit=2&offset=2` (page 2), recording single-page latency to `vacancy_pagination_page_duration` and wall-clock two-page transaction duration (`Date.now()`) to `vacancy_pagination_duration`.

## Metrics and Provisional Thresholds

### Built-in Metrics
- `http_req_duration`: Individual HTTP request duration.
- `http_req_failed`: Rate of failed HTTP requests (`rate<0.01`).
- `checks`: Assertion pass rate (`rate>0.99`).

### Custom Metrics
- `vacancy_list_duration` (`Trend`, ms): `p(95)<1500`
- `vacancy_filter_duration` (`Trend`, ms): `p(95)<1500`
- `vacancy_search_duration` (`Trend`, ms): `p(95)<1500`
- `vacancy_pagination_duration` (`Trend`, ms): Combined HTTP duration of both pagination requests (`p(95)<1500`)
- `vacancy_operation_success_rate` (`Rate`): Pass rate across the four vacancy operations (`rate>0.99`)

> [!NOTE]
> All thresholds above are **provisional smoke-test targets**, not measured baseline performance results.

## Running the Test in PowerShell

```powershell
$env:OHRM_BASE_URL = "http://localhost/orangehrm/web/index.php"
$env:OHRM_USERNAME = Read-Host "Enter OrangeHRM username"
$securePass = Read-Host "Enter OrangeHRM password" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePass)
try {
    $env:OHRM_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

k6 run scripts/vacancies/vacancies.js

Remove-Item Env:OHRM_USERNAME, Env:OHRM_PASSWORD -ErrorAction SilentlyContinue
```

## Validation Status

- **Implemented**: `scripts/vacancies/vacancies.js` and `scripts/vacancies/vacancies-performance-test.md`.
- **Syntax & options validated**: `k6 inspect scripts/vacancies/vacancies.js`.
- **Live 1-VU, 1-iteration execution**: Executed and passed on **14 December 2026**.

## Smoke-Test Validation Results (1 VU, 1 Iteration)

> [!NOTE]
> The measurements below are **historical initial smoke-test measurements** from a single-VU, single-iteration run on **14 December 2026**. They are **not** load-test results, performance baselines, or scalability evidence. Subsequent integrated steady, spike, and soak runs are documented in [integrated-performance-test.md](../../docs/integrated-performance-test.md).

### Execution Environment

- **Execution date**: 14 December 2026
- **Application**: OrangeHRM OS 5.9.1 (`http://localhost/orangehrm`)
- **Tool**: k6 v2.4.0 (local execution)
- **Host**: Windows 11 Pro, Intel Core i7-14700, 7.69 GB RAM
- **Profile**: 1 VU, 1 iteration

### Execution Summary

- **Checks (`checks`)**: 20/20 (100%)
- **HTTP requests (`http_reqs`)**: 8
- **HTTP request failures (`http_req_failed`)**: 0%
- **Vacancy list P95 (`vacancy_list_duration`)**: 286.21 ms
- **Vacancy filter P95 (`vacancy_filter_duration`)**: 313.36 ms
- **Vacancy search P95 (`vacancy_search_duration`)**: 265.80 ms
- **Vacancy pagination P95 (`vacancy_pagination_duration`)**: 620.45 ms
- **Overall HTTP duration average (`http_req_duration` avg)**: 325.77 ms
- **Overall HTTP duration P95 (`http_req_duration` p(95))**: 452.91 ms
- **Vacancy operation success rate (`vacancy_operation_success_rate`)**: 100%

### Threshold Outcomes

| Threshold | Provisional Target | Status |
| --- | --- | --- |
| HTTP failure rate (`http_req_failed`) | `rate<0.01` | Passed |
| Checks (`checks`) | `rate>0.99` | Passed |
| Vacancy operation success (`vacancy_operation_success_rate`) | `rate>0.99` | Passed |
| Vacancy list P95 (`vacancy_list_duration`) | `p(95)<1500` | Passed |
| Vacancy filter P95 (`vacancy_filter_duration`) | `p(95)<1500` | Passed |
| Vacancy search P95 (`vacancy_search_duration`) | `p(95)<1500` | Passed |
| Vacancy pagination P95 (`vacancy_pagination_duration`) | `p(95)<1500` | Passed |

### Post-Integration Controlled Smoke Validation (Phase 2.3.4, 15 December 2026)

> [!NOTE]
> Controlled smoke validation (`1` VU, `1` iteration) after integrating `config.js`, `metrics.js`, and `vacancies-ops.js` â€” **not** a baseline or scalability result.

- **Checks**: 20/20 (100%)
- **Operation success (`vacancy_operation_success_rate`)**: 100%
- **HTTP failures (`http_req_failed`)**: 0%
- **HTTP 5xx (`http_5xx_rate`)**: 0%
- **List P95 (`vacancy_list_duration`)**: 345.58 ms
- **Filter P95 (`vacancy_filter_duration`)**: 331.40 ms
- **Search P95 (`vacancy_search_duration`)**: 321.66 ms
- **Pagination transaction (`vacancy_pagination_duration`)**: 687 ms
- **Pagination page P95 (`vacancy_pagination_page_duration`)**: 353.44 ms
- **Thresholds**: All configured thresholds passed.

## Known Limitations

- **Smoke-test scope only**: Runs 1 VU and 1 iteration; does not measure concurrency or scalability.
- **Read-only API coverage**: Does not test `GET /vacancies/{id}` (`VacancyDetailedModel`) or vacancy mutation endpoints.
- **Name-based search**: `VacancyDao` filters `name` with `LIKE %...%` on `vacancy.name` only (not description or job title text).
- **No explicit logout**: Sessions are not logged out at iteration end to avoid disrupting concurrent sessions.

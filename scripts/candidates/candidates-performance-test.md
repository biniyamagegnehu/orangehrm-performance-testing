# OrangeHRM Candidates Performance Test (`scripts/candidates/candidates.js`)

## Purpose and Scope

`scripts/candidates/candidates.js` implements an independent **1-VU, 1-iteration functional smoke test** for the OrangeHRM 5.9.1 Recruitment Candidates REST API (`GET /api/v2/recruitment/candidates`). It validates authenticated API access, JSON response contracts, search, keyword filtering, and pagination against the existing synthetic `PERF_TEST` candidate dataset without mutating any records.

Steady-load, spike, and soak scenarios are intentionally excluded until this smoke test passes validation.

## Candidate API Endpoint and Verified Contract

Verified against OrangeHRM 5.9.1 `CandidateAPI.php`, `CandidateSearchFilterParams.php`, `CandidateDao.php`, and `CandidateModel.php`:

- **Endpoint**: `GET {OHRM_BASE_URL}/api/v2/recruitment/candidates`
- **Default response envelope**:
  - `data`: array of candidate objects (`id`, `firstName`, `middleName`, `lastName`, `email` under the default `model=default`).
  - `meta.total`: integer total count of matching candidate records.
- **Supported query parameters used**:
  - `limit`: page size
  - `offset`: zero-based pagination offset
  - `keywords`: `LIKE %...%` filter against `candidate.keywords`
  - `candidateName`: `LIKE %...%` search against `candidate.firstName`, `candidate.middleName`, and `candidate.lastName`

## Authentication Approach

Each VU authenticates independently using `ensureAuthenticated()` and `executeAuthenticatedRequest()` in `scripts/lib/auth.js`, with `noCookiesReset: true` enabled in k6 `options`:

1. On the VU's first iteration, `GET /auth/login` obtains the `_orangehrm` session cookie and `<auth-login :token="...">` CSRF token, then `POST /auth/validate` establishes an authenticated session in that VU's isolated cookie jar.
2. On subsequent iterations of the same VU, `ensureAuthenticated()` verifies the per-VU `vuAuthenticated` flag and `_orangehrm` cookie and reuses the existing session without sending extra login requests.
3. If an API response returns HTTP `401` or redirects to `/auth/login`, `executeAuthenticatedRequest()` invalidates the VU session, re-authenticates once, and retries that read-only request at most once.

All authentication requests remain tagged with `module: 'login'` (`operation: 'login_page'` and `operation: 'authentication'`) so Candidate API timings (`module: 'candidates'`) can be analyzed separately. `scripts/login/login.js` remains untouched.

## Operations and Workload Behavior

Configured via `OHRM_SCENARIO` using `scripts/lib/config.js` and `scripts/lib/candidates-ops.js`:

- **Smoke (`OHRM_SCENARIO=smoke`, default)**: Executes all four operations deterministically (`1` VU, `1` iteration, `8` HTTP requests, `20` checks, no think time).
- **Timed scenarios (`baseline`, `steady`, `spike`, `soak`)**: Selects one operation per iteration using `selectCandidateOperation()` (`40%` list, `25%` filter, `20%` search, `15%` pagination), applies `applyThinkTime()` (`1–3 s` default) after each transaction, and rotates `candidateName` searches across `['Alex', 'Jamie', 'Jordan', 'Casey', 'Riley']` using `rotationIndex = (__VU - 1) + __ITER`.

All candidate requests carry `module: 'candidates'`, `scenario: <OHRM_SCENARIO>`, and an `operation` tag:

1. **Candidate Listing (`operation: 'list'`)**: `GET /api/v2/recruitment/candidates?limit=50&offset=0`
2. **Candidate Filtering (`operation: 'filter'`)**: `GET /api/v2/recruitment/candidates?keywords=PERF_TEST&limit=50&offset=0`
3. **Candidate Searching (`operation: 'search'`)**: `GET /api/v2/recruitment/candidates?candidateName=<firstName>&limit=50&offset=0`
4. **Pagination (`operation: 'pagination'`)**: `limit=5&offset=0` (page 1) and `limit=5&offset=5` (page 2), recording single-page latency to `candidate_pagination_page_duration` and wall-clock two-page transaction duration (`Date.now()`) to `candidate_pagination_duration`.

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `OHRM_BASE_URL` | No | `http://localhost/orangehrm/web/index.php` | Base URL for OrangeHRM `index.php` |
| `OHRM_USERNAME` | Yes | — | Local OrangeHRM account username |
| `OHRM_PASSWORD` | Yes | — | Local OrangeHRM account password |

## Running the Test in PowerShell

Use interactive prompts so credentials are never hardcoded or saved in command history:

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

k6 run scripts/candidates/candidates.js

Remove-Item Env:OHRM_USERNAME, Env:OHRM_PASSWORD -ErrorAction SilentlyContinue
```

## Metrics and Provisional Thresholds

### Built-in Metrics
- `http_req_duration`: Individual HTTP request duration.
- `http_req_failed`: Rate of failed HTTP requests (`rate<0.01`).
- `checks`: Assertion pass rate (`rate>0.99`).

### Custom Metrics
- `candidate_list_duration` (`Trend`, ms): Duration of the candidate listing request (`p(95)<1500`).
- `candidate_filter_duration` (`Trend`, ms): Duration of the `keywords=PERF_TEST` filter request (`p(95)<1500`).
- `candidate_search_duration` (`Trend`, ms): Duration of the `candidateName` search request (`p(95)<1500`).
- `candidate_pagination_duration` (`Trend`, ms): Combined HTTP duration of the two pagination requests (`p(95)<1500`).
- `candidate_operation_success_rate` (`Rate`): Pass rate across the four candidate operations (`rate>0.99`).

> [!NOTE]
> All thresholds above are **provisional smoke-test targets**, not measured performance baselines.

## Validation Status

- **Implemented and syntax/inspect validated**: `k6 inspect scripts/candidates/candidates.js`
- **Live 1-VU, 1-iteration execution**: Executed on **14 December 2026** (second attempt succeeded after an initial connection-refused failure at `localhost:80`).

## Smoke-Test Validation Results (1 VU, 1 Iteration)

> [!NOTE]
> The measurements below are **historical initial smoke-test measurements** from a single-VU, single-iteration run on **14 December 2026**. They are **not** load-test results, performance baselines, or scalability evidence. Subsequent integrated steady, spike, and soak runs are documented in [integrated-performance-test.md](../../docs/integrated-performance-test.md).

### Execution Environment

- **Execution date**: 14 December 2026
- **Application**: OrangeHRM OS 5.9.1 (`http://localhost/orangehrm`)
- **Tool**: k6 v2.4.0 (local execution)
- **Host**: Windows 11 Pro, Intel Core i7-14700, 7.69 GB RAM
- **Profile**: 1 VU, 1 iteration

### Initial Attempt (Failed — Not Counted as Successful)

- **First execution**: Failed due to connection refused at `localhost:80` (local web server unavailable at the time of the initial attempt).

### Successful Smoke-Test Execution

- **Checks (`checks`)**: 20/20 (100%)
- **HTTP requests (`http_reqs`)**: 8
- **HTTP request failures (`http_req_failed`)**: 0%
- **Candidate list P95 (`candidate_list_duration`)**: 306.42 ms
- **Candidate filter P95 (`candidate_filter_duration`)**: 290.31 ms
- **Candidate search P95 (`candidate_search_duration`)**: 432.70 ms
- **Candidate pagination P95 (`candidate_pagination_duration`)**: 721.81 ms
- **Overall HTTP duration average (`http_req_duration` avg)**: 437.92 ms
- **Overall HTTP duration P95 (`http_req_duration` p(95))**: 681.44 ms
- **Candidate operation success rate (`candidate_operation_success_rate`)**: 100%

### Threshold Outcomes

| Threshold | Provisional Target | Status |
| --- | --- | --- |
| HTTP failure rate (`http_req_failed`) | `rate<0.01` | Passed |
| Checks (`checks`) | `rate>0.99` | Passed |
| Candidate operation success (`candidate_operation_success_rate`) | `rate>0.99` | Passed |
| Candidate list P95 (`candidate_list_duration`) | `p(95)<1500` | Passed |
| Candidate filter P95 (`candidate_filter_duration`) | `p(95)<1500` | Passed |
| Candidate search P95 (`candidate_search_duration`) | `p(95)<1500` | Passed |
| Candidate pagination P95 (`candidate_pagination_duration`) | `p(95)<1500` | Passed |

### Post-Integration Controlled Smoke Validation (Phase 2.3.4, 15 December 2026)

> [!NOTE]
> Controlled smoke validation (`1` VU, `1` iteration) after integrating `config.js`, `metrics.js`, and `candidates-ops.js` — **not** a baseline or scalability result.

- **Checks**: 20/20 (100%)
- **Operation success (`candidate_operation_success_rate`)**: 100%
- **HTTP failures (`http_req_failed`)**: 0%
- **HTTP 5xx (`http_5xx_rate`)**: 0%
- **List P95 (`candidate_list_duration`)**: 357.16 ms
- **Filter P95 (`candidate_filter_duration`)**: 267.01 ms
- **Search P95 (`candidate_search_duration`)**: 245.03 ms
- **Pagination transaction (`candidate_pagination_duration`)**: 534 ms
- **Pagination page P95 (`candidate_pagination_page_duration`)**: 272.38 ms
- **Thresholds**: All configured thresholds passed.

## Known Limitations

- **Smoke-test scope only**: Executes 1 VU and 1 iteration; does not measure concurrency or scalability.
- **No browser SPA rendering**: Tests the REST v2 API directly without Vue rendering or auxiliary dropdown API calls.
- **`candidateName` search scope**: OrangeHRM 5.9.1 `CandidateDao` searches `firstName`, `middleName`, and `lastName` for `candidateName` (not `email`), so the script searches by the synthetic candidate's name rather than email.
- **No explicit logout**: Sessions are not logged out at iteration end to avoid disrupting concurrent sessions.

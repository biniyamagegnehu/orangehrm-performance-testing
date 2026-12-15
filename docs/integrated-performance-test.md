# Integrated Recruitment Performance Test (`scripts/scenarios/recruitment-mixed.js`)

## Purpose and Architecture

`scripts/scenarios/recruitment-mixed.js` executes all three OrangeHRM Recruitment read-only workloads concurrently using three independent k6 scenario executors:

- `login_workload` (`exec: 'loginScenario'`, `module: 'login'`): Executes the complete 4-request login transaction (`GET /auth/login` -> `POST /auth/validate` -> redirect -> `GET /dashboard/index`) on every iteration via `runLoginTransaction()` in `scripts/lib/auth.js`.
- `candidates_workload` (`exec: 'candidatesScenario'`, `module: 'candidates'`): Authenticates once per VU via `ensureAuthenticated()` and executes read-only Candidates operations via `scripts/lib/candidates-ops.js`.
- `vacancies_workload` (`exec: 'vacanciesScenario'`, `module: 'vacancies'`): Authenticates once per VU via `ensureAuthenticated()` and executes read-only Vacancies operations via `scripts/lib/vacancies-ops.js`.

## Authentication and Session Isolation

- `noCookiesReset: true` is set globally so `candidates_workload` and `vacancies_workload` VUs retain their isolated `_orangehrm` cookie jars across iterations (with at-most-once re-authentication on expiry via `executeAuthenticatedRequest()`).
- `resetVuSession(baseUrl)` resets `vuAuthenticated = false` and deletes **only** `_orangehrm` from `http.cookieJar()` for `baseUrl` (preserving unrelated cookies and safely ignoring missing/invalid URLs).
- `authenticateOrangeHRM()` calls `resetVuSession(baseUrl)` before requesting `/auth/login` so an untracked `_orangehrm` cookie cannot trigger a redirect to `/dashboard/index`.
- `runLoginTransaction()` clears `_orangehrm` before starting and again inside a `finally` block (even on failure), preventing any session state from leaking into a recycled VU.
- When `ensureAuthenticated()` fails in `candidatesScenario()` or `vacanciesScenario()` during timed runs, `applyThinkTime()` is applied before returning so failed VUs do not spin in a tight loop.

## VU Allocation and Total VU Cap

`assertIntegratedVuCap()` enforces `MAX_LOCAL_VUS = 8` across **all active scenarios combined** (not per-scenario):

| Profile (`OHRM_SCENARIO`) | `login_workload` | `candidates_workload` | `vacancies_workload` | Max Concurrent VUs | Duration |
| --- | --- | --- | --- | --- | --- |
| `smoke` *(default)* | 1 VU, 1 iter | 1 VU, 1 iter | 1 VU, 1 iter | **3** | ~2–5 s |
| `baseline` | 1 VU | 1 VU | 1 VU | **3** | `2m` |
| `steady` | 0→1→0 | 0→1→0 | 0→1→0 | **3** | `6m` (`30s` / `5m` / `30s`) |
| `spike` | 1→2→1 | 1→3→1 | 1→3→1 | **8** | `4m 30s` (`1m` / `15s` / `1m` / `15s` / `2m`) |
| `soak` | 0→1→0 (`0s`–`2m30s`) | 0→1→0 (`2m45s`+) | 0→1→0 (`2m45s`+) | **2** | `19m 45s` total (`15m` API hold) |

## Differences from the Original Excel Plan (`TC-INTEG-01`)

- **Conservative VU caps**: `OrangeHRM_Performance_Test_Cases.xlsx` (`TC-INTEG-01`) specifies `1→5 VUs` for `10m` hold. On the shared 7.69 GB RAM local host, `steady` is conservatively capped at **3 total VUs** (`5m` hold), `spike` at **8 total VUs** (vs. `10` in Excel `Workload Scenarios`), and `soak` at **2 concurrent VUs** (`15m` hold vs. `3 VUs, 30m`).
- **Executor split**: Rather than mixing fresh logins and API reads inside a single VU loop, three separate scenario executors isolate login session churn from API session reuse.

## Operation Distribution & Think Time

- **`smoke`**: `candidatesScenario` and `vacanciesScenario` run all 4 operations (`list`, `filter`, `search`, `pagination`) deterministically with no think time.
- **Timed profiles (`baseline`, `steady`, `spike`, `soak`)**: Select one operation per iteration (`40%` list, `25%` filter, `20%` search, `15%` pagination), rotate search terms via `(__VU - 1) + __ITER`, and apply `applyThinkTime()` (`1–3 s` default) between transactions.

## Metrics, Thresholds, and Read-Only Safety

- Uses `buildThresholds('integrated')` from `scripts/lib/metrics.js` (`http_req_failed<0.01`, `http_5xx_rate<0.005`, `checks>0.99`, per-module success rates `>0.99`, single-request 5-tier latency targets, and separate 4-request `LOGIN_TRANSACTION_THRESHOLDS`).
- Executes **only** `GET /api/v2/recruitment/candidates`, `GET /api/v2/recruitment/vacancies`, and the login flow; zero records are created, updated, or deleted.

## Environment Variables & Execution Commands

Set credentials interactively first:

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
```

Run a profile (one at a time, with 60–120 s cooldowns between runs):

```powershell
# Smoke (default)
k6 run scripts/scenarios/recruitment-mixed.js

# Baseline (3 total VUs, 2m)
k6 run -e OHRM_SCENARIO=baseline scripts/scenarios/recruitment-mixed.js

# Steady (3 total VUs, 6m)
k6 run -e OHRM_SCENARIO=steady scripts/scenarios/recruitment-mixed.js

# Spike (up to 8 total VUs, 4m 30s)
k6 run -e OHRM_SCENARIO=spike scripts/scenarios/recruitment-mixed.js

# Soak (up to 2 concurrent VUs)
k6 run -e OHRM_SCENARIO=soak scripts/scenarios/recruitment-mixed.js

# Clear credentials when finished
Remove-Item Env:OHRM_USERNAME, Env:OHRM_PASSWORD -ErrorAction SilentlyContinue
```

## Resource Monitoring & Stop Conditions

Monitor `httpd.exe`, `mysqld.exe`, `k6.exe`, and total committed RAM in Windows Task Manager / Resource Monitor. **Stop immediately (`Ctrl+C`)** if committed RAM reaches **85%** of `7.69 GB`, `http_5xx_rate >= 1%`, connection-refused errors occur, or response times exceed `10 s` across consecutive iterations.

## Integrated Soak Failure Record & Recovery Verification

### Failed Integrated Soak Execution (15 December 2026 — Recorded as Failed)

- **Artifact**: `results/integrated-soak-20261215-142452.json`
- **Outcome**: **Failed** (`19m 47s` total).
- **Results**: Login `100%` (`38/38`), Vacancies `100%` (`400/400`), Candidates `0%` (`0/1,711`), Checks `67.30%` (`3,522/5,233`), HTTP failures `0%`, HTTP 5xx `0%`, HTTP P95 `369.01 ms`.
- **Confirmed root cause**: In `soak`, `login_workload` finished at `2m30s` and k6 recycled VU #1 into `candidates_workload` at `2m45s`. `runLoginTransaction()` had left a valid `_orangehrm` cookie in VU #1's jar while `vuAuthenticated` remained `false`. `authenticateOrangeHRM()` then sent `GET /auth/login` with that cookie, causing OrangeHRM's `LoginController` to redirect (`302 -> /dashboard/index`, HTTP `200` without `<auth-login`), failing `1,711` times in a tight loop without `applyThinkTime()`.
- **Subsequent correction**: Updated `resetVuSession(baseUrl)` to delete `_orangehrm` from the VU's cookie jar, updated `authenticateOrangeHRM()` to clear stale `_orangehrm` before requesting `/auth/login`, added `finally` cookie cleanup to `runLoginTransaction()`, and added `applyThinkTime()` to failed-auth abort paths in `candidatesScenario()` and `vacanciesScenario()`.

### Regression & Short Soak Verification (`scripts/scenarios/test-auth-recovery.js`)

Separate verification executed after the session-isolation fix:
- **Case A (VU recycling)**: `runLoginTransaction()` -> `_orangehrm` cleared -> `runCandidateList()` succeeds with `noCookiesReset: true`.
- **Case B (Session-expiry recovery & bounded failure)**: `resetVuSession(BASE_URL)` clears `_orangehrm`, corrupted `_orangehrm` triggers HTTP `401` -> single re-auth + single retry succeeds, and invalid-credential re-auth fails boundedly.
- **Case C (Failed-auth pacing)**: Confirms `applyThinkTime()` delays the failed-auth abort path.
- **Short integrated soak verification**: Executed separately prior to the full 19m47.8s soak run.

### Full Integrated Soak Execution (2026-12-15 — Passed)

> [!NOTE]
> These measurements reflect a conservative local integrated soak (`2` concurrent VUs max, `20` synthetic candidates, `5` synthetic vacancies) on a shared Windows 11 host (`7.69 GB` RAM). CPU and memory peak readings were **not captured** for this run; therefore, resource utilization cannot be claimed to have stayed below the 85% stop threshold.

- **Date**: 2026-12-15
- **Scenario**: Integrated soak (`OHRM_SCENARIO=soak`, `scripts/scenarios/recruitment-mixed.js`)
- **Maximum VUs**: 2
- **Total duration**: 19m47.8s
- **Completed iterations**: 863
- **Interrupted iterations**: 1 (expected when scenario graceful stop/cutoff ended an in-flight iteration at test end)
- **HTTP requests**: 1,107
- **Checks**: 3,272/3,272 (100%)
- **HTTP failures**: 0/1,107 (0%)
- **HTTP 5xx**: 0/1,107 (0%)
- **Login success (`login_success_rate`)**: 37/37 (100%)
- **Candidate operation success (`candidate_operation_success_rate`)**: 415/415 (100%)
- **Vacancy operation success (`vacancy_operation_success_rate`)**: 411/411 (100%)
- **Thresholds**: All configured thresholds passed.

#### Latency Summary

| Scope | Average | P95 | Maximum |
| --- | --- | --- | --- |
| Overall HTTP (`http_req_duration`) | 278.03 ms | 360.47 ms | 672.77 ms |
| Login HTTP (`http_req_duration{module:login}`) | 322.63 ms | 489.09 ms | 672.77 ms |
| Candidate HTTP (`http_req_duration{module:candidates}`) | 272.59 ms | 341.77 ms | 401.01 ms |
| Vacancy HTTP (`http_req_duration{module:vacancies}`) | 269.00 ms | 332.98 ms | 381.89 ms |
| Login Transaction (`login_transaction_duration`) | 1.27 s | 1.37 s | 1.44 s |

#### Operation P95 Breakdown

- `candidate_list_duration` P95: **329.09 ms**
- `candidate_filter_duration` P95: **335.93 ms**
- `candidate_search_duration` P95: **357.29 ms**
- `candidate_pagination_duration` P95: **640.85 ms**
- `vacancy_list_duration` P95: **331.08 ms**
- `vacancy_filter_duration` P95: **336.42 ms**
- `vacancy_search_duration` P95: **336.94 ms**
- `vacancy_pagination_duration` P95: **621.99 ms**

## Saved Result Artifacts (`results/`)

- `results/integrated-baseline-20261215-140003.json`
- `results/integrated-steady-20261215-140650.json`
- `results/integrated-spike-20261215-141704.json`
- `results/integrated-soak-20261215-142452.json` *(earlier failed integrated soak: 67.30% check success, 1,711 failed checks)*

> [!NOTE]
> No raw JSON summary file is archived in `results/` for the later passing 2026-12-15 full integrated soak (`19m47.8s`).

## Verified Test Environment

- **Application**: Self-hosted OrangeHRM OS 5.9.1 (local URL `http://localhost/orangehrm`)
- **Host OS**: Windows 11 Pro
- **CPU**: Intel Core i7-14700
- **Memory**: 7.69 GB usable RAM
- **Load testing tool**: k6 2.4.0 (local execution)
- **Synthetic dataset**: 20 synthetic candidates, 5 synthetic vacancies

## Grafana Cloud Execution Evidence

The following four integrated workload runs were executed **locally with k6** against the self-hosted OrangeHRM instance and published to Grafana Cloud using `k6 cloud run --local-execution --include-system-env-vars --no-archive-upload --no-cloud-secrets --no-cloud-logs ...`; hosted Grafana Cloud load generators did **not** access `localhost`.

| Scenario | Run ID | URL |
| --- | ---: | --- |
| Smoke | 9201926 | https://friendlyartichoke504.grafana.net/a/k6-app/runs/9201926 |
| Baseline | 9202810 | https://friendlyartichoke504.grafana.net/a/k6-app/runs/9202810 |
| Steady | 9202861 | https://friendlyartichoke504.grafana.net/a/k6-app/runs/9202861 |
| Spike | 9203571 | https://friendlyartichoke504.grafana.net/a/k6-app/runs/9203571 |

> [!IMPORTANT]
> Instructor invitation to the Grafana Cloud workspace remains **outstanding** as of 15 December 2026.

## Integrated Performance Analysis

### Measured Observations

- **Candidate and vacancy request latency**: In the successful integrated runs (including the 2026-12-15 full soak: Candidate HTTP P95 `341.77 ms`, Vacancy HTTP P95 `332.98 ms`), all request latencies remained well below the configured single-request targets (`avg < 1000 ms`, `P90 < 1200 ms`, `P95 < 1500 ms`).
- **Login transaction latency**: `login_transaction_duration` (`avg 1.27 s`, `P95 1.37 s`, `max 1.44 s` in the full soak) is higher than single API calls because it aggregates four sequential HTTP requests (`GET /auth/login`, `POST /auth/validate`, redirect, and `GET /dashboard/index`).
- **Pagination transactions**: `candidate_pagination_duration` (`P95 640.85 ms`) and `vacancy_pagination_duration` (`P95 621.99 ms`) are roughly double single-request operations because each transaction executes two sequential HTTP page requests (`offset=0` and second page).
- **Reliability**: Zero HTTP failures (`0/1,107`), zero HTTP `5xx` responses (`0/1,107`), and `100%` business-operation success (`37/37` login, `415/415` candidates, `411/411` vacancies) were observed in the successful integrated soak.

### Scope of Inference

- These results are specific to the tested conservative VU levels (`2–8` VUs) and small synthetic dataset (`20` candidates, `5` vacancies).
- No database or application bottleneck has been proven without server/query profiling; observed latency differences reflect multi-request transaction composition rather than proven server saturation.

## Limitations and Recommendations

### Known Limitations

- **Small synthetic dataset**: Only `20` synthetic candidates and `5` synthetic vacancies were used; results do not represent large production tables.
- **Co-located topology**: The Windows 11 host runs OrangeHRM, its database, and k6 on the same machine (`7.69 GB` usable RAM).
- **Missing soak resource telemetry**: CPU and RAM peak readings were not captured during the passing 2026-12-15 full integrated soak.
- **Conservative local workload reductions**: Original Excel targets were scaled down for local safety (`steady` `3` VUs / `5m` hold, `spike` `8` VUs peak, `soak` `2` concurrent VUs / `15m` API hold).
- **Outstanding items**: Instructor invitation to Grafana Cloud is still pending, and the passing soak's raw JSON summary is not archived in `results/`.

### Recommendations for Future Testing

1. Execute tests against a larger synthetic dataset (hundreds/thousands of candidates and vacancies) to evaluate query scaling.
2. Run k6 from a separate load-generator host to eliminate CPU/memory contention with OrangeHRM and its database.
3. Capture server CPU, memory, and database query/slow-query profiling telemetry during load and soak runs before making database optimization claims.

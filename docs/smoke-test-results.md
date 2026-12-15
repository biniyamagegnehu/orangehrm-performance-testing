# OrangeHRM Initial Smoke-Test Results

> [!IMPORTANT]
> All measurements in this document are **historical initial smoke-test measurements** from single-VU, single-iteration runs (`1` VU, `1` iteration per module) executed on **14 December 2026** and **15 December 2026**. They are **not** load-test results, performance baselines, or scalability evidence. Subsequent integrated baseline, steady, spike, and soak executions are documented in [integrated-performance-test.md](integrated-performance-test.md).

## Test Environment

| Property | Value |
| --- | --- |
| Execution date | 14 December 2026 |
| Execution mode | Local |
| Application | Self-hosted OrangeHRM OS 5.9.1 (`http://localhost/orangehrm`) |
| Testing tool | k6 v2.4.0 |
| Operating system | Windows 11 Pro |
| CPU | Intel Core i7-14700 |
| RAM | 7.69 GB |
| Load profile | 1 VU, 1 iteration per successful run |

## Consolidated Module Comparison (1 VU, 1 Iteration)

> [!NOTE]
> Response-time comparisons across modules are **preliminary** because each module performs different operations and request counts (for example, Login executes 4 HTML/redirect requests, whereas Candidates and Vacancies each execute authentication plus REST v2 API requests totaling 8 HTTP requests).

| Module | VUs / Iterations | Checks Passed | HTTP Requests | HTTP Failures | HTTP Avg Duration | HTTP P95 Duration | Module Success Rate | Thresholds |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Login** | 1 / 1 | 13/13 (100%) | 4 | 0% | 352.74 ms | 456.11 ms | 100% | All passed |
| **Candidates** *(2nd attempt)* | 1 / 1 | 20/20 (100%) | 8 | 0% | 437.92 ms | 681.44 ms | 100% | All passed |
| **Vacancies** | 1 / 1 | 20/20 (100%) | 8 | 0% | 325.77 ms | 452.91 ms | 100% | All passed |

## Module-Specific Measurements

### Login (`scripts/login/login.js`)

- **Login transaction duration (`login_transaction_duration`)**: 1.42 seconds
- **Checks**: 13/13 (100%)
- **HTTP requests**: 4 (0% failures)
- **HTTP request duration**: 352.74 ms avg / 456.11 ms P95
- **Login success rate**: 100%

### Candidates (`scripts/candidates/candidates.js`)

- **Initial attempt (failed — not counted as a successful test)**:
  - First execution failed with connection refused at `localhost:80`.
- **Second execution (successful, 1 VU, 1 iteration)**:
  - **Checks**: 20/20 (100%)
  - **HTTP requests**: 8 (0% failures)
  - **Candidate list P95 (`candidate_list_duration`)**: 306.42 ms
  - **Candidate filter P95 (`candidate_filter_duration`)**: 290.31 ms
  - **Candidate search P95 (`candidate_search_duration`)**: 432.70 ms
  - **Candidate pagination P95 (`candidate_pagination_duration`)**: 721.81 ms
  - **Overall HTTP duration**: 437.92 ms avg / 681.44 ms P95
  - **Candidate operation success rate**: 100%

### Vacancies (`scripts/vacancies/vacancies.js`)

- **Checks**: 20/20 (100%)
- **HTTP requests**: 8 (0% failures)
- **Vacancy list P95 (`vacancy_list_duration`)**: 286.21 ms
- **Vacancy filter P95 (`vacancy_filter_duration`)**: 313.36 ms
- **Vacancy search P95 (`vacancy_search_duration`)**: 265.80 ms
- **Vacancy pagination P95 (`vacancy_pagination_duration`)**: 620.45 ms
- **Overall HTTP duration**: 325.77 ms avg / 452.91 ms P95
- **Vacancy operation success rate**: 100%

## Provisional Acceptance Targets (Configured Thresholds)

These thresholds are **provisional smoke-test acceptance targets**, kept separate from measured performance baselines:

| Metric | Provisional Target | Login | Candidates | Vacancies |
| --- | --- | --- | --- | --- |
| `http_req_failed` | `rate<0.01` (< 1%) | Passed | Passed | Passed |
| `checks` | `rate>0.99` (> 99%) | Passed | Passed | Passed |
| Module success rate (`login_success_rate` / `candidate_operation_success_rate` / `vacancy_operation_success_rate`) | `rate>0.99` (> 99%) | Passed | Passed | Passed |
| Custom transaction/operation P95 (`login_transaction_duration`, `candidate_*_duration`, `vacancy_*_duration`) | `p(95)<1500` (< 1500 ms) | Passed | Passed | Passed |

## Related Documentation

- [login-performance-test.md](login-performance-test.md)
- [candidates-performance-test.md](../scripts/candidates/candidates-performance-test.md)
- [vacancies-performance-test.md](../scripts/vacancies/vacancies-performance-test.md)

## Post-Integration Controlled Smoke Validation (Phase 2.3.4, 15 December 2026)

> [!NOTE]
> These measurements are from **controlled smoke validation** (`1` VU, `1` iteration per module) after integrating `config.js`, `metrics.js`, `candidates-ops.js`, and `vacancies-ops.js`. They are **not** baseline, load-test, or scalability evidence.

| Module | VUs / Iters | Checks | Success Rate | HTTP Failures | HTTP 5xx | Key Measurements | Threshold Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Login** | 1 / 1 | 13/13 (100%) | 100% | 0% | 0% | HTTP avg `371.18 ms`, HTTP P95 `525.29 ms`, Transaction `1.49 s` | `p(95)<1500` passed; pre-calibration `avg<1000` & `p(90)<1200` failed on 4-request transaction |
| **Candidates** | 1 / 1 | 20/20 (100%) | 100% | 0% | 0% | List P95 `357.16 ms`, Filter P95 `267.01 ms`, Search P95 `245.03 ms`, Pagination tx `534 ms` (page P95 `272.38 ms`) | All passed |
| **Vacancies** | 1 / 1 | 20/20 (100%) | 100% | 0% | 0% | List P95 `345.58 ms`, Filter P95 `331.40 ms`, Search P95 `321.66 ms`, Pagination tx `687 ms` (page P95 `353.44 ms`) | All passed |

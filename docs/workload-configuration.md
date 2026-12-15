# Shared Workload Configuration and Metrics (`config.js` & `metrics.js`)

> [!NOTE]
> These profiles and thresholds are **conservative local test configurations and provisional targets**, not completed performance results. `scripts/login/login.js`, `scripts/candidates/candidates.js`, `scripts/vacancies/vacancies.js`, and `scripts/scenarios/recruitment-mixed.js` consume `config.js` and `metrics.js`. Conservative VU/duration reductions (vs. the original Excel plan) were chosen for the local 7.69 GB usable RAM environment, which previously showed 70–79% memory usage. See [integrated-performance-test.md](integrated-performance-test.md) for integrated VU allocations and execution evidence.

## Supported Scenario Profiles

Configured in `scripts/lib/config.js` via `buildWorkloadOptions(moduleName)`:

| Scenario | Executor | Default Profile | Total Duration |
| --- | --- | --- | --- |
| `smoke` *(default)* | `per-vu-iterations` | `1 VU`, `1 iteration` (`maxDuration: 2m`) | ~1–2 s |
| `baseline` | `constant-vus` | `1 VU` for `2m` | `2m` |
| `steady` | `ramping-vus` | `0→3 VUs (30s)` → `3 VUs (5m)` → `0 VUs (30s)` | `6m` |
| `spike` | `ramping-vus` | `1 VU (1m)` → `8 VUs (15s)` → `8 VUs (1m)` → `1 VU (15s)` → `1 VU (2m recovery)` | `4m 30s` |
| `soak` | `ramping-vus` | `0→2 VUs (1m)` → `2 VUs (15m)` → `0 VUs (1m)` | `17m` *(individual module)* |

> [!NOTE]
> The `17m` `soak` profile above applies to **individual-module** runs (`login.js`, `candidates.js`, `vacancies.js`). The **integrated** soak in `scripts/scenarios/recruitment-mixed.js` uses staggered scenario executors (`login_workload` at `0s–2m30s`, then `candidates_workload` + `vacancies_workload` at `2m45s+`), reaches a maximum of `2` concurrent VUs, and runs for approximately `19m 45s` (`19m47.8s` observed). See [integrated-performance-test.md](integrated-performance-test.md) for actual integrated execution results.

## Environment Variables and Defaults

| Variable | Default | Validation |
| --- | --- | --- |
| `OHRM_SCENARIO` | `smoke` | Must be one of `smoke`, `baseline`, `steady`, `spike`, `soak`. |
| `OHRM_VUS` | Profile default | Positive integer `<= MAX_LOCAL_VUS (8)`. |
| `OHRM_RAMP_UP` | Profile default | Valid k6 duration (e.g., `30s`, `1m`). |
| `OHRM_HOLD` | Profile default | Valid k6 duration (e.g., `2m`, `5m`, `15m`). |
| `OHRM_RAMP_DOWN` | Profile default | Valid k6 duration (e.g., `15s`, `30s`, `1m`). |
| `OHRM_THINK_MIN` | `1` (seconds) | Non-negative number, `<= OHRM_THINK_MAX`. |
| `OHRM_THINK_MAX` | `3` (seconds) | Non-negative number, `>= OHRM_THINK_MIN`. |

`OHRM_BASE_URL`, `OHRM_USERNAME`, and `OHRM_PASSWORD` remain unchanged for compatibility with existing scripts.

## VU Safety Cap & Local Resource Monitoring

- `MAX_LOCAL_VUS = 8` is enforced in `scripts/lib/config.js`. Any `OHRM_VUS` or stage target above `8` throws an error immediately rather than silently clamping, and cannot be bypassed via environment variables.
- **Manual resource monitoring**: Because Apache, PHP, MySQL, and k6 share the same Windows 11 host (`7.69 GB` RAM), Windows RAM/CPU monitoring and the **85% RAM safe-stop condition** remain manual responsibilities during execution.
- **VUs vs. throughput**: Virtual users (`VUs`) represent concurrent simulated users, **not** requests per second (RPS). Actual RPS depends on response latency and think time and must be read from k6's `http_reqs` / `iterations` output.

## Think-Time Behavior

`applyThinkTime(minSeconds, maxSeconds)` sleeps for a uniform random interval between `OHRM_THINK_MIN` and `OHRM_THINK_MAX` seconds (default `1–3 s`) using k6's `sleep()`. Setting both bounds to `0` disables think time when needed.

## Metrics, Summary Stats, and Thresholds

- **Summary statistics** (`SUMMARY_TREND_STATS`): `avg`, `min`, `med`, `p(90)`, `p(95)`, `p(99)`, `max` are printed in k6 summaries separately from threshold enforcement.
- **5xx tracking**: `recordHttpStatus(res, tags)` records `status >= 500 && status < 600` into `http_5xx_rate` while preserving `{ module, operation }` tags. It is instrumented across `scripts/lib/auth.js` (`authenticateOrangeHRM`, `runLoginTransaction`), `scripts/lib/candidates-ops.js`, `scripts/lib/vacancies-ops.js`, and `scripts/login/login.js` (covering all authentication and recruitment API responses in those modules; the legacy `scripts/login/login-smoke.js` is not instrumented).
- **Thresholds** (`buildThresholds(moduleName)`):
  - `http_req_failed`: `rate<0.01` (< 1%)
  - `http_5xx_rate`: `rate<0.005` (< 0.5%)
  - `checks`: `rate>0.99` (> 99%)
  - Module success rate (`login_success_rate`, `candidate_operation_success_rate`, `vacancy_operation_success_rate`): `rate>0.99` (> 99%)
  - Latency (`http_req_duration`, module-scoped `http_req_duration{module:...}`, and single-request operation `Trend`s): `avg<1000`, `p(90)<1200`, `p(95)<1500`, `p(99)<3000`, `max<5000`
  - Complete 4-request login transaction (`login_transaction_duration`): `avg<2000`, `p(90)<2500`, `p(95)<3000`, `p(99)<4500`, `max<6000` (provisional multi-request transaction targets, kept separate from single-request HTTP latency targets).
  - Pagination total transaction (`candidate_pagination_duration`, `vacancy_pagination_duration`): `p(95)<1500`; individual page latency (`*_pagination_page_duration`) uses the full 5-tier latency thresholds.

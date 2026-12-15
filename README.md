# OrangeHRM Recruitment Performance and Scalability Testing

Performance and scalability testing suite for self-hosted **OrangeHRM OS 5.9.1** using **k6 2.4.0** (JavaScript), covering authentication, candidate retrieval/search/filtering/pagination, vacancy retrieval/search/filtering/pagination, and an integrated mixed recruitment workload.

---

## Project Overview

This project evaluates the response time, reliability, and concurrency behavior of OrangeHRM's recruitment-related flows:

- **Authentication (`login`)**: Full 4-request login transaction (`GET /auth/login`, CSRF extraction, `POST /auth/validate`, redirect, and `GET /dashboard/index`).
- **Candidates (`candidates`)**: Read-only REST v2 operations (`GET /api/v2/recruitment/candidates`) for listing, keyword filtering (`keywords=PERF_TEST`), name searching (`candidateName`), and two-page pagination.
- **Vacancies (`vacancies`)**: Read-only REST v2 operations (`GET /api/v2/recruitment/vacancies`) for listing, prefix filtering (`name=PERF_TEST_`), vacancy name searching (`name`), and two-page pagination.
- **Integrated Recruitment (`scenarios/recruitment-mixed.js`)**: Concurrent execution of login, candidates, and vacancies workloads with isolated VU cookie jars and enforced total VU caps.

> [!IMPORTANT]
> All tests target a **self-hosted local OrangeHRM installation** (`http://localhost/orangehrm`), **not** the public OrangeHRM demo.

---

## Test Environment

Verified test environment (specific to this project's runs, not a universal performance benchmark):

| Component | Verified Value |
| --- | --- |
| Operating System | Windows 11 Pro |
| CPU | Intel Core i7-14700 |
| Memory | 7.69 GB usable RAM |
| Application | Self-hosted OrangeHRM OS 5.9.1 (`http://localhost/orangehrm`) |
| Load Testing Tool | k6 2.4.0 |
| Synthetic Dataset | 20 synthetic candidates, 5 synthetic vacancies |

---

## Repository Structure

```text
orangehrm-performance-testing/
├── .gitignore
├── README.md
├── docs/                                   # Architecture, workload config, smoke & integrated reports
│   ├── integrated-performance-test.md
│   ├── login-performance-test.md
│   ├── smoke-test-results.md
│   └── workload-configuration.md
├── results/                                # Archived k6 JSON summary outputs from integrated runs
│   ├── integrated-baseline-20261215-140003.json
│   ├── integrated-soak-20261215-142452.json
│   ├── integrated-spike-20261215-141704.json
│   └── integrated-steady-20261215-140650.json
├── scripts/
│   ├── candidates/                         # Standalone Candidates k6 script and documentation
│   ├── lib/                                # Shared auth, scenario config, metrics, and ops helpers
│   ├── login/                              # Standalone Login k6 scripts
│   ├── scenarios/                          # Integrated mixed workload & auth recovery regression
│   └── vacancies/                          # Standalone Vacancies k6 script, search verifier, and docs
└── test-data/                              # Excel performance test-case workbook
    └── OrangeHRM_Performance_Test_Cases.xlsx
```

- `scripts/login/` — `login.js` (configurable login transaction test) and `login-smoke.js` (initial GET-only smoke check).
- `scripts/candidates/` — `candidates.js` and `candidates-performance-test.md`.
- `scripts/vacancies/` — `vacancies.js`, `verify-vacancy-search.js` (5-term search verifier), and `vacancies-performance-test.md`.
- `scripts/scenarios/` — `recruitment-mixed.js` (integrated 3-executor workload) and `test-auth-recovery.js` (VU recycling & session-expiry regression).
- `scripts/lib/` — `auth.js`, `config.js`, `metrics.js`, `candidates-ops.js`, `vacancies-ops.js`.
- `docs/` — Workload configuration, login docs, smoke summary, and integrated test report.
- `test-data/` — `OrangeHRM_Performance_Test_Cases.xlsx` (4 worksheets, 18 test cases).
- `results/` — Archived k6 JSON summary outputs.

---

## Prerequisites

- A working self-hosted OrangeHRM OS 5.9.1 installation.
- `k6` (v2.4.0 or compatible) installed and available on `PATH`.
- A valid local OrangeHRM account authorized to access the Recruitment module.
- PowerShell on Windows (or an equivalent shell for setting environment variables).

---

## Secure Configuration

All scripts read configuration from environment variables (`__ENV`). Never commit or hardcode credentials.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `OHRM_USERNAME` | Yes | — | Local OrangeHRM account username |
| `OHRM_PASSWORD` | Yes | — | Local OrangeHRM account password |
| `OHRM_BASE_URL` | No | `http://localhost/orangehrm/web/index.php` | Base URL for OrangeHRM `index.php` |
| `OHRM_SCENARIO` | No | `smoke` | Workload profile: `smoke`, `baseline`, `steady`, `spike`, `soak` |
| `OHRM_VUS` | No | Profile default | Positive integer VU override (`<= 8`, `MAX_LOCAL_VUS`) |
| `OHRM_RAMP_UP` | No | Profile default | Valid k6 duration for ramp-up stage (e.g., `30s`, `1m`) |
| `OHRM_HOLD` | No | Profile default | Valid k6 duration for steady/hold stage (e.g., `2m`, `5m`, `15m`) |
| `OHRM_RAMP_DOWN` | No | Profile default | Valid k6 duration for ramp-down stage (e.g., `15s`, `30s`, `1m`) |
| `OHRM_THINK_MIN` | No | `1` | Minimum think time in seconds (`>= 0`, `<= OHRM_THINK_MAX`) |
| `OHRM_THINK_MAX` | No | `3` | Maximum think time in seconds (`>= 0`, `>= OHRM_THINK_MIN`) |

Set credentials interactively in PowerShell without displaying the password or writing it to disk:

```powershell
$env:OHRM_BASE_URL = "http://localhost/orangehrm/web/index.php"
$env:OHRM_USERNAME = Read-Host "OrangeHRM username"
$securePassword = Read-Host "OrangeHRM password" -AsSecureString
$env:OHRM_PASSWORD = [System.Net.NetworkCredential]::new("", $securePassword).Password
```

Clear credentials from your shell session when finished:

```powershell
Remove-Item Env:OHRM_USERNAME, Env:OHRM_PASSWORD -ErrorAction SilentlyContinue
```

---

## Running Tests

`scripts/lib/config.js` and `scripts/scenarios/recruitment-mixed.js` enforce a hard local safety cap of **`MAX_LOCAL_VUS = 8`** (individual modules and total concurrent VUs across all integrated executors cannot exceed `8`).

### Individual Module Tests (`login`, `candidates`, `vacancies`)

Each standalone script defaults to `OHRM_SCENARIO=smoke` (`1` VU, `1` iteration) and accepts `OHRM_SCENARIO` (`smoke`, `baseline`, `steady`, `spike`, `soak`):

```powershell
# Smoke tests (1 VU, 1 iteration)
k6 run scripts/login/login.js
k6 run scripts/candidates/candidates.js
k6 run scripts/vacancies/vacancies.js

# Example: 1-VU, 2-minute baseline for an individual module
k6 run -e OHRM_SCENARIO=baseline scripts/candidates/candidates.js
```

### Integrated Recruitment Scenario (`scripts/scenarios/recruitment-mixed.js`)

Runs three independent k6 scenario executors (`login_workload`, `candidates_workload`, `vacancies_workload`), keeping fresh per-iteration login isolated from per-VU session reuse in Candidates and Vacancies:

```powershell
# Smoke (1 VU per module, 3 total VUs, 1 iteration each)
k6 run scripts/scenarios/recruitment-mixed.js

# Baseline (1 VU per module, 3 total VUs, 2 minutes)
k6 run -e OHRM_SCENARIO=baseline scripts/scenarios/recruitment-mixed.js

# Steady (0->1->0 per module, 3 total VUs max, 6 minutes)
k6 run -e OHRM_SCENARIO=steady scripts/scenarios/recruitment-mixed.js

# Spike (3->8->3 total VUs across modules, 4m 30s)
k6 run -e OHRM_SCENARIO=spike scripts/scenarios/recruitment-mixed.js

# Soak (staggered login 0-2m30s, then 1 VU cand + 1 VU vac; max 2 concurrent VUs)
k6 run -e OHRM_SCENARIO=soak scripts/scenarios/recruitment-mixed.js
```

---

## Workload and Acceptance Targets

- **Baseline**: Single-user reference (`1` VU for `2m` per module; `3` total VUs in integrated baseline).
- **Steady**: Sustained normal load (`0→3→0` VUs over `6m` individual; `3` total VUs over `6m` integrated).
- **Spike**: Sudden load surge and recovery observation (`1→8→1` VUs individual; `3→8→3` VUs integrated, `4m 30s`).
- **Soak**: Long-duration stability check (`0→2→0` VUs over `17m` individual; staggered `2` max concurrent VUs over `~19m 45s` integrated).

Acceptance thresholds (e.g., `http_req_failed < 1%`, `http_5xx_rate < 0.5%`, `checks > 99%`, single-request `P95 < 1500 ms`, and 4-request login transaction `P95 < 3000 ms`) are **provisional project targets**, not universal industry standards.

---

## Results and Evidence

### Project Documentation & Workbook

- [Login Performance Test](docs/login-performance-test.md)
- [Candidates Performance Test](scripts/candidates/candidates-performance-test.md)
- [Vacancies Performance Test](scripts/vacancies/vacancies-performance-test.md)
- [Integrated Recruitment Performance Test](docs/integrated-performance-test.md)
- [Smoke-Test Results](docs/smoke-test-results.md)
- [Workload Configuration & Metrics](docs/workload-configuration.md)
- [Test Case Workbook](test-data/OrangeHRM_Performance_Test_Cases.xlsx)

### Grafana Cloud Runs (Local Execution Published to Cloud)

These integrated runs were executed **locally with k6** against `http://localhost/orangehrm` and published to Grafana Cloud (`k6 cloud run --local-execution ...`); hosted Grafana Cloud load generators did not access `localhost`:

- **Smoke**: https://friendlyartichoke504.grafana.net/a/k6-app/runs/9201926
- **Baseline**: https://friendlyartichoke504.grafana.net/a/k6-app/runs/9202810
- **Steady**: https://friendlyartichoke504.grafana.net/a/k6-app/runs/9202861
- **Spike**: https://friendlyartichoke504.grafana.net/a/k6-app/runs/9203571

### Soak Execution Disclosures

- The archived `results/integrated-soak-20261215-142452.json` is from the **earlier failed** integrated soak run (`67.30%` check success, `1,711` failed Candidate checks due to VU recycling before the session-isolation fix).
- After fixing session isolation and passing `scripts/scenarios/test-auth-recovery.js`, the **later successful** full integrated soak completed in `19m47.8s` (`863` completed iterations, `1` interrupted iteration, `1,107` HTTP requests, `3,272/3,272` checks passed, `0` HTTP failures/`5xx`, `100%` Login/Candidates/Vacancies success, all thresholds passed) and is documented in [docs/integrated-performance-test.md](docs/integrated-performance-test.md). No separate raw JSON summary was archived for that passing soak run.

---

## Limitations and Safety

- **Small synthetic dataset**: Only `20` synthetic candidates and `5` synthetic vacancies exist; results cannot be generalized to large production databases.
- **Co-located topology**: OrangeHRM, its database, and k6 share the same Windows 11 host (`7.69 GB` RAM).
- **Conservative workload reductions**: Profiles were scaled down from the original Excel plan (`3` VUs vs. `5` VUs steady; `8` VUs vs. `10` VUs spike; `2` VUs / `15m` vs. `3` VUs / `30m` soak) for local host stability.
- **Missing soak telemetry**: Peak CPU and RAM readings were not captured during the passing `19m47.8s` integrated soak.
- **Read-only scope**: Controlled creation (`TC-CREATE-01`) was intentionally not executed; apart from authentication, all workloads are strictly read-only.
- **Operational safety**: Never test the public OrangeHRM demo or unauthorized systems, never commit credentials, and monitor host CPU/RAM during runs (stop immediately if RAM exceeds `85%` or errors spike).

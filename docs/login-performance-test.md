# OrangeHRM Login Performance Test (`scripts/login/login.js`)

## What the Test Measures

`scripts/login/login.js` implements an end-to-end authentication smoke test (1 VU, 1 iteration) for self-hosted OrangeHRM 5.9.1. It measures the latency and functional reliability of a complete user login transaction, from loading the login page to accessing an authenticated dashboard page.

## Authentication Transaction Flow

Each virtual user maintains an isolated HTTP cookie jar (`k6/http` default per-VU session) and executes the following steps:

1. **Login Page (`operation: login_page`)**: Sends `GET {OHRM_BASE_URL}/auth/login`, verifies HTTP 200, `text/html` content type, and the presence of the `<auth-login` Vue component.
2. **CSRF Token Extraction**: Extracts the CSRF token from `<auth-login :token="&quot;...&quot;">` (with a fallback for hidden `_token` inputs). If extraction fails, the iteration stops immediately.
3. **Authentication (`operation: authentication`)**: Submits `POST {OHRM_BASE_URL}/auth/validate` with `_token`, `username`, and `password`, follows the redirect, and verifies that the final response is HTTP 200 and did not redirect back to `/auth/login` or display `<auth-login` / `Invalid credentials`. If authentication fails, the iteration stops immediately.
4. **Authenticated Dashboard (`operation: authenticated_dashboard`)**: Sends `GET {OHRM_BASE_URL}/dashboard/index` and verifies HTTP 200, `text/html` content type, `/dashboard/index` URL (not `/auth/login`), and the authenticated application shell (`window.appGlobal` without `<auth-login`).

All requests are tagged with `module: login` and their respective `operation` tag.

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `OHRM_BASE_URL` | No | `http://localhost/orangehrm/web/index.php` | Base URL for OrangeHRM `index.php` |
| `OHRM_USERNAME` | Yes | — | Local OrangeHRM account username |
| `OHRM_PASSWORD` | Yes | — | Local OrangeHRM account password |

## Running the Test in PowerShell

Use interactive prompts so credentials are never stored in files or command history:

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

k6 run scripts/login/login.js
```

To clear the credentials from your current PowerShell session after testing:

```powershell
Remove-Item Env:OHRM_USERNAME, Env:OHRM_PASSWORD -ErrorAction SilentlyContinue
```

## Metrics

- **`http_req_duration`** *(built-in)*: Individual HTTP request latency across all tagged operations (`login_page`, `authentication`, `authenticated_dashboard`).
- **`http_req_failed`** *(built-in)*: Rate of failed HTTP requests (network errors or non-2xx/3xx responses).
- **`checks`** *(built-in)*: Pass rate across all functional assertions (HTML checks, CSRF extraction, redirect checks, dashboard verification).
- **`login_transaction_duration`** *(custom `Trend`, ms)*: Total end-to-end wall-clock duration from requesting `/auth/login` through verifying `/dashboard/index`.
- **`login_success_rate`** *(custom `Rate`)*: Fraction of iterations in which every step—login page load, CSRF extraction, authentication, and dashboard verification—succeeded.

## Provisional Thresholds

These thresholds are initial smoke-test targets, **not** measured baseline results, and should be calibrated after baseline runs:

- `http_req_failed`: `rate<0.01` (HTTP failure rate below 1%)
- `checks`: `rate>0.99` (Check pass rate above 99%)
- `login_success_rate`: `rate>0.99` (End-to-end authentication success rate above 99%)
- `login_transaction_duration`: `p(95)<1500` (95th percentile full login transaction under 1500 ms)

## Known Limitations

- **Single-user / 1-VU smoke scope**: Only validates 1 VU and 1 iteration; steady-load, spike, and soak profiles are not yet configured.
- **No browser JS execution**: k6 tests the HTTP/HTML/form-submission layer and does not execute client-side Vue rendering or subsequent XHR/API calls made by the dashboard SPA.
- **No explicit logout**: Sessions are not explicitly logged out during the test so shared/concurrent sessions are not disrupted; under higher VU counts, PHP session storage growth should be monitored.
- **Locale-dependent error check**: The `Invalid credentials` text check assumes the default English locale in OrangeHRM, though the primary redirect check (`!r.url.includes('/auth/login')` and `!<auth-login`) is locale-independent.

## Smoke-Test Validation Results (1 VU, 1 Iteration)

> [!NOTE]
> The measurements below are from a **single-VU, single-iteration smoke test** used to validate functional authentication behavior. They do **not** represent a performance baseline or scalability result.

### Execution Summary

- **Execution mode**: Local
- **Virtual users**: 1
- **Iterations**: 1
- **Authentication success (`login_success_rate`)**: 1/1 (100%)
- **Checks (`checks`)**: 13/13 passed (100%)
- **HTTP requests (`http_reqs`)**: 4
- **HTTP request failures (`http_req_failed`)**: 0 (0%)
- **Average HTTP request duration (`http_req_duration` avg)**: 352.74 ms
- **P95 HTTP request duration (`http_req_duration` p(95))**: 456.11 ms
- **Login transaction duration (`login_transaction_duration`)**: 1.42 seconds
- **Login transaction P95 (`login_transaction_duration` p(95))**: 1.42 seconds

### Threshold Outcomes

| Threshold | Target | Status |
| --- | --- | --- |
| HTTP failure rate (`http_req_failed`) | `rate<0.01` | Passed |
| Checks (`checks`) | `rate>0.99` | Passed |
| Authentication success (`login_success_rate`) | `rate>0.99` | Passed |
| Login transaction P95 (`login_transaction_duration`) | `p(95)<1500` | Passed |

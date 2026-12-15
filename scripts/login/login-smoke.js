import http from 'k6/http';
import { check } from 'k6';

export const options = {
    vus: 1,
    iterations: 1,
};

export default function () {
    const response = http.get(
        'http://localhost/orangehrm/web/index.php/auth/login'
    );

    check(response, {
        'login page returns HTTP 200': (r) => r.status === 200,
        'response is HTML': (r) =>
            r.headers['Content-Type']?.includes('text/html'),
    });
}

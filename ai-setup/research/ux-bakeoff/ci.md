# CI time per variant, wall seconds on a quiet machine (load under 9 of 10 cores)

| | build | calendar browser tests | visual suite |
|---|---|---|---|
| today (v0) | 10 s | 7 s 19 passed | 73 s 84 passed |
| control | 10 s | 12 s 33 passed | 86 s 12 failed 72 passed |
| a-frontend-design | 12 s | 13 s 1 failed 27 passed | 87 s 12 failed 72 passed |
| b-impeccable | 11 s | 11 s 28 passed | 87 s 12 failed 72 passed |
| c-library | 11 s | 10 s 26 passed | 87 s 12 failed 72 passed |
| d-critic | 11 s; 10 s | 11 s 31 passed; 10 s 31 passed | 86 s 12 failed 72 passed; 86 s 12 failed 72 passed |

The 12 visual failures per variant are the 6 calendar shots in light and dark, each expected to change with a redesign; no other screen changed. Failing shots are retried, which explains the longer visual time. Runs under load (up to 40) took 2 to 5 times longer and are left out.
One extra flaky failure: a-frontend-design, "Error: not visible", 1 of 2 calendar runs.
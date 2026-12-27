# Validation report

Date: December 27, 2026

Environment: Linux, Node.js v22.16.0. No npm runtime packages or third-party game services were installed or required.

## Automated results

**50 tests passed. 0 failed, skipped, or cancelled.**

Command:

```sh
node --test tests/*.test.mjs
```

The suite contains:

- **35 engine tests:** creation, solo AI counts, input validation, player authentication, secret exclusion, host permissions, unique countries, minimum opponents, join restrictions, room capacity, synchronized captures, invalid troop amounts, failed attacks, building ownership/costs, economic production, captured buildings, reinforcement/withdrawal, upgrades, warships, losing bases, missile damage/cost/cooldown, duplicate-command prevention, player-ID spoof prevention, victory/elimination, rematches, leaving/surrender, host transfer, AI behavior, difficulty, long-simulation invariants, expiry/capacity, snapshot immutability, unattended-game pausing, and command limits.
- **7 real HTTP tests:** served files/health/config, independent authenticated clients, simultaneous conflicting commands, cross-origin and unauthorized requests, malformed/oversized JSON, private-file protection/security headers, and AI progression through polling.
- **8 client-flow tests:** actual browser-client JavaScript is executed against a live local server using a minimal DOM harness. Tests cover boot, solo play, building/attacking, two independent clients, refresh recovery, invitation URL handling, credential-free invite links, AI updates, and leaving.

All three JavaScript files passed Node syntax checks.

The standalone production entry point was started with a PORT environment variable. The HTTP health endpoint returned status=ok, the homepage loaded, and the process shut down after the smoke test.

The Render YAML was parsed locally and checked to contain one Node web service on the Free plan, no database, the intended health path, and source auto-deploy disabled. This was a local structural check, not a Render API validation or cloud deployment.

The original four uploaded files were preserved byte-for-byte in `original/`.

## Not validated

- No service was created in a Render account. No public URL or deployment ID exists for this package from this session.
- The DOM harness is not a full browser. Visual layout, canvas appearance, native touch/clipboard behavior, and real Android/iOS/desktop browser rendering were not tested in an installed browser.
- No external multi-device latency test, free-tier load test, billing-cap test, independent security audit, durable-save test, or availability guarantee is provided.

The tests establish local engine/API/client-flow behavior, not a completed public deployment.

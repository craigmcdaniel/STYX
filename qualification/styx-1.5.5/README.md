# STYX 1.5.5 Preview 1 qualification

This directory contains sanitized qualification summaries. Raw browser traces, temporary databases, local paths and operational telemetry remain in the ignored release evidence directory.

## Reproduce

Requirements are Node.js 22.13 or later, npm, Python 3.12, native Node SQLite, the pinned DuckDB Node package, Docker Engine with Compose, and Microsoft Edge. Install JavaScript dependencies with npm ci. Create an isolated Python environment, install examples/requirements.txt and tools/qualification/requirements.txt, and set RELAY_TEST_DB=1 plus STYX_PYTHON_EXAMPLE to that environment's Python executable.

Run npm run test:all for the complete regression suite. Run python tools/qualification/run.py --category all for the release harness. It creates a unique output directory below release/qualification/styx-1.5.5/. Use --out with a new path to select another location. Individual categories are baseline, security, privacy, portable, docker, browser, performance and integration.

The integration check is read-only and separately gated. It does not submit a Dagu operation. The current STYX authorization boundary does not include Dagu, so direct infrastructure execution must not be represented as STYX integration.

## Isolation and cleanup

Portable validation extracts into a fresh path containing spaces, installs pinned dependencies, runs all suites and verifies graceful reader shutdown plus registry recovery. Docker validation uses a unique image and container name, an ephemeral loopback port, and no persistent database volume. It removes only resources it created. Browser checks use disposable contexts with external requests blocked. The browser harness disables native crypto.randomUUID to exercise the compatibility fallback.

The Dockerfile serves static files and has no mutable database volume. Portable-reader checks cover registry persistence. Standalone and public simulation use synthetic data. The public build disables reader access, provider downloads and deployment controls.

## Browser matrix

The browser matrix covers desktop at 1920 x 1080, laptop at 1366 x 768, tablet landscape at 1280 x 800, tablet portrait at 800 x 1280, and mobile at 390 x 844 in standalone, static and public-simulation modes. A separate non-localhost HTTP case routes a reserved origin through an isolated fixture server and verifies operation with no secure context and no native crypto.randomUUID. The matrix checks workflow editing and execution, event history, cancellation, snapshots, DuckDB and provider simulations.

Touch emulation does not establish physical device behavior. No physical tablet testing is claimed. The walkthrough is a separate companion deliverable and is excluded from runtime and distribution packages.

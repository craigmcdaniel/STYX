# Validation and qualification

## Regression prerequisites

Use Node.js 22.13 or later, npm, Python 3.12, native Node SQLite, the pinned DuckDB Node package and the approved local Python MCP example.

Create an isolated Python environment. Install examples/requirements.txt for the Python MCP provider and tools/qualification/requirements.txt for PDF scanning and browser automation. The browser category uses the installed Microsoft Edge channel through the pinned Playwright package.

Install Node packages with npm ci. Set RELAY_TEST_DB=1 and STYX_PYTHON_EXAMPLE to the isolated environment's Python executable. Run npm run test:all. The suite uses synthetic fixtures, disposable storage and the approved Python example. It does not require remote or private infrastructure.

## Qualification entry point

Run tools/qualification/run.py or npm run qualify. The runner checks prerequisites, writes a new evidence directory under release/qualification/styx-1.5.5/, and emits results.json, category logs and a summary. A new output path can be selected with --out.

The categories are baseline, security, privacy, portable, docker, browser, performance and integration. Run one category with --category followed by its name. A complete simulation-preview run uses --category all. The integration category is recorded as blocked when the read-only infrastructure probe is not explicitly enabled. This does not represent STYX-to-Dagu invocation. The current authorization boundary does not include Dagu.

For a read-only test-target inspection, explicitly set STYX_QUAL_SSH_TARGET and STYX_QUAL_CONTAINER, then pass --infrastructure. This check only inspects status and availability. It does not submit a job or restart a container. Do not use direct infrastructure commands to claim end-to-end STYX orchestration.

## Distribution checks

The portable test extracts to a new path containing spaces, verifies test fixtures and commands, installs the lockfile dependencies, runs all regression suites, starts a temporary reader and checks shutdown and local registry recovery. Docker validation builds a unique image and container, uses an ephemeral loopback port, probes startup and restart, then deletes only resources created by that run.

The standalone edition is tested offline. Static and public simulation checks use disposable local origins with external requests blocked. The public build disables reader access and privileged controls and uses synthetic data only.

## Browser coverage

Microsoft Edge through Playwright is tested at 1920 x 1080, 1366 x 768, 1280 x 800, 800 x 1280 and 390 x 844. The test matrix covers standalone, static and public-simulation modes. It checks navigation, touch emulation, providers, capability schemas, workflow editing, validation, simulation, cancellation, history, snapshots, DuckDB, focus, draft preservation, invalid JSON, direct navigation and refresh.

Browser touch emulation is not physical-device testing. No physical tablet result is claimed. Screenshots and traces remain in local qualification evidence because traces may contain local paths and transient ports.

## Privacy and checksums

The privacy scanner reports only finding class and file path. It checks common private IPv4 ranges, private domain suffixes, user-home paths, the private source repository URL and credential-like material. It scans PDF text and supported archive text. It preserves third-party notices. It is a screening tool and must be paired with human review.

Generate SHA-256 checksums for every candidate artifact and verify them independently. Do not include Git metadata, local databases, pairing keys, provider credentials or operational execution records in public archives.

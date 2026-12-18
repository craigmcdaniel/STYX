# STYX workflow workspace

Open **Workflows** in the workbench. The catalog contains Status and sum and Result mapping. Select a workflow to inspect its steps. Duplicate it to keep a separate draft, or delete a session draft when at least one remains.

Choose an approved sample capability for each step. Integer fields accept literals or a previous step result with a JSON Pointer. An empty pointer selects the scalar result. Configure a condition using a preceding step and an expected JSON scalar. Add or remove steps as needed.

Select **Validate and plan** to check the definition and inspect the immutable plan. Select **Run simulation** to execute it. During a run, only execution status and history are updated. The editor DOM is left intact, so focus, in-progress edits and open step or history details remain available. Cancel a running simulation to stop subsequent steps. Expand a run's steps and event timeline to inspect decisions, receipts, outcomes and history gaps.

The status example checks Online before adding 19 and 23. The mapping example uses the first sum as an input to a later addition. Changing an input can make an assertion fail. Update the expected output to match the intended test.

## Scope

Definitions and history live in the current browser tab. Reloading resets them. Draft edits and invalid JSON text are kept separately for each workflow while switching between catalog entries. Invalid JSON in a condition or expected-output field remains visible, marks the field invalid, and disables planning and execution until corrected. The sample catalog includes only the approved Python example capabilities. No live gateway, reader, operational database or credentials are used by the workflow workspace. The separate provider workspace retains its existing behavior.

The browser bundle uses the shared STYX planner, contracts, bindings, coordinator and event handling. The build embeds the JSON schema and a precompiled validator to satisfy the existing content security policy. The browser crypto shim uses SHA-256 and SHA-1 for the same deterministic plan identifiers. Browser JavaScript cannot reliably detect proxies, so the adapter accepts only locally constructed sample data. It is unsuitable for untrusted provider responses.

Live workflow controls remain unavailable. Protected keys, operator authentication, rollback detection, controlled restoration and physical storage durability remain required production gates.

## Rebuild and verify

Run `npm ci` and `npm run build:workflows`. The build regenerates the browser bundle and appends the workflow styles to the workbench stylesheet. Run `npm test` for the application suite. In the portable engineering ZIP, `npm run test:all` runs the application, synthetic architecture, SQLite/recovery, gateway and restricted-coordinator suites. It requires the documented Python MCP test environment and native DuckDB. The suite fixture trees are included recursively, including nested fixture directories and the complete `research/styx-1.5` test data tree. Use `python tools/package.py <fresh-directory>` for the portable kit, standalone HTML and static site. Use `python tools/public-demo.py <fresh-public-directory>` for the synthetic public staging tree. These commands do not publish anything.

For browser acceptance, install Playwright in a test environment with Edge available, then run `python tests/workflows-browser.py <release-directory>`. The public staging directory must be named `public-demo` inside the release directory. From the repository root, `python tests/workflows-browser.py <release-directory>` checks interaction preservation, invalid JSON blocking, per-workflow draft/revision state, offline/static/public behavior and both desktop and constrained viewports.
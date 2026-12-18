# STYX 1.5.5 Preview 1 engineering qualification

**Recommendation: CONDITIONALLY READY for independent engineering review and the release manager's publication decision.**

This candidate is simulation-only. The qualification harness passed against an isolated sanitized staging checkout. No public repository was changed, no Site was deployed, no service was restarted, and no live workflow was enabled.

## Baseline and provenance

- Authoritative development checkpoint: `0dfd92c772469029b5dcb8cdbc9ddc2c37a58a1f`.
- The original `development/styx-1.5.5` checkout and its origin tracking head were both at that checkpoint and clean when inspected.
- Qualification source checkpoint: `cb272bf97d65359dc62c4d8eded93ae26c44a2fa`.
- Qualification ran in a separate local staging clone on an isolated branch with no configured remote.
- The original development branch and hosted STYX preview remain unchanged.
- The source archive excludes Git history. Third-party notices remain. No project-level license was added.

The final evidence commit is recorded in the separate release manifest generated beside the artifacts. Nothing was pushed, merged, tagged, or published.

## Engineering changes

- Sanitized public source and demonstration content, including synthetic-only data and generic host labels. Private execution material, local paths, private URLs, and Git history are excluded from the public source archive.
- Added a UUID helper that uses native `crypto.randomUUID` or secure Web Crypto randomness and fails closed if secure randomness is unavailable.
- Added regression coverage for browsers on non-localhost HTTP when native `crypto.randomUUID` is missing.
- Updated direct AJV dependency to 8.20.0 for GHSA-2g4f-4pwh-qvx6. AJV `$data` remains disabled.
- Added reproducible qualification steps for portable extraction, Docker Compose, browser, privacy, security, performance, and read-only infrastructure checks.

## Results

| Category | Result |
| --- | --- |
| Full `npm run test:all` | 345 passed, 0 failed, 0 skipped |
| Extracted portable package `npm run test:all` | 345 passed, 0 failed, 0 skipped |
| Additional provider-security negatives | 7 passed |
| Playwright browser cases | 16 passed, 0 failed |
| Source privacy scan | 196 files in the full harness, 198-file final report tree, 0 findings in both scans |
| Dependency audit | 0 vulnerabilities at every severity |
| Isolated Docker Compose lifecycle | Validation, startup, health, restart, archive scan, shutdown, cleanup passed |
| Read-only infrastructure probe | Dedicated test container healthy; Dagu 2.28.1 available; no workflow submitted |
| Total harness time | 177.91 seconds |

The 16 browser cases cover offline HTML, static, and public simulation at 1920x1080, 1366x768, 1280x800, 800x1280, and 390x844. They check responsive layout, navigation, scrolling, navigation target height, workflow validation/execution, invalid JSON blocking execution, focus/edit preservation, event history inspection, cancellation, and simulation-only provider interactions.

Touch input was emulated for viewports up to 1280 pixels wide. This is browser emulation, not physical tablet testing.

The HTTP UUID case used a reserved non-localhost origin routed to the isolated local test server. The context was insecure and native `crypto.randomUUID` was disabled. The secure Web Crypto fallback passed. This does not promise operation on origins where secure Web Crypto is unavailable.

## Candidate artifacts

The complete generated `artifact-manifest.json` beside this report lists all hashes, including the source archive and public static asset tree.

| Artifact | Size | SHA-256 |
| --- | ---: | --- |
| Portable workbench ZIP | 9,664,192 bytes | `9035cb3daa526cc7f9ab752df16b34d7029ba43270479dbd683f511208271eb1` |
| Standalone offline HTML | 14,419,262 bytes | `d5d35d27c55372ec625327bb3523677e215e83f44f0fe79c01edb8e8ce1b2162` |
| Docker image archive | 37,337,088 bytes | `855f59f55f27a314e5737ce2c15e9d06ece99e85c93e1e8935702f216b4df8f0` |

The portable ZIP extracted successfully under a path containing spaces. Its packaged tests/fixtures and `npm ci` worked. Registration persisted across graceful shutdown and restart. The standalone HTML passed offline acceptance. The public simulation made no live calls. Docker serves static assets and has no database or volume. DuckDB snapshot/reopen and storage cases are included in the full suite.

## Security and privacy

The targeted AJV update removes the affected version range. `npm audit` reported zero vulnerabilities. Existing provider allowlists and authorization boundaries are unchanged. Live orchestration remains unavailable in hosted/public simulation. Source and artifact scans found no private endpoint, credential, home-directory path, private IP, or real execution record.

There is no project-level license decision. Preserve all third-party notices and have the release manager decide licensing independently.

## Controlled infrastructure integration

The designated disposable test container was inspected read-only and reported running and healthy. Dagu 2.28.1 was available on the engineering host. No Dagu job was submitted and no container restart occurred.

STYX has no approved Dagu capability or route for this operation. This is not end-to-end STYX orchestration. The integration gap is recorded rather than bypassed.

## Defects resolved

1. Extracted-package qualification initially selected the ambiguous Windows `npm` command. The helper now selects `npm.cmd` on Windows; the clean extracted test run and restart check passed.
2. Archive scanning initially produced a vendor-code false positive. The scanner now preserves archive member paths and applies documented vendor exclusions; source and release artifact scans passed.
3. Docker qualification now uses a unique Compose project/image, ephemeral loopback port, restart/health check, archive scan, and verified cleanup. No existing containers were targeted.
4. The non-localhost HTTP UUID failure is fixed with secure Web Crypto fallback and focused/browser regression coverage.

## Guided walkthrough companion

The walkthrough remains a separate companion, outside the STYX runtime package.

- Original source checkpoint: `b887f50066a32f6e5ae9bbcc529b1052b10be6a7`.
- Supplied original source ZIP checksum was independently verified.
- The public-safe derivative bundles a printable guide, editable source, versioned JSON/schema, acceptance evidence, and seven annotated screenshot illustrations.
- Four screenshots are privacy-redacted visual derivatives; unredacted originals and Git history are excluded. Hosted destinations are null. The original hosted companion remains private.
- The original hosted companion evidence reports 21/21 pass. Those results apply to the original hosted companion, not this modified derivative.
- This derivative passed 8 content/PDF tests and JSON Schema validation. It was not browser-tested in this environment because the local Chromium runtime is unavailable. No physical tablet was tested.

The companion is supplemental and requires separate release-manager review before publication. It is not part of the STYX portable ZIP or Docker image.

## Remaining limitations

- The existing hosted STYX Site was preserved, not replaced, and not browser-retested against these artifacts. The automated results cover offline HTML, static, public simulation, and the isolated HTTP UUID case.
- STYX-to-Dagu execution remains unsupported and disabled. Dagu availability alone is not evidence of STYX execution.
- Live provider operations remain gated. This candidate is simulation-only.
- Touch input was emulated; no physical device was tested.
- The sanitized walkthrough derivative has no new browser run.
- No project-level license decision is included.

## Reproduction

From the isolated staging checkout, with Node.js 22.13+, Docker Compose, Microsoft Edge, Python dependencies in `tools/qualification/requirements.txt`, the approved Python MCP test environment, and the read-only test target configured:

```powershell
npm ci
$env:RELAY_TEST_DB = '1'
$env:STYX_PYTHON_EXAMPLE = '<approved Python MCP executable>'
$env:STYX_QUAL_SSH_TARGET = '<read-only SSH alias>'
$env:STYX_QUAL_CONTAINER = '<dedicated disposable container>'
python tools/qualification/run.py --category all --out release/qualification/styx-1.5.5/review --infrastructure
```

The harness uses unique temporary resources and ephemeral Docker ports, checks cleanup, and returns nonzero on failure. The infrastructure option only checks the explicitly configured target and Dagu version. It does not submit a job or restart a container.

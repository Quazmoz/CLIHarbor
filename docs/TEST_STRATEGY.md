# Test Strategy

## 1. Testing philosophy

CLIHarbor sits between a browser and powerful local CLIs. Tests must preserve user intent, prevent unexpected executable/argv authority, and fail safely when packs, PATH, tools, or external output change.

The highest-risk code is pack validation/trust, tool discovery, execution planning/process lifecycle, auth orchestration, and untrusted output handling—not static UI markup.

### GitHub Actions authorization and execution cadence

GitHub Actions are **manual-only** for CLIHarbor. No workflow should automatically run on commits, pushes, PRs, merges, tags, or schedules, including short-lived feature qualification workflows. Do not dispatch Actions from an agent, GitHub API/CLI, or UI without the user's specific instruction authorizing CI for a production-release candidate or another named exception. Development requests are not standing CI authorization.

Use local Go, TypeScript, frontend synchronization, regression, and browser checks for normal development. Explicitly report skipped or platform-unavailable tests. This policy changes *when and where* qualification runs, not the required tests or release acceptance criteria: once a production release and GitHub Actions use are explicitly authorized, manually run the full applicable workflow for the exact target commit before release.

### Test architecture conventions (2026-10-22)

**Frontend network fakes are fail-loud by default.** `web/src/test/setup.ts` installs an empty `FakeBackend` (`web/src/test/fakeBackend.ts`) before every test. Any `fetch` no declared route answers is recorded, and `afterEach` fails the test, naming each method and path. Previously, files built their own `fetch` stubs that returned a silent 404, or left real jsdom `fetch` in place, so a component calling a new, renamed or unexpected endpoint showed an error state the test never checked, and still passed. Use `installFakeBackend({ 'GET /api/v1/runs': { body } })` (a bare `/path` means GET; later `backend.on(...)` calls override earlier routes, including `bootRoutes()`), and assert traffic with `backend.calls(key)` and `backend.bodies(key)`. The shared `FakeEventSource` replaces the per-file SSE fakes. Legacy files that call `vi.stubGlobal('fetch', ...)` still work; migrate them when you touch them. `OverviewPage`, `PlatformPage` and the kit's own tests are the reference.

**Frontend runner.** Vitest uses `pool: 'vmThreads'`: one jsdom per worker VM instead of one per file, with per-file module isolation kept. On a 2-core Linux sandbox the full suite went from 108–247 s (jsdom setup was about 75% of wall time) to about 21 s. If a future test depends on cross-realm `instanceof` behaviour, run that file with `// @vitest-pool forks` rather than reverting the global pool.

The Vitest pool is capped at two workers to keep many-core developer laptops from launching enough jsdom instances to cause broad timeout failures. A saturated ten-worker run failed 22 of 385 tests, including synchronous output assertions; the same suite passed with two workers. Keep ordinary test deadlines and per-file isolation intact; investigate runner contention before raising timeouts.

For effect-driven focus recovery, assert focus with `await waitFor(...)`; awaiting newly rendered status text does not guarantee the focus effect has run. History cancellation retains its focus assertion without depending on that scheduling order.

**Go helper processes.** Tests that re-exec the test binary as a fake CLI use `internal/testsupport/helperproc`: `helperproc.Command(t, "TestXHelperProcess", mode, args...)` in the parent, `helperproc.Dispatch(t, modes)` in the child. Every mode returns an explicit exit code. An unknown mode exits non-zero, so a mistyped mode or `-test.run` pattern cannot pass silently. A helper branch that returned normally used to let the test framework append `PASS\n` to the child's stdout. That broke exact-output assertions (`TestReadOnlyProbeSupportsBoundedExplicitInput` failed on every platform for this reason) and hid behind `Contains` assertions elsewhere. The executor read-only probe helper is migrated. The other executor, discovery, runs and app helpers end in explicit exits on the paths reviewed, but should still move over when edited so the convention is enforced in one place.

**Reliability regressions.** `internal/server/recover_test.go` covers handler-panic recovery: a sanitized `internal_error` with no panic value in the body or log, a connection abort once a response has started, `http.ErrAbortHandler` passthrough, and `http.ResponseController` (deadline and flush) through the wrapper for SSE. `web/src/api/http.test.ts` covers bounded reads: a stalled read becomes a retryable `request_timeout`, a caller abort stays an `AbortError`, timers are cleared, and network errors are not relabelled.

The read deadline includes complete success and error bodies, not just headers. Body-consumption fakes explicitly wait for abort; other API fakes use real `Response` objects. `App.test.tsx` holds task metadata pending after a status retry and asserts the loaded task and usable Run action rather than counting unrelated Activity reads. Run-start API tests distinguish an unknown acknowledgement from a confirmed rejection and assert one POST. The embedded Chrome suite loses a real fixture run's acknowledgement after acceptance, then recovers its single-execution evidence through History. `RunsPage.test.tsx` holds a newly linked run pending and proves previous output disappears immediately, while repeated links to the same run preserve evidence.

`bash tools/test-dev-restart-paths.sh` uses disposable fixture directories and fake Go/Git executables to prove that a failed build leaves the instance marker untouched and that `--pull` runs the updated helper. It never starts or stops an application. The real restart helper must also complete a native build/start/restart/stop acceptance run.

`TestStateRemovalWithInstalledTerraform` resolves both PATH and explicit selections before identity capture, matching ordinary discovery. `TestStateRemovalHarnessResolvesExecutableSymlink` separately proves Unix symlink resolution without relaxing production symlink rejection. The real integration uses disposable local state, with a project backend block that must not redirect execution. Native Windows paths/locking/reparse behavior still needs acceptance.

**Race detector.** `go test -race` needs cgo. On a machine without a C toolchain it fails before running anything (`-race requires cgo`), which is easy to misread as a pass in truncated logs. Install a C compiler and set `CGO_ENABLED=1` for local race runs.

### Development restart path regressions

Run `.\tools\test-setup-dev.ps1` on Windows to check that first-time setup selects the pinned installers, previews without installing, rejects a bad Node.js checksum, and leaves already compatible tools alone. It uses installer stubs and does not change installed software.

Run `.\tools\test-start.ps1` on Windows (Windows PowerShell or PowerShell 7) to verify the root `start.ps1` contract using disposable native command and helper fixtures. It covers an unrelated working directory, spaces/Unicode/ampersand paths, pasted content from the checkout root (and rejection from another directory), launch/pull/stop flags, conflicting flags, failed version probes, missing npm, stopping without a toolchain, helper exit-code propagation and missing helper. It neither builds nor launches CLIHarbor.

The same shell/PowerShell regression scripts exercise the root quick-launch files with disposable helpers, including success and failure exit codes, invocation from an unrelated working directory, and checkout paths containing spaces, Unicode and `&`. The Windows entry file is exercised through real CMD and Windows PowerShell; that check requires Windows. These stubs do not establish browser startup. Native acceptance must also double-click the relevant launcher with the pinned toolchains, confirm the full workspace opens from freshly embedded assets, then stop its helper-owned instance. No GitHub Actions dispatch is implicit.

`tools/test-dev-restart-paths.ps1` uses temporary fixture checkouts to exercise the Windows helper's `-Stop` path without building or starting a runtime. It verifies that direct script-file invocation works from an unrelated current directory, that inline evaluation from the repository root works without `$PSScriptRoot`, and that invalid inline working directories fail closed before any build or process stop. Run it using Windows PowerShell or PowerShell 7 on Windows; it also covers a simulated pre-stop frontend build failure and verifies the PID marker is not touched. It is not a substitute for a live Windows stop/build/start acceptance run. The Go task runner labels each failed build/check stage to support actionable log collection.

Development restarts use `web-build-dev` (npm ci, TypeScript/Vite build and
embedding), without lint or tests. Task-runner regressions record the exact npm
steps for both development and full builds and prove that failed compilation
cannot publish stale assets. `web-build`, `build` and `check` retain all frontend
checks; skipping tests for a restart does not waive commit or release gates.

Header disclosure regressions cover internal focus, absent/non-element next
focus targets, outside focus and Escape. The embedded Chrome harness uses native
pointer events on verified session text at 1366/320 px to catch synchronous
focus/closure hangs that synthetic clicks do not reproduce.

### Credential login consistency regressions

The Conjur sign-in adapter requires a currently matching executable identity at operation time, not merely an earlier healthy discovery snapshot. Regression tests cover a replaced executable, configuration drift between password exchange and its response, sanitized unavailability when context changes, and deterministic single-flight rejection of overlapping logins. All authentication and connection setup remain behind the same backend authorization and vendor credential-storage boundaries.

### Conjur workflow wording acceptance

Conjur workflow wording acceptance covers named creation fieldsets, field-linked
invalid-input guidance, neutral **No additional grant** wording, readable
privilege choices with exact unchanged request values, inert unknown privilege
names, and focus on newly prepared creation/revoke approvals. The collapsed
onboarding guide links official references and cannot start tasks. The embedded
Chrome harness opens the real guided creation form and checks field grouping,
hidden value input, privilege options and page-wide overflow at 1366/320 px,
alongside the existing approval/run/readback flow. Its Conjur service and CLI
are isolated fixtures; native Windows and live-tenant acceptance are separate.

### Staged Conjur rename

The rename service fixtures verify sparse retained-version copying with an
explicit old/new mapping, owner/annotation preservation, grant-policy provenance,
no deletion during copy, separate typed cutover, single-use approvals and
expiration. Refusal cases cover existing/unreadable destinations, unsupported
grants, external/rotation/dynamic annotations and namespaces, oversized values
or histories, source drift, suppressed destination versions and failed writes.
Cutover rechecks both values and metadata before permitting deletion. The real
pack planner verifies quoted annotation-key/value injection resistance and
sensitive stdin for copied versions.

API tests cover session/Origin/CSRF boundaries, methods, strict JSON and no-store
responses. React acceptance covers explicit copy approval, typed deletion,
mapping display, Keep both, failed verification and malformed copy evidence.
These synthetic tests do not establish atomicity, tenant retention behavior,
official-CLI Windows integration or live role-membership stability. Quiesced
real-tenant cutover remains a release gate.

### Generated frontend authority

`web/` is the authoritative frontend source. Production generation compares the complete, fingerprinted `web/dist` output with `internal/webui/static`: byte-identical trees are left in place, while changed trees are staged and fully replaced so obsolete content-hashed assets are removed rather than accumulated. Staging directories are unique per build; transient Windows rename/sharing failures receive bounded retries, and a failed activation attempts to restore the previously active tree before the restart helper can stop an existing process. The repository-owned `verify-web-sync` gate uses Git status scoped to the embedded tree and rejects tracked modifications/deletions **and** untracked generated files. `go run ./tools/task check` runs this gate immediately after the production frontend build/synchronization, and CI invokes the same repository-owned check on both Linux and Windows. Regression coverage verifies whole-tree replacement across changing content hashes, no-op identity on byte-identical repeats, redirected destination rejection, Windows transient rename error classification, plus tracked/untracked drift detection. The generator also writes `web-source.sha256`, a deterministic SHA-256 digest of the frontend source/package inputs under `web/` (excluding `dist`, `node_modules`, and generated test output). Verification checks this marker **before** inspecting Git status, catching a committed source-only update even on a clean checkout. Regression coverage includes source/lockfile changes, generated-directory exclusion, symlink rejection, and a clean two-commit drift fixture. The fingerprint alone does not verify that Vite actually rebuilt the JavaScript, so use the complete pinned-toolchain `web-build` task and inspect the emitted bundle before qualification.

### Phase 1 checkpoint

Automated coverage verifies loopback-only binding, exact Host/Origin/CSRF/session/bootstrap behavior, restrictive headers/CSP, frontend route ownership, safe dev proxying, browser launch/fallback behavior, React status states, embedded production assets, Go/frontend build gates, and Linux race testing. The production-browser harness lets Chrome allocate its own loopback DevTools port, discovers that bound port from Chrome's `DevToolsActivePort` file, validates the port metadata before use, and permits only one fresh-profile startup retry so runner startup failures cannot become unbounded test retries.

### Phase 2 checkpoint

`internal/packs` coverage verifies known-good packs plus fail-closed schema/semantic/trust/resource-bound cases including unsupported versions, duplicate IDs/keys, unresolved references, invalid input/risk/output shapes, browser-selectable execution fields, unsafe flag layouts/leading-dash values, executable paths/shell/interpreters, hostile YAML features, UTF-8/size/depth bounds, secret-output persistence policy, deterministic load order, local symlink rejection, duplicate packs, error path redaction, and registry deep-copy behavior.

### Terraform first-party pack and read-only inventory checkpoint

The `terraform-cli` v0.4.1 pack is fixed to five offline commands: plain-text version, command reference, provider help, formatting help and a constrained help-only workflow dropdown. All state-related generic tasks, including `local-state-forget`, must yield `unknown_command`; browser-originated state mutation is not allowed while filesystem identity, enforced fresh dry-run approval, locking and backup recovery are unverified.

`internal/app/runtime_default_test.go` asserts the trusted embedded pack's fixed literal command set; `packs/terraform/packtest.json` covers exact argv and negative cases. `internal/platforms/terraform/platform_test.go` adds synthetic local state-v4 fixtures and tests trusted project selections, disallowed selectors, malformed and oversized snapshots, symlink escapes, ambiguous resource instances and absence of secret attributes in returned metadata. `internal/server/terraform_api_test.go` rejects unexpected/duplicate query parameters and mutation methods. `web/src/platforms/terraform/TerraformWorkspace.test.tsx` checks cascading selection resets and the disabled removal affordance.

The read-only configuration-check follow-up adds project inventory bounds, eligibility parity, symlink/oversized-file rejection, root identity replacement, formatter single-flight refusal, executor stdin limits, authenticated CSRF-protected format-check APIs, and React result filtering/stale-response coverage. A separate integration test runs a real installed Terraform CLI against synthetic local `.tf` files and verifies unchanged source and no source disclosure; **it skips when Terraform is not installed**, so a passing unit suite alone is not evidence of real formatter compatibility.

These tests use only synthetic state: they do **not** establish Windows reparse-point resistance, native Terraform `state list` parity, filesystem race resistance against an actively malicious local process, backup durability or lock semantics. The Go-format gate, pinned Go/Node checks, real Terraform formatting integration, generated asset sync and native Windows acceptance must all execute successfully against the exact candidate before beta/main promotion; a source-only commit does not qualify the embedded UI or release artifact.



### Terraform state removal checkpoint (ADR-040)

`state_removal_test.go` uses the package's own test binary as a fake `terraform` (dispatched in `TestMain` on `state rm` argv; the mode is read from a file beside the state, because the platform passes no environment). It covers the full refusal/outcome matrix in ADR-040. `TestStateRemovalWithInstalledTerraform` runs the real CLI end to end and **skips when Terraform is not installed**. Set `CLIHARBOR_TEST_TERRAFORM=/abs/path/terraform` to force it. A passing fake matrix alone is not evidence of real-CLI compatibility. The generic `local-state-forget` pack tasks must still yield `unknown_command`.

### Stage 9 additional-real-CLI checkpoint

The built-in Docker, kubectl, and GitHub CLI packs are covered without requiring Docker Engine, a Kubernetes cluster, or GitHub credentials in public CI. Tests verify default-pack loading, exact production-planner argv from each checked-in `packtest.json`, zero-error/zero-warning static lint coverage, and that additional tools cannot enter Conjur's automatic provisioning path. GitHub's 43 contract cases cover fixed metadata projections, explicit targets, bounded lists, enum choices, boolean switches, and hostile/unknown input refusal. Windows evaluation CI also requires zero-config `doctor` to expose all embedded tool states. Real runtime acceptance remains an approved-environment check.

Task-navigation acceptance covers two tools within one pack, repeated tool IDs across packs, consistent search/favorite/recent filtering, reset form values on tool changes, exact selected-task submission, and disabled category changes while execution is active. Overview keeps available workflows actionable when an optional CLI is missing.

### Stage 10 pack-authoring lint checkpoint

`internal/app` coverage for `pack lint` verifies clean-pack success, every current lint rule, multiple diagnostics with stable ordering, malformed and oversized pack sources, bounded explicit-directory fan-out, pack/cases symlink rejection where supported, terminal/control-character rejection without arbitrary value echo, a nonexistent declared executable proving lint performs no discovery/probe/execution, intentional planner-negative fixture references, inconsistent fixture references, contract-coverage diagnostics including constrained-positional leading-dash rejection, and bounded diagnostic amplification. The checked-in example fixture is maintained as a zero-warning lint reference. Lint coverage remains separate from `pack test`: lint inspects static pack/fixture relationships, while `pack test` invokes the production planner against synthetic discovery identity.

### Stage 10 pack-test generation checkpoint

`internal/app` and CLI coverage for `pack generate-tests` verifies that generated `cliharbor.packtest/v1` fixtures self-verify through the production planner, close the checked-in example pack's lint coverage, and also pass against the real reviewed Conjur pack without executing a vendor binary. Coverage includes deterministic success argv, boolean-switch activation, enum-map branches, integer min/max rejection, enum rejection, positional leading-dash rejection, no-clobber output, discovery-only/no-command refusal, and fail-closed behavior when bounded deterministic string synthesis cannot satisfy a declared pattern. Generated fixtures remain authoring scaffolds and require review against authoritative vendor evidence before adoption.

### Stage 10 trusted help-capture checkpoint

`internal/app` and CLI coverage for `pack capture-help` must prove that the authoring path executes only an explicitly trusted pack's fixed `helpProbes` argv through the existing discovery/identity/read-only-probe boundary. Regression coverage includes explicit-pack-source enforcement, exact `pack/tool` + probe selection, no arbitrary argv input, no auto-provisioning, bounded sanitized output, no-clobber publication, unknown tool/probe refusal, and a real helper-process round trip whose capture can feed `pack draft` while the resulting draft still contains zero executable commands. Captured help remains untrusted authoring evidence rather than pack authority.

### Stage 10 richer-draft checkpoint

`internal/app` coverage for `pack draft` verifies that candidate names and short help summaries remain YAML comments beside a valid `commands: {}` scaffold; aliases do not become additional authority; invalid command identifiers are ignored; descriptions with terminal controls or more than the bounded summary length are omitted; and generated drafts still declare no version/help probes or runnable commands. Captured help remains untrusted text even when its descriptions are preserved for human review.

### Stage 10 compatibility-matrix checkpoint

`internal/app` and CLI coverage for `pack compatibility` verifies deterministic source-order-independent rows across validated packs/tools/platforms; exact version-constraint and managed-artifact reporting; explicit `none` behavior when a platform has no CLIHarbor-managed artifact; no inference of CPU-architecture compatibility from a platform declaration; and fail-closed handling for missing/invalid authoring sources. The command is static authoring inspection only and must not invoke discovery, executables, probes, tasks, network access, installation, or authentication/session state.

### Phase 3 checkpoint

`internal/discovery`, pack version-probe tests, app doctor tests, and CLI flag tests cover:

- a single compatible candidate resolves to `ready`;
- exact resolved path is retained;
- multiple PATH candidates become `ambiguous` and are not probed;
- relative/current-directory PATH entries are ignored;
- explicit relative/invalid overrides become `invalid-override` rather than falling back to PATH;
- an explicit valid override resolves PATH ambiguity;
- overrides naming undeclared pack/tools are rejected;
- incompatible versions become `incompatible`;
- version output with multiple distinct semantic versions becomes `probe-failed` rather than being guessed;
- probe failures do not expose captured output;
- unsupported platforms are not probed;
- discovery snapshots return defensive copies;
- version constraints require probes and invalid constraint syntax fails pack loading;
- unsupported version parser values fail structural validation;
- CLI override syntax/duplicates fail closed;
- mixed `--pack-file` + `--pack-dir` configuration is rejected;
- doctor with no configured packs is informational and does not imply cwd auto-discovery.

### Phase 4 checkpoint

`internal/planner`, `internal/executor`, and executable-identity coverage now verify the low-level read-only execution boundary:

- only a validated pack command plus current `ready` discovery state can produce a plan;
- ready discovery state must carry an executable identity;
- unknown/missing/null/wrongly typed/trailing JSON values fail closed;
- zero integers, empty optional strings, Unicode, spaces, quotes, shell metacharacters, and leading-dash constraints preserve deterministic argv semantics;
- change/destructive/interactive/credential-sensitive, auth-required, and secret-bearing commands remain blocked;
- same-path executable replacement, same-size content mutation with restored metadata, and symlink identity substitution are rejected;
- normal/non-zero exits, cancellation before start, cancellation after observable output, timeout, output limits, sink failure, setup failure, and double cancellation have explicit coverage;
- neutral temporary working directories are removed after runs;
- Windows-only tests cover normal descendant completion, case-insensitive executable paths, explicit cancellation, timeout, output-limit and sink-failure descendant cleanup, plus inherited stdout/stderr handles using a per-run Job Object.

### Phase 4b integration checkpoint

`internal/app/execution_integration_test.go` exercises the real internal authority chain without vendor credentials or shell wrappers:

- an explicit-local synthetic pack passes the production YAML/schema/semantic loader;
- discovery uses a backend-only absolute override tied to the declared tool;
- a fixed pack-authored version probe resolves `1.2.3` and satisfies the declared semantic-version constraint;
- typed planner inputs produce exact argv including a zero integer, Unicode, spaces, and shell metacharacters;
- executor stdout/stderr and exit code are compared with direct invocation of the same fixture executable/argv;
- non-zero exits remain process results;
- cancellation after observable output produces the expected cancelled run state;
- a second explicit-local fixture pack/tool uses a different tool ID, version probe/result, command shape, and input mapping while proving cross-pack command isolation through the same registry/discovery/planner/executor core;
- authenticated task metadata integration sees both fixture packs with the correct scoped tool/version evidence;
- the test binary acts only as the synthetic CLI; no external tool, credential, vendor syntax, or browser-selected execution shape is introduced.

### Phase 4c-A authenticated run API checkpoint

Coverage now proves:

- run creation requires the established browser session plus exact Host/Origin/CSRF mutation boundary;
- authenticated status supplies the per-session CSRF token without rendering/logging it;
- request bodies are bounded, valid UTF-8 JSON with duplicate keys and unknown execution-authority fields rejected;
- browser payloads contain only pack/command IDs plus typed values;
- run IDs are generated server-side and duplicate read-only requests create distinct bounded runs;
- active-run and retained-run limits are deterministic;
- snapshots never expose executable path or argv and encode output bytes as Base64 data;
- output exhaustion fails the run rather than growing memory without bound;
- explicit cancellation releases capacity;
- manager/application shutdown cancels active runs;
- a full application test performs bootstrap → status/CSRF → authenticated multi-pack task metadata → POST run → SSE events/completion → final snapshot/output verification → shutdown.

### Phase 4c-B streaming/task UI checkpoint

Coverage now targets:

- manager-backed event replay strictly after a monotonic cursor and rejection of impossible cursors;
- authenticated SSE framing with `Last-Event-ID` replay, stable completion state, and no executable/argv/environment fields;
- stream disconnect without implicit run cancellation;
- bounded concurrent SSE handlers with excess streams rejected before they can consume unbounded server resources;
- slow clients observing bounded manager state rather than sitting on executor output sinks;
- task metadata filtering to ready, read-only, non-auth, non-secret commands;
- authenticated tool diagnostics limited to pack/tool identity, versions, discovery status, and fixed browser-safe remediation, with executable/candidate paths and execution authority excluded;
- frontend CSRF retention in runtime memory only;
- typed task submission containing only pack/command IDs plus values;
- stdout/stderr rendering as inert React text, including markup-like output;
- stream completion and cancellation state transitions;
- server-owned SSE observer cancellation during shutdown;
- a bounded five-consecutive-failure browser reconnect budget that resets after a successful reopen;
- one authoritative run-status reconciliation after the retry budget is exhausted, including replay of retained snapshot output;
- explicit operator-triggered live-stream retry for a still-running reconciled run.

Production-server real-browser coverage now exercises the embedded application in headless Chrome/Chromium with no vendor dependency. It proves bootstrap/session establishment, clean token removal, Host/Origin/CSRF enforcement, authenticated task loading, typed fixture execution, SSE replay, browser-native reconnect with `Last-Event-ID`, bounded stream-failure handling plus snapshot reconciliation, explicit retry/cancellation, bounded retained-run eviction, single-execution semantics, and inert rendering of hostile markup/control-like output. A dedicated raw-TCP slow-reader regression constrains the accepted socket send buffer, stops consuming SSE after the response headers, and proves the per-frame five-second write deadline releases the bounded observer slot without cancelling execution.

A green CI build proves the code compiles/tests on its CI platforms. It does not replace manual Windows acceptance of real default-browser, PATH, filesystem, vendor CLI, authentication, or antivirus/SmartScreen behavior.

## 2. Test layers

### Unit tests

Use deterministic tests for:

- pack YAML/schema/semantic/security validation;
- trusted-source loading and registry immutability;
- path candidate discovery/override policy;
- version parsing and compatibility constraints;
- typed runtime field validation and exact argv construction;
- risk/confirmation rules;
- redaction/output parsers/auth mapping/API validation as those components arrive.

### Integration tests

Use purpose-built fixture executables rather than real vendor credentials in CI. Fixtures should exercise exact argv, stdout/stderr interleaving, exit codes, JSON/malformed output, long-running/cancellation, child spawning, high-volume output, Unicode/spaces in paths/args, interactive-required signals, and secret-like text.

### End-to-end tests

Exercise browser -> authenticated API -> planner -> fixture executable -> streamed events -> UI. CI now runs a production embedded-server headless-Chrome test with the synthetic fixture pack. It covers the security/lifecycle behavior that cannot be established by jsdom or handler tests alone; component and HTTP tests remain the faster deterministic coverage for edge matrices and socket-level slow-reader behavior. Do not replace this with browser E2E that only rechecks static markup.

### Real-tool acceptance

Run separately in an approved environment against exact deployed `idsec`/`conjur` versions. Public CI must never require production credentials.

## 3. Pack validation matrix

Continue testing rejection of:

- unsupported API version;
- duplicate YAML keys/pack/input IDs;
- missing tool/input references;
- illegal risk/input/output values;
- arbitrary executable/path fields and known shell/interpreter/script launchers;
- user-controlled/templated flag names/argument structures;
- malformed optional layouts;
- invalid regex/input-constraint combinations;
- invalid version constraints or a constraint without a version probe;
- unsupported version parser/timeout/probe shapes;
- unknown fields;
- invalid UTF-8;
- aliases/anchors/merges/custom tags/multiple docs;
- excessive size/depth/node count;
- unsafe secret-output metadata;
- symlink/non-regular explicit local entries;
- duplicate pack IDs across sources.

Known-good packs must remain deterministic across caller/filesystem enumeration order.

## 4. Pack loader/registry tests

For future source expansions verify source trust is explicit, cwd contents never become authoritative implicitly, remote URLs do not enter local-source APIs, directory behavior is deliberate/non-recursive, file reads remain bounded, partial invalid sets produce no partial registry, duplicate paths/IDs are deterministic errors, accessors cannot mutate authoritative state, and user-facing errors do not leak directory/secrets.

## 5. Discovery/version tests

For every platform-specific change verify:

- only pack-declared executable basenames are eligible;
- browser values cannot alter executable/path selection;
- absolute PATH entries are searched; empty/relative/cwd entries are ignored;
- Windows extension behavior is limited to intended binary extensions and remains case-insensitive where appropriate;
- Unix executable permission checks are enforced;
- symlink resolution is explicit and final basename policy remains correct;
- duplicate candidate paths are de-duplicated;
- zero/one/multiple candidates map to missing/selected/ambiguous deterministically;
- explicit overrides are authoritative, absolute, regular executable paths tied to a known pack/tool;
- an invalid override never falls back silently;
- unsupported platforms never run probes;
- version probe argv is exactly pack-authored data with no shell;
- timeout/non-zero/cancellation behavior is distinguishable and sanitized;
- stdout/stderr buffers remain bounded;
- no raw probe output leaks into normal diagnostics;
- semantic-version parser accepts one intended version and rejects no-version/multiple-version ambiguity;
- constraint failures produce unavailable tools;
- snapshot accessors are defensive copies.

Manual Windows acceptance should validate real PATH behavior and exact resolved paths on the corporate baseline before release.

## 6. Execution planner tests — Phase 4 baseline implemented

For each input type prove:

- unknown browser fields are rejected;
- required values cannot be omitted;
- JSON/runtime types are exact; integers do not silently become strings/floats;
- string rune-length/regex/leading-dash constraints are enforced server-side;
- enum values are pack-declared only;
- one browser value becomes only its intended argv element(s);
- whitespace/quotes/metacharacters such as `& | ; > < $ ( ) % ! ^` remain data and are never reparsed by a shell;
- deterministic pairwise hostile-metacharacter coverage proves shell syntax, command-looking JSON/text, path traversal-looking strings, Windows environment syntax, Unicode, and embedded newlines remain exactly one user-data argv element and cannot change pack/command/tool/executable authority;
- omitted optional values omit the entire flag/value pair;
- boolean switches emit only their pack-authored flag;
- enum maps emit only pack-authored literals;
- tool discovery state must be `ready`;
- executable path/name/version/identity are copied only from authoritative discovery state;
- a nominally ready discovery state without identity is rejected as stale;
- planner output is immutable/defensively copied;
- risk policy cannot be downgraded by request input.

Property/fuzz tests are appropriate for runtime value and argv-construction boundaries.

## 7. Executor tests — Phase 4 baseline implemented

Verify:

- executable receives exact planned argv;
- no shell process is spawned for normal tasks;
- selected executable identity is revalidated where required before spawn;
- stdout/stderr remain separately identifiable;
- start failure vs non-zero CLI exit are distinct;
- timeout/cancellation are deterministic, including cancellation before start and after output begins;
- output-limit and sink failures cancel execution;
- partial lifecycle setup failure cleans up the started process and lifecycle boundary;
- same-path executable replacement and metadata-collision content mutation are rejected before spawn;
- Windows descendants are owned by a per-run Job Object before execution resumes and are cleaned up for cancellation, timeout, output-limit, sink-failure, normal teardown, and inherited-output-handle cases;
- output is bounded per stream and `WaitDelay` bounds inherited stdout/stderr handle waits;
- Unicode and spaces in executable paths/args/output work;
- the current executor remains read-only; duplicate/retry semantics for consequential side effects must be designed before mutating commands are enabled.

## 8. Local web security tests

Maintain tests that server binds only loopback, unexpected Host/Origin/mutation requests fail, session/CSRF/bootstrap controls hold, bootstrap URLs clean up and remain token-free in normal startup output, API/bootstrap never fall through to frontend routing, static traversal fails, dev proxy remains explicit loopback-only and strips session/auth/CSRF/cookies, CORS stays restrictive, and CSP avoids unsafe execution.

HTTP boundary tests cover Host/session/Origin/CSRF enforcement for run mutations and authenticated SSE reads. Production real-browser coverage now also verifies hostile-origin rejection. Typed error-boundary tests require stable code/status mapping and prove arbitrary internal causes do not enter browser JSON.

## 9. XSS/output rendering tests

`OutputStream.test.tsx` covers independent literal searches, original line
numbers, complete matching counts with a 200-line display bound, exact CRLF and
Unicode clipboard text through a search, inert markup, clipboard failure,
superseded copy feedback, new-run reset and live-follow pause/resume. The shared
viewer is used in Tasks, History and dedicated Conjur forms.
`RunsPageActions.test.tsx` covers CSRF and duplicate cancellation, running
acknowledgements, completion before acknowledgement, transport failure/retry,
abandoned selection, current-catalog matching and fresh-form navigation without
another run or approval preview. Production Chrome exercises raw search and
wrapping at 320 px, fresh task configuration and cancellation from History.

Process output now reaches the UI as Base64-decoded text. Component coverage includes HTML/script-like output remaining inert. Expand the corpus with `javascript:` text, ANSI escapes, extremely long strings, malformed encodings, and future structured fields containing markup. Output must remain inert data and parsing failure must preserve raw non-secret evidence.

`OutputExplorer.test.tsx` requires authoritative successful completion before formatting and prevents generic JSON parsing from overriding invalid/unavailable backend structured results. Command Builder acceptance asserts raw evidence is visible immediately after parser rejection. History acceptance covers non-zero exit, cancellation, timeout, execution failure and rejected duplicate keys with inert stderr and no mutation requests. The production Chrome suite executes a real failing JSON-output fixture, checks immediate separate stdout/stderr in Tasks and History at desktop and 320 px widths, and verifies one process start and exit code 7.

Empty-result regressions distinguish empty JSON objects/arrays, nested empty collections, omitted preview values, local filter misses and confirmed success with no stdout/stderr. Falsy scalar values remain displayable. Command Builder and History acceptance preserve exact raw stream evidence and one run submission; unsuccessful or unconfirmed runs never gain a success message from empty output. Chrome acceptance filters a successful fixture result in both surfaces, checks 320 px layout and retained raw evidence, and verifies one process execution.

## 10. Redaction tests

`ResultExport.test.tsx` checks the local report shape, run provenance, absent
versus empty values, Unicode/CSV quoting, formula protection in names and values,
URL cleanup, safe filenames and browser failure recovery. Output acceptance
blocks export for incomplete/non-zero/parser-rejected/truncated results and
empty filters. The production Chrome suite downloads field reports from both
Tasks and History and verifies their contents, run ID, filtering and 320 px
layout without another process execution.

`RunsPage.test.tsx` covers combined multi-term metadata search, pack/tool scope,
all outcome groups, non-zero exit classification, counts, clear/focus, refresh
and eviction, and preserved selected evidence. It asserts filtering performs
no extra API reads and never searches the selected raw output. Chrome checks
combined history controls and narrow layout against real retained runs.

`RunComparison.test.tsx` covers separated streams, inert hostile/Unicode text,
failed outcomes, raw parser-rejected JSON, positional and trailing-empty-line
differences, and full-text equality beyond bounded previews. It refuses active,
same-run and mismatched pack/command/tool selections. History acceptance covers
pin/clear without API traffic or storage writes, delayed selection without stale
comparison output, filters preserving the baseline, focus return, and baseline
eviction. Chrome compares two explicitly executed fixture runs, verifies one
process start per run and no comparison-triggered POST, and checks responsive
geometry down to 320 pixels.

Prove secrets are absent—not merely hidden—from future input diagnostics, invocation previews, logs, errors, run metadata, stdout/stderr persistence, structured output, and diagnostic bundles.

Current tests already cover local pack path redaction, secret-output metadata constraints, and discovery probe failures not echoing captured output.

## 11. Authentication tests

`CliSessionStatus.test.tsx` covers verified-only top-bar counts, pack/tool scoping, navigation retention, unchanged-tool refresh during a pending check, abandoned/late completion, connection invalidation, context changes, distinct unknown/failure states, inert metadata, and Escape/focus behavior. The production browser suite verifies the real Conjur login-to-header flow, cross-route retention, the management link, and disclosure geometry at 1366 and 320 px.

`AuthenticationRecovery.test.tsx` holds credential/configuration responses to verify shared control locks, invalidated prior evidence, remount recovery and no session-check command after an abandoned login. API tests cover stalled configuration headers/bodies, silent SSE before/after open, heartbeat liveness without cursor changes, and deadline cleanup. Configuration-panel tests verify progress, announced failure, explicit read retry and focus recovery. The server heartbeat regression requires a flushed named event without an execution cursor. Production Chrome acceptance injects an unavailable startup, a stalled configuration read, a held real-fixture login response across navigation, and a silently closed stream; it checks recovery, disabled controls, preserved single-execution evidence, keyboard focus and layouts at 1366/320 px. These are local macOS/Chrome checks, not Windows, assistive-technology or live-tenant qualification.

Cancellation regressions distinguish acceptance from terminal status, retain the original stream after a lost acknowledgement, ignore late cancellation responses and verify focus recovery without another check POST. Connection tests require capability refresh after both successful and ambiguous writes outlive their form, with no abandoned local readback. The browser fixture can delay one declared `whoami` through a private test marker; Chrome cancels that real process, holds the acknowledgement and streamed completion independently, and verifies pending state, single execution, terminal evidence and focus at 1366/320 px.

Once auth orchestration exists, use a fixture CLI for signed-out/login/signed-in, cancellation, non-zero login failure, expiry, logout, status unavailable, and MFA-style interactive behavior without CLIHarbor capturing credentials. Verify actual vendor flow separately.

Windows terminal tests exercise the actual native console host with a credential-free test executable and assert real stdin/stdout/stderr console handles, fixed login execution, paths containing spaces/Unicode, modified executable refusal, malformed handoff refusal, and immediate non-zero hidden-login detection. These tests must run on Windows; cross-compilation alone does not qualify them. Browser/component acceptance covers grouped sidebar links, Sign in navigation/focus, mobile Menu behavior, tool-category filtering of search/favorites/recent tasks, form reset across categories, and responsive page overflow.

## 12. Parser resilience

The Phase 5 fixture/parser suite now covers valid reordered scalar JSON, optional/missing fields, malformed JSON, wrong primitive types, unknown fields, duplicate keys, nested objects/arrays, boundary and oversized strings/output, invalid UTF-8, signed-integer overflow, floating-point/NaN-equivalent invalid integer input, ANSI/control characters, markup-like strings, Unicode, stdout+stderr, non-zero exit with structured-looking stdout, cancellation, and secret-like/sensitive-field refusal.

The generic run-manager fixture traverses the real trusted registry -> planner -> executor -> retained-run path and proves parser failure preserves the underlying run/exit state, raw stdout/stderr, and exactly one execution. Completion/replay coverage proves normalized results are cloned per reader, temporary parser buffers are released after completion, and the authenticated SSE `run-complete` event carries the same-run structured DTO. Browser component coverage proves markup-like structured values remain inert React text, normal completion does not require a follow-up GET, and parser failure still displays raw output. Continue adding vendor-specific parser cases only after Phase 0 establishes exact vendor schemas.

## 12a. Stage 5 first-party workflow contracts

For every Stage 5 command, regression coverage must assert the exact production-planner argv and that the resulting plan remains `risk: read` with non-secret output metadata. Pack-test fixtures independently bind Docker and kubectl commands to the same exact argv. Conjur's new relationship-filter argv is exercised through the existing production planner test and the pinned Windows v9.3.1 help probe.

The Stage 5 safety corpus must continue to exclude commands or projections that expose arbitrary object bodies, environment/configuration payloads, credential material, unbounded event/log streams, or mutation authority.

## 13. Risk/confirmation tests

Once run APIs exist prove read tasks do not require destructive confirmation, destructive tasks cannot execute without valid backend confirmation, confirmation is bound to the exact target/context/run intent, and stale confirmation cannot be replayed after target/context change.

## 14. UI and accessibility tests

Conjur dedicated acceptance covers Access Explorer → permission manager →
approved grant → authoritative readback without visiting `/tasks`. The browser
fixture uses the actual embedded Conjur pack with a test-only Linux platform
extension and a credential-free CLI implementation for inventory and policy
updates, so real planner, approval, process and audit boundaries are exercised.
Desktop and 320px checks cover permission review and update-value selectors.
`ConjurDedicatedJourney.test.tsx` checks route continuity and exact grant inputs;
`ConjurTaskPanel.test.tsx` checks write-only value clearing, duplicate prevention,
typed destructive confirmation, context mismatch, approval invalidation and
LDAP multi-selection. Bulk value tests cover a 33-target batch across dropdown
searches and an interrupted batch with no replay or value disclosure.
Existing permission tests keep granting-policy scoping,
partial-result recovery, busy guards and delayed reads. Generic task tests also
qualify the extracted shared typed controls. Creation and update regressions
cover multi-line certificate entry, blocked masked-field pastes, the exact
4,096-character boundary, and preservation through planner and process stdin.
No real Conjur tenant or Windows
runtime acceptance is implied by these fixtures.

Second-pass Conjur regressions reject parser-invalid existence/read output,
duplicate raw JSON keys (including escaped equivalents and nested grants),
wrong/missing resource IDs and mismatched preview targets. They preserve
selected roles outside current inventory, focus and label manual entry,
clear the grantee after a variable change, and hold a remounted dedicated
action disabled until the original mutation settles. Embedded-browser
acceptance also checks keyboard scrolling to Revoke at 320px and reviews a
revoke without applying it. Update-value review exercises the real backend's
structured existence preflight and target-bound approval without applying a
secret mutation, and checks that the value stays out of the preview.

`WorkspaceImprovements.test.tsx` covers top-bar activity/history links, failure-preserving metadata, guided-request lifetime after unmount, mutation navigation/Back/unload warnings, one-use session requests under StrictMode, and single-flight missing-tool refresh with catalog publication. `api/toolRefresh.test.ts` checks identity-only CSRF requests and rejects unknown, inconsistent or unsafe response metadata. Existing guided mutation tests assert per-step confirmed/unconfirmed recovery without secret values. These complement the backend refresh/activation guards; native Windows discovery acceptance is still required.

`conjurRuns.test.tsx` covers shared dropdown-inventory cancellation on unmount,
late start acknowledgements, read-stream and reconciliation cleanup, account
changes, catalog removal, StrictMode effect replay, failed refresh recovery and
already-aborted requests. Abandoned loads cannot fetch another page/kind, restore
stale options or release the newer load's single-flight guard. These opt-in read
signals do not cancel approved mutations when an operator leaves their form.
Search regressions retain the same server-side filter across bounded pages.
Dedicated action tests select a server-search result outside the initial list,
restore unfiltered inventory and refuse action approval after a failed existence
check; inventory searches never send the configured secret value.

Delayed-response regressions hold secret creation at its existence check and each dependent mutation, hold permission mutation and its authoritative refresh, and hold Terraform dry-run/execute requests. They verify busy text/spinners, disabled repeated submissions, no secret in progress messages, partial-failure recovery and terminal cleanup. Command Builder tests cover pending start and validation (including form submission while validation is pending); production browser coverage checks the running notice, disabled action, 1366/320 px geometry, reduced motion, and cancellation cleanup.

Run-output regressions cover every byte split in multibyte UTF-8 text, independent interleaved streams, incomplete bytes during execution, terminal decoding, fast completion before subscription, and snapshot/live replay overlap. Stream tests cover wrong-run payload refusal, duplicate/out-of-order suppression, completion at the last cursor, empty reconnect exhaustion, progress-based retry reset, and callbacks queued after unsubscribe. Authentication tests prove replay/reconciliation does not duplicate identity evidence.

Workbench/history regressions cover duplicate start suppression, native preview validation, input/preview reset, eviction recovery, loading states, stale detail responses, repeated selection, and slow polling without request starvation. Navigation tests verify page titles and focus. The production Chrome harness verifies native validation/reset and route/result focus, and exercises widths down to 320 CSS pixels. Set `CLIHARBOR_E2E_SCREENSHOT_DIR` to an explicit temporary directory for optional screenshots of hermetic fixture pages; screenshots are not product output or a persisted run-history feature.

Current component coverage exercises authenticated status loading and typed failure/retry states, server and client input validation, focus movement to invalid controls, `aria-invalid`/description association, inert hostile-looking text, unknown error-code fallback, bounded SSE exhaustion/reconciliation, retained-run eviction, live connection status, timeout text, and keyboard-focusable raw-output regions. The application uses native keyboard-operable controls and targeted live regions so raw stdout/stderr are not continuously announced.

Continue coverage as auth/risk/confirmation surfaces arrive: auth gating, destructive warnings, dialogs, confirmation focus return, reduced motion where motion is introduced, responsive overflow, and no color-only state.

## 15. Windows matrix

Windows CI is first-class for Go/frontend build/test. Manual release acceptance remains required for:

- PATH and `.exe`/`.com` resolution/casing;
- explicit path override with spaces/Unicode;
- default-browser handler behavior;
- no CMD/PowerShell use for normal probes/tasks;
- Windows Job Object descendant ownership/cancellation remains covered by Windows runtime tests;
- locked/readonly config locations;
- Windows Terminal present/absent when auth arrives;
- antivirus/SmartScreen on packaged binaries.

## 16. Real Idira/CyberArk acceptance

After Phase 0 inventory, for each supported deployed version verify exact binary resolution, version parsing/constraint, auth semantics, login/logout, one read-only workflow equivalence with direct CLI output, permission/expiry recovery, structured/raw result fidelity, and absence of sensitive data from CLIHarbor diagnostics/history.

## 17. Release gates

A Windows MVP release requires all applicable unit/integration/security/E2E gates green, manual real-tool acceptance, review of the CI `npm audit` and pinned `govulncheck` results, no undisposed high-severity vulnerability, redacted diagnostics, SHA-256 verification of every privileged file in the packaged evaluation/release bundle, and packaged-binary testing on a clean Windows profile. CI also exercises the exact reviewed public Conjur v9.3.1 Windows binary through CLIHarbor's real version/help probe path, including the root help surface and the Stage 5 `list` help flags `--members-of`, `--permitted-roles`, and `--privilege`; this guards runtime compatibility but does not replace managed-laptop policy, authentication, endpoint-protection, or tenant acceptance. The current evaluation gate specifically treats root `EVALUATION_SHA256SUMS` as the sole packaged evaluation checksum authority and verifies both the Windows executable and the explicitly trusted Phase 0 pack against it. `bin/SHA256SUMS` remains an executable-only compatibility checksum for ordinary local builds and must be absent from the evaluation bundle. The Windows evaluation job also requires the exact `.go-version` patch toolchain and a controlled Go build environment, builds the upload candidate, then requires that candidate and two isolated evaluation rebuilds to have byte-identical authoritative manifests before upload.

Phases 1-4 low-level foundations are not release qualification. Browser execution integration, auth, output rendering/redaction, real-tool workflows, and release acceptance intentionally remain open.

## Phase 0 work-laptop readiness verification

New regression coverage exercises the evaluation boundary in addition to the pre-existing discovery/planner/executor/server/run/UI suites.

Required cases include:

- inventory-only packs and fixed help-probe schema validation;
- defensive cloning of help-probe metadata;
- missing/ambiguous/incompatible/probe-failed discovery through existing discovery tests;
- bounded probe stdout/stderr and non-zero exit preservation;
- timeout/cancellation process-tree behavior;
- invalid UTF-8 preservation at the runner boundary and sanitization before evidence;
- minimal child environment and neutral working directories so arbitrary parent secrets/caller cwd are not inherited by version/help probes;
- fail-closed version discovery for oversized/truncated or invalid-UTF-8 output;
- executable replacement during a version probe is detected before version evidence is accepted;
- Windows version-probe timeout descendant cleanup through the shared Job Object lifecycle boundary;
- executable-path/common-secret/control-character redaction;
- Phase 0 export schema bounds, sanitized fixed-argv provenance, and omission of zero-value timestamps for probes that did not execute;
- existing-file refusal, relative traversal rejection, cancellation cleanup, restricted staging permissions where supported, concurrent atomic no-clobber activation, and Windows same-directory no-replace move behavior that preserves both an existing destination and the staging file on activation failure;
- CLI flag scoping so inventory selectors cannot become executable/argv input;
- Windows/Linux formatting, vet, unit/integration tests, embedded frontend synchronization, and build;
- Linux `go test -race`;
- dependency vulnerability scan and npm audit;
- Windows evaluation binary `version` and vendor-free `self-test` execution before artifact upload;
- Windows CI downloads the exact pinned CyberArk Conjur v9.3.1 amd64 release asset, independently rechecks its reviewed size/SHA-256, qualifies it through CLIHarbor `doctor --tool-path`, runs the declared root and `list` help probes through the same isolated probe boundary used on managed laptops, and requires the Stage 5 relationship flags to remain present;
- authoritative evaluation-manifest verification after build and immediately before upload, including exact entry set/order, canonical forward-slash paths, case-insensitive duplicate rejection for the Windows target, regular/non-symlink privileged-file enforcement, digest recomputation, and rejection of a packaged `bin/SHA256SUMS` compatibility manifest;
- evaluation-preflight regression coverage for valid bundle readiness, executable/pack digest mismatch, missing/malformed/unexpected/duplicate or case-conflicting manifest entries, missing/expanded/wrong-ID-or-version pack authority, unexpected extracted entries, symlink/reparse-sensitive paths where supported, wrong evaluation build identity/architecture, unwritable temp behavior, deterministic status output, running-executable mismatch, and proof that vendor executables are never launched;
- Windows artifact CI stages only the three qualified bundle files into a clean extracted-layout directory, places invalid `idsec.exe` and `conjur.exe` sentinels first on `PATH`, and requires `evaluation preflight` to reach `READY FOR PHASE 0 INVENTORY` before final upload verification;
- explicit upload of only `EVALUATION_SHA256SUMS`, the evaluation executable, and the trusted Phase 0 pack.

A real company-laptop run remains environment evidence, not a CI assertion. Application-control/EDR/browser-policy behavior must be reported from the actual managed machine.

## Phase 0 evidence import/review verification

The evidence-consumption boundary adds deterministic regression coverage for:

- valid exporter-to-importer round trips;
- oversized, malformed, unknown-field, duplicate-key, and invalid-UTF-8 JSON;
- malformed semantic versions and version constraints;
- duplicate/cross-tool probe identity and undeclared-provenance attempts;
- impossible discovery candidate counts and probe state/flag combinations;
- missing, reversed, or out-of-capture-window timestamps;
- control-character, common secret/token, path, and environment leakage;
- regular-file enforcement and symlink rejection;
- invalid evidence producing no partial review output;
- bounded quoted output previews and explicit PROVES / UNKNOWN / BLOCKED classifications.

The final exact `main` SHA must continue to pass both Windows and Ubuntu quality jobs, the race detector, dependency scans, and Windows evaluation artifact smoke tests.

## Windows evaluation deterministic-rebuild verification

Regression and CI coverage must prove:

- `.go-version` contains one exact `major.minor.patch` toolchain token and evaluation builds fail when the active bundled Go toolchain differs;
- CI resolves Go from `.go-version` instead of duplicating the patch version in workflow YAML;
- build-environment overrides replace case-variant inherited values without duplicate effective `GO*` entries;
- evaluation builds disable the per-user Go environment file and workspace selection, clear inherited `GOFLAGS`, `GOEXPERIMENT`, `GODEBUG`, and `GOROOT`, force `GOTOOLCHAIN=local`, pin `GOAMD64=v1`, `GOFIPS140=off`, disable cgo, and use private `GOCACHE`/`GOTMPDIR` directories per build;
- the trusted Phase 0 pack is copied from a stable bounded regular-file snapshot into each reproduction root and exact bytes are preserved;
- two separately staged evaluation bundles built from the same checkout, metadata, exact Go toolchain, and controlled environment produce byte-identical `EVALUATION_SHA256SUMS` manifests;
- the already-built evaluation upload candidate independently passes the normal verifier and its authoritative manifest is byte-identical to both staged rebuild manifests;
- each staged reproduction independently passes the normal authoritative bundle verifier;
- the determinism check does not modify or publish the real evaluation artifact paths;
- failure is described as a deterministic-rebuild failure, not as proof of signer identity, cross-machine provenance, host attestation, or independent reproducibility.

## Windows evaluation checksum-authority verification

Regression coverage must prove:

- the authoritative evaluation manifest contains exactly the executable and trusted Phase 0 pack, once each, in deterministic order;
- malformed digests, CRLF/non-terminated lines, traversal, non-canonical paths, backslashes, drive-like paths, and case-insensitive aliases are rejected;
- duplicate normalized artifact inputs fail manifest generation;
- symlink/non-regular privileged files fail verification;
- modifying a covered artifact makes verification fail until the manifest is regenerated from the changed bytes;
- stale generated checksum manifests are explicitly invalidated before a new build mode becomes authoritative;
- checksum publication is staged, synced, atomic/no-replace, and a concurrent same-destination publication allows exactly one writer to succeed;
- evaluation verification fails if local-build compatibility `bin/SHA256SUMS` is present;
- CI re-verifies the same on-disk privileged files immediately before uploading exactly those files plus the root manifest;
- the GitHub artifact archive digest is reported separately and never substituted for privileged-file checksums;
- no checksum or manifest content becomes executable, pack, browser, or workflow authority.

## Phase 0 evidence transfer-integrity verification

Regression coverage must prove:

- export digest equals SHA-256 of the exact activated JSON bytes, including serialization newline;
- read-side digest is computed from the same stable bounded snapshot that is parsed;
- uppercase/lowercase hex normalize to identical digest bytes;
- malformed length/non-hex expected digests fail before file review;
- checksum mismatch emits no partial evidence review;
- a still-valid JSON document modified after digest capture fails verification;
- symlink/non-regular/raced file protections remain in force before hashing;
- checksum calculation alone is never described as signer authentication or environment attestation;
- no checksum input can become executable, argv, pack, browser, or workflow authority;
- the packaged Windows evaluation binary loads the shipped `packs/phase0/idira-cyberark-inventory.yaml`, exports evidence, asserts that the artifact grants exactly the declared `idsec`/`conjur` discovery identities with no version/help probes or executed probe records, then completes `evidence checksum` -> checksum-required `evidence inspect` before artifact upload.


## Privacy-preserving diagnostic export verification

Browser support-report coverage adds authenticated GET-only and exact
Host/Origin checks, query rejection before provider access, byte-identical CLI
serialization/checksum headers, fail-closed invalid/oversized metadata and a
real application API export. A regression covers pack-ID prefixes: discovery's
tuple ordering differs from diagnostics' composite `pack/tool` key ordering.
Browser tests cover strict schema/canonical-JSON validation, no automatic read,
single-flight preparation, exact preview/copy/download bytes and digest input,
stale/abandoned reads, clipboard/download failure and late copy feedback.
Production Chrome downloads the real report, verifies its SHA-256 and absence
of fixture credentials/paths/output, checks no new runs, and inspects the
expanded preview at desktop and 320 px widths. Native Windows remains a separate
acceptance gate.

Regression coverage for `cliharbor.diagnostics/v1` must prove:

- identical approved state serializes to identical JSON bytes with stable pack/tool ordering;
- schema version, build/runtime tokens, enumerated discovery status, counts, and total serialized size are bounded and validated;
- secret-looking environment values, pack source names/paths, executable/candidate paths, discovery messages, command-output-like values, browser/session/CSRF material, and argv have no route into the DTO;
- malformed/control-bearing or oversized metadata fails closed rather than being emitted and “cleaned” after the fact;
- relative parent traversal is rejected;
- existing, symlink, directory, and special-file destinations are not overwritten;
- unsafe export parents are rejected, including the Windows reparse-point check;
- spaces/Unicode in an otherwise valid destination path work;
- pre-activation cancellation leaves neither destination nor staging debris;
- concurrent exports to one destination yield one complete valid winner and no overwrite;
- private permissions are asserted where the platform provides portable mode semantics;
- Windows no-replace activation works without relying on hard-link support;
- the emitted SHA-256 corresponds to the exact serialized bytes and is not described as signing or attestation;
- diagnostic data never becomes pack, planner, executable, argv, browser, or workflow authority.

These tests complement rather than replace local `doctor` and Phase 0 evidence tests because the three surfaces have intentionally different confidentiality/provenance contracts.

## macOS and local testing CLI verification

The quality matrix includes macOS, Windows, and Linux. The existing production embedded-browser harness accepts macOS Chrome paths and runs on macOS/Linux; its current hermetic Conjur fixture is POSIX-only. Native Go integration builds the local testing CLI into a Unicode/space-containing path, qualifies it through the real example pack and version probe, then verifies structured output, separate stderr, exit 42, streaming readiness, and cancellation through the real run manager. macOS/Linux process-controller tests verify descendant cleanup on cancellation, deadline expiry, normal root exit, and cancellation before lifecycle attachment. Platform permission/version/identity and ambiguity safeguards remain covered by discovery tests.

Windows Job Object tests and evaluation qualification remain in CI. A macOS-only development machine cannot establish native Windows acceptance; cross-compilation is a separate check. Managed vendor sessions, browser handler policies, signing/notarization, and enterprise endpoint controls still require acceptance on the target host.

## Supported CLI installation acceptance

Cover catalog search and platform-specific install metadata, single install
submission, existing custom roots, safe failures, and post-install task/sidebar
publication with no restart. Backend checks must reject all non-missing tool
states, wrong pinned versions/content, and existing ready-tool replacement.
A newly activated task must run through the existing manager while preserving
retained evidence. Race detection checks synchronized snapshot/catalog reads.
Production browser coverage includes `/tools` navigation, search, and narrow
layouts. Run these tests natively on Windows in the existing quality matrix;
Windows cross-compilation is only a build check.

## Conjur security audit acceptance

Backend regressions cover the original reference detector, custom exact/contains/regex positive and negative cases, case and whitespace behavior, invalid/oversized/control-bearing scan criteria, unsupported regex syntax, HTTPS URL validation, refusal of mismatched backend origin/path/port before client creation, non-UTF-8 values reported as unchecked, and absence of scan text or values in snapshots. Endpoint tests retain session/Origin/CSRF enforcement and reject invalid criteria before service calls.

Component acceptance covers the audit link beneath Conjur, canonical route and focus, editable backend URL, scan-type controls, consent reset, request shape, match labels, and clearing scan text after start. The production Chrome harness verifies the configured URL default, custom regex submission, backend mismatch refusal, and responsive layout at 1,024/390/320 pixels. The old route remains covered by embedded-frontend routing tests. These fixtures do not qualify a real Conjur appliance or native Windows interaction.

## Custom CLI pack draft download recovery

The browser-only custom pack wizard handles URL creation and download failures
without crashing the interface, claiming a download succeeded, or losing the
non-executable YAML preview. It surfaces a manual copy-and-save recovery message
and clears that error when the operator changes draft fields. It does not
install, register, load, or execute the drafted pack.

## Shared CLI task catalog integrity

The frontend `/api/v1/tasks` client rejects duplicate pack/command identities
(across all supported CLIs), duplicate or malformed input IDs, task forms
exceeding the pack's 64-input bound, contradictory numeric and length bounds,
unsafe/nonintegral numeric constraints, and malformed or duplicate enum
options. It rejects unrecognized validation metadata rather than silently
discarding rules that the operator expects the browser to enforce.
Distinct packs may legitimately reuse the same command ID; risk/impact
validation and all backend execution-authority checks remain in force.

These regressions are frontend contract tests: they don't grant execution
authority or replace live vendor qualification. A malformed catalog
fails closed with `invalid_response` rather than partially rendering
an ambiguous task selector.

## Global quick-task navigation acceptance

`TaskSwitcher.test.tsx` replays queued native dialog-close events after reopening
under root StrictMode. Chrome verifies the real queued event leaves the reopened
modal and search focus intact. A genuine close still dismisses it.

The header Find task shortcut and Ctrl/Command+K modal consume only the server-authorized task list. React tests validate multi-term search, favorite/recent ordering, auth/risk labels, empty catalogs, typed-input shortcut suppression, and selecting a task without issuing run/preview API calls. The production-embedded Chrome E2E opens the native modal, searches a fixture task, checks its 320 px layout, and confirms that selection returns to the existing task form with no execution side effect. The existing task-catalog `/` shortcut must not focus background inputs while this modal is open.

## UI simplification acceptance

`AppNavigation.test.tsx` covers Activity and history-row URLs, Back/Forward,
abandoned pending detail reads, direct evidence through metadata-list failure,
and invalid/duplicate run parameters without executing a command. Chrome checks
same-route history traversal with real retained runs and zero additional starts.
`MutationAuditTrail.test.tsx` verifies retained evidence during refresh/failure,
single-flight busy feedback, retry recovery and abort-on-unmount.

Navigation regressions cover top-bar integration destinations, the built-in CLI directory, browser back navigation, unavailable dedicated deep links, and attention-only readiness links. Overview retains conservative per-CLI session checks, actionable unavailable tools, recent run outcomes, and favorite shortcuts while omitting duplicate metrics/Workspace metadata and hiding onboarding after setup or prior use. The embedded Chrome harness verifies that exactly one task tool selector is visible at each supported width, that switching through either selector preserves scope through resizing, and that keyboard navigation reaches the header links and collapsed preflight metadata. Conjur Tools retains inventory and migration workflows; shared runner validation, approval and output boundaries remain covered by the existing suites.

## Stability and recovery regressions (2026-10-15)

- Concurrent `.conjurrc` loads keep the file valid (`TestConcurrentConfigLoadsKeepConjurrcValid`).
- A truncated managed CLI resolves as missing and is repaired (`TestCorruptManagedCopyIsNotFoundAndRepaired`); a `v`-prefixed pack install version qualifies against discovery's canonical version.
- Abandoned staging cleanup removes only stale, owned, regular files.
- Audit quarantine refuses live, intact and unreadable journals, preserves corrupt bytes exactly and never replaces an existing preserved file.
- Secret audit stops on transport loss and drops results after an endpoint change; the incremental run-output decoder matches a full decode.
- Native Windows execution of these paths is part of WORK_LAPTOP_EVALUATION.md section 15; cross-compilation alone does not qualify them.


## Conjur version restoration — ADR-044

`ConjurRestoreSecretVersion.test.tsx` exercises the version viewer's real read
client and approved-write composition: read acknowledgement, a separate mutation
approval, exact multi-line value bytes, fully qualified colon-containing IDs,
context/target/approval mismatches, no displayed value, no write after denied or
abandoned reads, review expiry and invalidation, duplicate submission and lost
write acknowledgements. The production Chrome harness mocks only the historical
source read, then traverses the real planner, one-use approval, fixture CLI stdin,
run completion and mutation journal; it checks exact received bytes, absence of
the value from run/audit evidence, and 1366/320 px layout. These fixtures do not
establish live-tenant credential behavior or native Windows acceptance.

The browser harness isolates the runtime's HOME/XDG_CONFIG_HOME in a temporary
directory; Chrome retains its own temporary browser profile. Favorite persistence
is checked through the runtime preferences API, with exact identity-only fields,
rather than expecting storage on a per-launch browser origin.

## Password-sharing acceptance — ADR-042

`internal/passwordshare` tests real TLS transfer and strict invitation parsing,
wrong key/IP/expiry/TLS-version refusal before HTTP body delivery, one-use replay,
parallel submissions, expiry without UI polling, cancellation and shutdown cleanup.
Local server regressions enforce session/Origin/CSRF, strict JSON and sanitized
errors. React regressions cover opt-in listener creation, browser capability gates,
explicit address verification/consent, input clearing, reveal, no persistence and
remount locks. The standalone Chrome test trusts only the fixture's exact key in
a disposable profile, submits through the real HTTPS sender page, checks 320/1366px
layout and consumes the unchanged value in Go. This fixture trust is not proof
that a real sender trusts the organization's certificate. The production browser
suite also checks the local sharing route without opening a LAN listener.

Run `CLIHARBOR_BROWSER_E2E=1 go test ./internal/passwordshare -run TestPasswordSenderBrowserE2E`
and the existing production app browser test after web-build. Native Windows
private-interface, firewall, TLS trust and two-device acceptance remain required
before beta/release. Never dispatch Actions without separate authorization.

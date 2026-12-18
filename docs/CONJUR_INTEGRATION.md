# Conjur CLI 9.x Integration

## Status

CLIHarbor includes a version-gated, curated Conjur CLI integration: reviewed reads, approval-gated secret variable management, LDAP mapping workflows, and issuer deletion. It is not a passthrough for every vendor command; see [Coverage and exclusions](#coverage-and-exclusions).

The reviewed source pack remains in the repository at:

```text
packs/conjur/conjur-v9.yaml
```

For normal `serve` startup, the same trusted pack bytes are **embedded in the CLIHarbor executable**. Users do not need to download, copy, or select a separate pack.

The implementation is derived from the official upstream `cyberark/conjur-cli-go` v9.3.1 release and source, not from remembered or guessed CLI syntax.

**Upstream qualification baseline:**

- repository: `cyberark/conjur-cli-go`
- release: `v9.3.1`
- upstream commit: `7207d6a4a2005130978e10d03d7f6b55ab0216d6`
- CLIHarbor compatibility constraint: `>=9.3.1-0 <10.0.0-0`

CyberArk release binaries render the reviewed release as `9.3.1-<commit>`. That commit suffix is syntactically a SemVer prerelease identifier even though it identifies the released binary, so the constraint uses `-0` bounds to admit those official 9.x release strings while still excluding 10.x.

## Zero-config startup

Pack version `0.8.0` supports installed Conjur on Windows and macOS using the same reviewed 9.x argv/version contract. The upstream [v9.3.1 release configuration](https://github.com/cyberark/conjur-cli-go/blob/v9.3.1/.goreleaser.yml) publishes darwin builds. The automatic pinned fallback and guided external vendor-login launcher remain Windows-specific; on macOS, install an approved official CLI and complete interactive login in your terminal. See [Windows and macOS setup](CROSS_PLATFORM.md).

Normal Windows startup is:

```bat
cliharbor-windows-x64-evaluation.exe
```

or explicitly:

```bat
cliharbor-windows-x64-evaluation.exe serve
```

With no `--pack-file` or `--pack-dir`, CLIHarbor:

1. loads the embedded first-party Conjur pack through the same hardened pack loader used for other trusted sources;
2. performs normal executable discovery and version qualification;
3. uses an already installed compatible Conjur executable when one unambiguous candidate exists;
4. only when the trusted Conjur tool state is exactly `missing`, attempts current-user bootstrap of the reviewed official Conjur binary;
5. re-runs normal discovery/version probing against the provisioned executable before any browser task can use it.

Automatic setup does **not** run for ambiguous, incompatible, probe-failed, identity-failed, unsupported-platform, or explicit-invalid-override states. Those conditions remain fail-closed and require operator review.

Supplying an explicit local pack also retains the advanced/operator behavior and does not trigger first-party default-pack provisioning.

## Pinned Windows fallback binary

CyberArk's official v9.3.1 GitHub release publishes a standalone Windows amd64 executable suitable for a non-admin per-user fallback:

```text
asset: conjur_windows_amd64.exe
size: 21,950,000 bytes
SHA-256: da2b31ca00b8faaefb8e1fe891563b5cc07c39460e776fb42e7f89b05d3ee4f6
```

CLIHarbor does not use a mutable `latest` URL. The release version, URL, expected size, and digest are compiled into the reviewed bootstrap implementation.

When needed, the binary is downloaded over HTTPS into a staging file, bounded before activation, verified by SHA-256, synced, then activated under the current user's CLIHarbor cache. The activated file is verified again before CLIHarbor returns it to normal discovery as a backend-only tool override.

The original automatic Windows bootstrap cache is equivalent to:

```text
%LOCALAPPDATA%\CLIHarbor\tools\conjur\9.3.1\conjur.exe
```

The newer browser-managed installer uses the pack-specific location:

```text
%LOCALAPPDATA%\CLIHarbor\tools\cyberark-conjur-v9\conjur\9.3.1-7207d6a\conjur.exe
```

Both paths use the current-user cache directory API. Startup recognizes an existing legacy
bootstrap copy without downloading anything, but only on Windows amd64 with the embedded
first-party pack, exact reviewed size and SHA-256, and ordinary version/identity checks.
An invalid legacy file is ignored, never repaired or executed by the offline lookup.

CLIHarbor does not add this path to machine `PATH` and does not write `Program Files`, Windows services, drivers, certificates, scheduled tasks, startup entries, or machine-wide registry/configuration.

### Enterprise opt-out

If application-managed dependency downloads are prohibited:

```bat
cliharbor-windows-x64-evaluation.exe serve --no-auto-setup
```

The embedded pack is still loaded; a missing vendor tool simply remains unavailable.

An approved existing installation can always be pinned explicitly:

```text
--tool-path cyberark-conjur-v9/conjur=C:\path\to\approved\conjur.exe
```

Explicit operator selection remains authoritative and is never silently replaced by the managed fallback.

## Authoritative upstream evidence

The pack was derived from these official upstream surfaces:

- [`cyberark/conjur-cli-go`](https://github.com/cyberark/conjur-cli-go) — certified Conjur/Idira CLI source repository;
- [`v9.3.1`](https://github.com/cyberark/conjur-cli-go/releases/tag/v9.3.1) — release tied to the qualified upstream commit and containing the pinned Windows executable/digest;
- `pkg/cmd/list.go` — list filters and output behavior;
- `pkg/cmd/resource.go` — resource exists/show/permitted-roles commands;
- `pkg/cmd/role.go` — role exists/show/members/memberships commands;
- `pkg/cmd/whoami.go` — authenticated identity query;
- `pkg/cmd/policy.go` — `policy update --branch <b> --file -` (stdin) and `--dry-run`;
- `pkg/cmd/variable.go` — `variable set --id <id> --file -` (stdin; `--value` would expose the secret in argv and is not used);
- `cyberark/conjur` `gems/policy-parser` and `app/models/loader/types.rb` — `!variable`, `!permit`, `!deny`, `!delete` statement fields and `!deny` scoping to the loading policy;
- `pkg/clients/clients.go` — vendor-owned authentication/config/session behavior;
- checked-in `vhs/golden/*` command captures — root and command help/output behavior.

The trusted pack records fixed `--help` evidence probes for the root, `list`, `resource`, `role`, and `whoami` surfaces so an operator can capture exact deployed help text without granting arbitrary probe argv.

Windows evaluation CI also runs the exact pinned v9.3.1 binary through the `list` help probe and requires the Stage 5 `--members-of`, `--permitted-roles`, and `--privilege` flags to remain present. This checks the reviewed release directly rather than relying only on historical documentation.

### Workflow wording review — 2026-11-03

The dedicated workspace's creation, access and value-update guidance was checked
against official upstream material. This is a presentation change; it adds no
pack commands, privilege tokens, execution authority or credential storage.

| Guidance | Official evidence |
| --- | --- |
| Define the variable in a policy, then store its value separately | [CyberArk quick start](https://www.conjur.org/get-started/), [qualified policy commands](https://github.com/cyberark/conjur-cli-go/blob/v9.3.1/pkg/cmd/policy.go), [qualified variable commands](https://github.com/cyberark/conjur-cli-go/blob/v9.3.1/pkg/cmd/variable.go) |
| Metadata visibility and value retrieval are distinct; value retrieval uses `execute`, value setting uses `update` | [CyberArk policy example](https://www.conjur.org/get-started/tutorials/cloud-foundry/), [official secrets controller](https://github.com/cyberark/conjur/blob/master/app/controllers/secrets_controller.rb) |
| Store a new Conjur value version; separately change the credential in its source system | [Qualified variable set implementation](https://github.com/cyberark/conjur-cli-go/blob/v9.3.1/pkg/cmd/variable.go), [official secret-version handling](https://github.com/cyberark/conjur/blob/master/app/controllers/secrets_controller.rb) |

No additional grant is described as an exclusive-access guarantee. Existing
ownership, role membership and grants still apply; the permission table and
revoke confirmation retain this distinction. The creation form's restricted
path syntax and single-line value limit are CLIHarbor guided-form constraints,
not claims about all identifiers or values supported by Conjur. Documentation
and source checks do not qualify a live tenant or a native Windows executable.

## GUI migration workbench (preparation only)

Open **Built-in CLIs → CyberArk Conjur → Migration playbooks & templates**.
Four guided playbooks launch only backend-advertised approved Conjur tasks: source inventory
(bounded variable/policy pages and counts), role and LDAP mapping comparison,
destination preparation, and post-cutover verification. Tasks absent from the
server catalog are disabled, not simulated. Each button opens the ordinary CLIHarbor
task form; no Conjur command is executed simply by opening a playbook.

### Curated template gallery

The migration workbench now includes a **Template gallery** with category filters.
Policy starters cover application secret onboarding, database credential variables,
service identity access, developer metadata-only access, environment-scoped
application variables, and a deliberately labeled higher-privilege credential
rotation operator grant. Each selection chooses one of the existing reviewed
`!variable` / `!permit` shapes, role kinds and privilege enums; it **clears**
the policy branch, variable ID and role ID rather than carrying values from a
previous template. The operator must enter the identifiers explicitly and review
the resulting non-secret policy YAML. Combined templates are only review drafts:
create and grant remain separate approval-gated tasks.

Two additional cards link to the existing approved LDAP group/user mapping forms;
these **do not** generate policy YAML or prefill usernames, groups, service IDs,
or role lists. The cards remain disabled unless the backend advertises the exact
Conjur tool, command and change-risk contract. Selecting a template never performs
a Conjur operation; the backend still generates authoritative policy statements
and enforces review, target verification and individual approvals.

The **policy template builder** creates non-secret, review-only YAML fragments from
the already qualified `!variable` and `!permit` statement shapes. It supports
variable declaration, access grant, or declaration plus grant, and collects an
explicit policy branch, variable ID, role kind/ID and fixed privilege selection.
Identifiers are length-bounded single-line scalars and serialized as quoted YAML;
malformed values cannot produce a draft. The branch is deliberately shown
**outside** the YAML because it belongs to the reviewed Conjur `policy update --branch`
operation, not to a policy statement. The copy action requires an explicit click.

**Review variable creation** and **Review access grant** send only validated
prefill candidates into the existing task form. The user must verify the target
environment, request the backend preview, and complete the existing approval gate
before any change can run. The builder does not submit its YAML to Conjur:
CLIHarbor's backend still generates the authoritative fixed template. A template
is not evidence of environment compatibility, server-side dry-run, or successful
migration. There is no secret extraction, automatic source/destination connection,
bulk execution, unattended migration, or rollback automation.

Migration acceptance: test template shape and identifier validation, prevent
cross-pack task spoofing, disable unavailable tasks, verify enum/string prefill
boundaries, and prove that opening a playbook or template never calls a run
endpoint. After source changes rebuild the embedded frontend; native Windows
and Conjur-environment acceptance remain required.

## Implemented browser workflows

The current pack exposes reviewed non-secret reads and separately approved change/destructive workflows:

| CLIHarbor command | Conjur argv shape | Notes |
| --- | --- | --- |
| `whoami` | `conjur whoami --output json` | Current authenticated identity |
| `list-resources` | `conjur list [approved filters] --limit <25|50|100> [--offset N] --output json` | Bounded resource pages; page size is required and defaults to 25 in the browser. Relationship queries use their dedicated tasks. |
| `count-resources` | `conjur list [approved filters] --count --output json` | Count-only query with no resource payload or pagination limit. |
| `resource-exists` | `conjur resource exists <resource-id> --output json` | Structured boolean card |
| `resource-show` | `conjur resource show <resource-id> --output json` | Resource metadata |
| `resource-permitted-roles` | `conjur resource permitted-roles <resource-id> <privilege> --output json` | Permission relationship query |
| `role-exists` | `conjur role exists <role-id> --output json` | Structured boolean card |
| `role-show` | `conjur role show <role-id> --output json` | Role metadata |
| `role-members` | `conjur role members <role-id> [--verbose] --output json` | Member list/details |
| `role-memberships` | `conjur role memberships <role-id> --output json` | Parent-role memberships |
| `ldap-group-list` | `conjur authn-ldap groups list --id <service> --output json` | Group mapping names scoped to a configured LDAP service |
| `ldap-user-list` | `conjur authn-ldap users list --id <service> --output json` | User mapping names scoped to a configured LDAP service |
| `ldap-group-show/create/delete` | `conjur authn-ldap groups <show|create|delete> ...` | Show mappings and approval-gated mutations |
| `ldap-user-show/create/delete` | `conjur authn-ldap users <show|create|delete> ...` | Show mappings and approval-gated mutations |
| `issuer-delete` | `conjur issuer delete --id <id> ...` | Destructive; explicit approval |
| `secret-create` | `conjur policy update --branch <b> --file - [--dry-run]` + `!variable` | Change, approval required |
| `secret-create-owned` | `conjur policy update --branch <b> --file - [--dry-run]` + `!variable` with `owner:` | Change, approval required |
| `secret-annotate-owned` | `conjur policy update --branch <b> --file -` + owned `!variable` with one quoted annotation | Change, approval required; metadata only |
| `secret-delete` | `conjur policy update --branch <b> --file - [--dry-run]` + `!delete` | Destructive, typed approval |
| `secret-permit` | `conjur policy update --branch <b> --file - [--dry-run]` + `!permit` | Change, approval required |
| `secret-deny` | `conjur policy update --branch <b> --file - [--dry-run]` + `!deny` | Change, approval required |
| `secret-set-value` | `conjur variable set --id <id> --file -` + secret on stdin | Change, approval required; value never shown |

### Staged secret rename (pack 0.9.0)

**Secrets -> Rename secret** is a dedicated backend-orchestrated copy and cutover,
not an atomic vendor rename. Review explicitly authorizes reads of every retained
version. An expiring, single-use approval binds the displayed account, HTTPS
backend, original ID, new ID and a salted in-memory fingerprint of the original.
No secret values or value fingerprints are returned to the browser.

Copy refuses an existing or unreadable destination. It recreates the owner,
annotations and every supported explicit grant in the grant's original policy,
verifies that metadata before writing values, then replays all retained values
oldest first through the official CLI's sensitive stdin path. Readback verifies
every value and returns the original-to-new version-number mapping. Conjur assigns
new version numbers, timestamps and expiration metadata; this is **not** an
identical history import. Retention pruning or deduplicated writes that prevent
one-to-one readback block deletion.

The original is never removed by copying. Switch application references and
update the authoritative policy repository before cutover. A separate, one-hour
deletion approval requires typing `DELETE: <original-ID>` and rechecks the
original, copied metadata, every copied value and the verified version mapping.
**Keep both** discards that approval without mutating either variable.
Restarting CLIHarbor loses approvals; there is no automatic retry, resume,
rollback, policy-repository edit or alias.

All writes reuse normal pack planning, context/executable revalidation,
approval consumption, execution bounds and durable mutation auditing. Version
reads add metadata-only entries to the existing access log. The dedicated
authenticated, same-origin, CSRF-protected `POST
/api/v1/conjur/secrets/rename/{review,copy,delete,discard}` endpoints accept only
typed targets and opaque approvals, never YAML, argv or values. Each request has
a 90-second operation deadline; incomplete writes require inspection of both
variables and Execution History, not a blind retry.

Supported scope: the same defining policy; simple slash-separated IDs; at most
100 retained versions, 100 grants and 100 annotations; text values within the
existing nonempty 4,096-character write limit. Supported grants are `read`,
`execute` and `update` to user/host/group/layer roles, from policies able to
reference the destination. Unsupported grants, annotations owned by another
policy, the `data/dynamic/` namespace, `dynamic/` or rotation annotations,
reserved `conjur/` annotations (except
`conjur/mime_type`), malformed/incomplete metadata and binary values fail closed.
Inherited access is not flattened: preserving the owner and explicit grants
retains the role relationships, but cannot freeze concurrent membership changes.

**Maintenance window required:** pause external writers, rotation and policy/
role-membership changes throughout copying and cutover. The supported Conjur
interfaces provide neither create-if-absent nor compare-and-delete transactions;
read/recheck detects observed drift but cannot eliminate the race between the
final read and a vendor write. Real-tenant and native official-CLI acceptance
remain release gates; synthetic tests do not establish tenant retention behavior.

### Bounded resource listing

The upstream Conjur 9.3.1 `list` command defaults to as many as 10,000 resources when `--limit` is omitted. That vendor default is appropriate for a terminal but can exceed CLIHarbor's deliberately bounded in-memory browser output. CLIHarbor therefore does not rely on the vendor default: `list-resources` requires one reviewed page size (`25`, `50`, or `100`) and retains `offset` for explicit pagination. The browser selects `25` initially because required enum inputs initialize to their first reviewed value.

The deprecated list compatibility flags for role membership/permitted-role queries are no longer exposed through `list-resources`; the existing `role-members` and `resource-permitted-roles` tasks are the authoritative browser workflows for those operations. Counting is likewise a separate `count-resources` task so a pagination cap cannot silently change count semantics. The executor's output limit remains a final safety boundary rather than being enlarged or disabled.

All user-controlled positional identifiers are represented by CLIHarbor's constrained positional primitive: one validated scalar becomes exactly one argv element. CLIHarbor does not split it, template it, reinterpret it as a shell command, or allow a leading `-` that could become an undeclared flag.

## Dedicated Conjur home: secret CRUD and guided creation

**Built-in CLIs → CyberArk Conjur** now presents **Manage secrets** before
permissions, inventory, and diagnostics:

- **Create secret** opens a single guided form for a policy branch, relative
  variable ID and initial secret value. It uses the existing `resource-exists`,
  `secret-create` and `secret-set-value` reviewed pack commands, not a new
  vendor command or a generic shell. Two mutation plans are previewed and
  explicitly approved together before execution.
  When the read-only `list-resources` task is available, the form offers
  dropdowns for the **parent policy**, the **owner** and **accessible by**
  (one role plus privileges), populated from the first 500 visible IDs per kind
  for the current account. The default owner is the parent policy (plain
  `secret-create`); choosing a role uses `secret-create-owned`, which adds
  `owner: !<kind> /<id>` to the same `!variable` statement. Choosing an access
  role adds a third approved `secret-permit` step after the value is stored;
  if it fails, the secret remains and the UI points to Grant permission. If the
  inventory cannot be listed, the form keeps the typed branch field and the
  default owner.
- **Read / browse** opens bounded, metadata-only variable inventory. This is
  deliberately **not** a secret-value retrieval action.
- **Update value** opens the approval-gated, stdin-only `secret-set-value` task.
- **Bulk update secret values** lets you add 2–50 visible variables from a searchable dropdown, enter one new value, and review the exact variables, account and endpoint before applying. Each variable gets a separate approved, stdin-only write and a run in Execution History. The batch is not atomic: it stops on an unconfirmed write or an expiring approval and shows completed, unconfirmed and unstarted targets. It never retries or rolls back automatically. This does not update the credential in its source system.
- **Delete secret** opens the existing destructive `secret-delete` task with
  typed confirmation. No deletion is performed from a shortcut click.

The guided create entry point is unavailable unless the correct Conjur pack,
reviewed task types, healthy tool, authenticated browser session and configured
Conjur account are present. Its conservative path syntax permits `root` or
slash-separated simple policy branches and relative variable IDs; more complex
identifiers may use the reviewed task forms. The preview contains the exact
policy statement, target, and verified execution context, **not** the value.

The creation flow checks whether the full variable already exists before
preview and again before mutation. For asynchronous checks it retrieves the
authoritative final run snapshot rather than trusting a completion event's
metadata-only payload. A missing or invalid structured existence boolean
blocks creation; raw stdout is not used to bypass the approved output schema.
A failed CLI existence check now exposes a sanitized local run ID and a Runs
navigation action so the operator can inspect authentication, authorization, or
service errors. A nonzero exit is **never** interpreted as a missing resource.
The account-prefixed existence ID, rather than only the relative variable path,
must also fit the pack's 2,048-character input limit.
The reconciliation lookup is single-flight and independently time-bounded: a stalled
HTTP request or duplicate completion signal cannot indefinitely hold the create form.
This is a best-effort duplicate guard:
Conjur does not provide an atomic compare-and-create through the reviewed CLI
interface, and concurrent external mutations remain possible. The two writes
are **not atomic**: each runs only after the preceding operation reports a
successful terminal result; unknown, failed, or cancelled creation stops the
sequence. A failed value write reports partial completion and does not
silently delete or retry a potentially live variable. Approval challenges are
short-lived and may expire between steps. The user must inspect vendor state
before repairing or retrying; there is no automatic rollback or background
replay. Navigating away before the second step prevents it from starting.

Secret value entry is limited to 4,096 characters and defaults to a masked
single-line field. Select **Multi-line value** before pasting a certificate,
key or other multi-line value: this field is visible on screen, and switching
modes clears the value. Multi-line and PEM pastes into the masked field are blocked.
Oversized values are not silently truncated; they must be shortened before
review. Text-area line endings are normalized to LF, and line breaks and tabs
are otherwise preserved. Other control and invisible formatting characters are
rejected by the guided form. Closing the creation form clears the value and
approval; leaving the generic task page also clears its secret input. The value
is cleared when execution begins,
transmitted only through the local session/CSRF API and vendor stdin path, and
excluded from previews, visible output and retry drafts. This does **not**
guarantee that JavaScript or Go can zero all in-memory copies.

These UI changes have not been exercised against a real enterprise Conjur
backend; complete that acceptance test using organization-approved credentials
and non-production variables before relying on the combined workflow.

## Primary Conjur GUI: manage secret permissions

Below the secret CRUD panel, the dedicated **Built-in CLIs → CyberArk Conjur** home presents **Grant permission**,
**Revoke permission**, and **Change permissions** ahead of inventory and diagnostics.
These actions are backed exclusively by the active pack's backend-advertised
`secret-permit` and `secret-deny` change tasks. Unavailable tools and missing or
risk-mismatched tasks cannot be launched from these shortcuts.

**Grant** opens the existing approval-gated `!permit` form. **Revoke** opens the
approval-gated `!deny` form, which removes only privileges granted by the same
policy branch. **Change permissions** opens the read-only Access Explorer;
operators can inspect reported relationships there and open grant/revoke forms,
but replacing a permission requires individually reviewed changes and a new
read-only verification. No CLI command is launched just by selecting a shortcut.
The UI manages **variable permissions**, not an arbitrary resource's effective access.
No new backend command, credentials, policy bypass or automatic multi-step mutation
was introduced.

**Manage permissions** (Access tab) is the guided path. Pick a variable (typed,
with suggestions from `list-resources`) and the form runs the read-only
`resource-show` to list its owner, defining policy and every explicit grant
(role, privilege, granting policy). Only same-account, validated IDs are
rendered; annotations and other resource fields are discarded. Each grant row
has **Revoke**, which previews `secret-deny` in the policy that granted it,
since Conjur only removes grants from the same branch. **Grant access to**
offers dropdowns of visible groups, hosts, layers and users plus the reviewed
privilege set, and previews `secret-permit` in the variable's own policy.
Role IDs are sent absolute (`/id`), but the policy YAML variable reference
must be relative to the policy branch (for example, variable
`data/vault/app/password` under policy `data` becomes `vault/app/password`).
The guided UI refuses cross-branch references it cannot express safely.
The pinned `conjur-api-go` (v0.15.10, unfixed on upstream `main`) query-escapes
resource IDs into the URL path, so `resource show`/`resource exists` turn a
space into `+` and report 404. For variable IDs containing spaces, the guided
forms and access explorer instead use the reviewed `list-resources` task with an
exact `--search` (plus `--inspect` for permissions) and accept only an exact ID
match. A full search page without a match fails closed; search sees only
variables visible to the current identity, so a hidden variable reads as absent.
Every change is one explicitly approved run bound to the displayed account
and endpoint, and permissions are re-read from Conjur afterwards. Inherited access through role membership is
not listed.

**Bulk update permissions** (Access tab) allows a single role and a single
privilege (`read`, `execute`, or `update`) to be granted or revoked across
up to 10 explicitly selected variable IDs. Select visible IDs or paste exact
same-account IDs, one per line. Duplicate IDs are deduplicated; foreign-account
IDs, unsafe policy-relative references, and more than 10 planned changes block
review. Grants use each variable's defining policy; revocations target each
matching explicit grant's original policy. No-op targets are reported separately.

The browser reads validated resource metadata for all targets before previewing
each existing approval-gated command. It displays every policy document and
requires typing `APPLY N` for the reviewed change count. Individual backend
approvals remain short-lived and single-use. Before each sequential write,
the browser re-reads the relevant permission and checks approval freshness.
After each successful run it verifies the explicit grant's presence or absence.
A stale review, expired approval, failed/unknown run, or unverified readback
stops the remaining work. If an approval becomes too old **before** submitting
its mutation, **Review remaining changes** re-reads and previews only the exact
unstarted policy operations, retaining earlier results and requiring a fresh
typed confirmation. No continuation is offered for an unknown write or stale
permission state; inspect Execution History and current access instead. There
is no automatic rollback, retry, wildcard
expansion, secret-value retrieval, or effective-access guarantee. Leaving the
workspace or changing its target stops later steps; an already-started command
may finish. While the batch is actively reviewing or applying, other Conjur
tabs are disabled. After completion the Access tab preserves the last results
with the reviewed role, privilege and action until a new batch is applied or
the workspace target changes. Qualification still requires the normal local
and real-tenant gates.

While the reviewed `list-resources` CLI runs, the guided forms show a loading
spinner and disabled dropdown placeholders. Successful inventory reads replace
the placeholders with selectable roles/policies; failed reads clear the loading
indicator and retain the typed-policy fallback where supported.

Guided flows share `web/src/platforms/conjur/conjurRuns.tsx`: approved-run
completion, plan/context validation, approval freshness, `useConjurInventory`
(bounded, sequential `list-resources` paging) and `RoleOptions` dropdowns.
Reuse it for new guided Conjur forms instead of free-text role fields.

## Access & permissions explorer

Open **Built-in CLIs → CyberArk Conjur → Access & permissions**, or visit `/dedicated/conjur/access-explorer`. This dedicated view runs **only existing backend-advertised read-only tasks**, with bounded inventory pages (25/50/100), a server-side search and a resource kind selector. Every resource or role selection rechecks the configured Conjur endpoint/account, CLI readiness/version, and the `whoami` identity before and after the query. Changed context, failed or incomplete vendor reads, oversized/malformed JSON, and cross-account IDs discard the result rather than imply that access is absent. Each read-only request has an abortable total deadline, including the initial local API call; resource/role existence decisions require the pack-validated structured boolean rather than reparsing raw JSON.

Resource navigation first verifies visibility/existence using the reviewed `resource-exists` or `role-exists` boolean task, then displays only the validated full `id` and a `kind` derived from that identifier; it never invokes `resource-show` or `role-show`, because their unfiltered responses would otherwise be retained in generic run history. Annotations, policies, owner metadata and values are neither retrieved for the explorer nor displayed/exported. Operators can separately review the generic approved tasks, subject to their normal output/history contracts. Inventory exports contain only approved resource IDs. An optional task shortcut opens the already-approved task form with the reviewed resource/role ID prefilled; it does not preview, authorize or execute the task. All mutations retain the existing review/approval/audit lifecycle.

**Permission interpretation:** `resource permitted-roles` returns Conjur-reported permitted-role relationships for a selected `read`, `write`, or `execute` privilege. `role members` returns direct members by default. In the pinned 9.3.1 Go CLI, `role memberships` uses `RoleMembershipsAll` and therefore returns **recursively expanded memberships**, not direct parent edges. Duplicate IDs are removed for display; traversal is not performed by CLIHarbor. None of these relationships, nor an empty or unavailable result, constitutes proof of an individual identity's effective permission. Checking effective permission requires a separately reviewed authoritative privilege check, not graph inference. No new pack command is introduced.

See CyberArk's pinned [resource implementation](https://github.com/cyberark/conjur-cli-go/blob/7207d6a4a2005130978e10d03d7f6b55ab0216d6/pkg/cmd/resource.go) and [role implementation](https://github.com/cyberark/conjur-cli-go/blob/7207d6a4a2005130978e10d03d7f6b55ab0216d6/pkg/cmd/role.go). The explorer remains fixture/CI-qualified only until tested against an approved Conjur backend.

## Secret variable management

Select the task on the workbench, fill in the fields, select **Review change**, check the target, the exact policy document and the Conjur account/endpoint, then approve. Deleting a variable also requires typing the shown `DELETE: <variable>` text. Approvals expire after two minutes, work once, and are void if any input, the executable or the Conjur context changes.

| Task | Policy sent on stdin |
| --- | --- |
| Create secret variable | `- !variable` / `id: "<variable>"` |
| Delete secret variable | `- !delete` / `record: !variable "<variable>"` |
| Grant secret permission | `- !permit` / `role: !<kind> "<role>"` / `privileges: [ … ]` / `resource: !variable "<variable>"` |
| Revoke secret permission | the same shape with `!deny` |

- **Policy branch** is the branch loaded with `policy update` (`root` or e.g. `apps/myapp`). The variable and role IDs are relative to it; start a role ID with `/` for an absolute ID (for example `/ops`).
- **Privileges**: `execute` lets a role fetch the value, `update` lets it change the value, and `read` lets it see the variable's metadata. An application normally needs `read, execute`.
- **Revoke** removes only permissions granted by the same policy branch (Conjur scopes `!deny` to the loading policy). Revoke from the branch that granted the permission and confirm with **List permitted roles**.
- **Validate only (dry run)** asks Conjur to validate the policy without applying it. Conjur supports this on self-hosted (non-SaaS) deployments only.
- **Set secret value** takes the variable's full ID (for example `apps/myapp/db/password`). The value goes to `conjur variable set --file -` on stdin, so it never appears in the process list, the preview, run history, or the browser's retry state, and the field is cleared once the run starts. Values are limited to 4,096 characters; select the visible **Multi-line value** field for certificates and other multi-line text.
- Templates are fixed: you cannot submit free-form policy. User-entered IDs are always quoted YAML scalars, so they cannot add statements, and the templates never create users or hosts, so no API keys are returned.

To create a working secret: **Create secret variable**, **Set secret value**, then **Grant secret permission** (`read, execute`) to the consuming host or layer.

## Authentication model

All exposed commands use:

```yaml
requirements:
  requiresAuth: true
  authMode: vendor-session
```

`vendor-session` means task execution uses the vendor CLI's existing configuration/session/credential-storage behavior. CLIHarbor never puts a password, token, API key or MFA response into task argv or interactive stdin.

### Secure password handoff

For qualified Conjur configurations that use password-style `authn` or LDAP, the Authentication page now offers an explicit sign-in form. This is implemented as a **vendor adapter**, not as a pack command and not as a generic secret input type.

The backend uses pinned:

```text
github.com/cyberark/conjur-api-go v0.15.4
```

This is the same API library line used by the reviewed Conjur CLI 9.3.1 source. `Client.Login(identity, password)` performs the vendor login exchange and writes the resulting API key through Conjur's configured credential-storage provider. CLIHarbor does not persist the supplied password; the request exists only for the browser-to-loopback-to-vendor call lifetime, never enters argv/run history/logs, and the returned API-key byte slice is cleared after vendor storage completes.

The form is exposed only when the Conjur tool is healthy and the loaded Conjur configuration supports this bounded flow with an HTTPS appliance URL, a non-SaaS environment, and writable credential storage. OIDC, JWT, certificate, IAM/Azure, MFA/challenge and other interactive modes remain vendor-owned.

The login endpoint itself is protected by the existing loopback session, exact Host/Origin and CSRF controls, strict bounded JSON, no-store response policy and sanitized closed-set errors. Only one login attempt is admitted concurrently.

After a successful credential exchange the browser immediately runs the existing reviewed `conjur whoami --output json` session check. That check remains the browser-visible evidence that the stored vendor session is usable.

Downloading the Conjur executable still does not configure a Conjur appliance/account, authenticate a user, or create vendor credentials.

## Coverage and exclusions

Dedicated UI actions now stay within the Conjur workspace (ADR-041). Grant and
revoke shortcuts reuse the guided permission manager, including from Access
Explorer and create-secret recovery. Other catalog actions have local typed
forms, inventory/enum selectors and the existing backend approval protocol.
There is no pack/schema or command-authority expansion. LDAP names, service IDs
and issuer IDs without an approved enumeration contract remain explicit inputs.

The pinned CyberArk `conjur-cli-go` v9.3.1 provides commands beyond the **24 reviewed CLIHarbor pack tasks**. CLIHarbor supports resource/role queries, bounded inventory, whoami, LDAP group/user mapping list/show/create/delete, issuer delete, fixed-template secret variable operations, and the dedicated Conjur sign-in and secret-value audit. This is not full upstream CLI parity.

The following capabilities remain outside the browser's present authorization and data-sensitivity contract, pending separate per-command qualification:

- `variable get`, `host/user rotate-api-key`, and host-factory token/host creation may return credentials, secret values, or access material.
- `login`, `authenticate`, `logout`, and `init*` are vendor-owned configuration/session flows; only the separately reviewed password-style login adapter is currently available in-browser.
- Arbitrary policy `load/update/replace`, issuer `create/update`, and password changes require new operation-specific validation/approval/reconciliation before browser execution.
- `issuer get/list`, `policy fetch`, `pubkeys` and environment-dependent `check` require explicit data-sensitivity and size contracts. The upstream `check` command is registered only for non-SaaS configurations.
- Deprecated, compatibility or terminal-help commands do not automatically become browser executable tasks.

Operators may use their approved Conjur CLI in a terminal for workflows not qualified for the browser. CLIHarbor does not synthesize vendor syntax or accept arbitrary command strings.

## Commands intentionally not exposed

The upstream CLI contains more functionality than CLIHarbor currently grants browser authority to use.

### Secret-bearing

Variable/secret retrieval and authentication commands that can return credential material remain excluded from the pack because CLIHarbor's current executor refuses secret-bearing plans. Instead, the Secrets tab's **View secret versions** action lists a variable's retained versions and reveals the current or one previous value through the dedicated ADR-043 endpoint (acknowledged, hidden by default, cleared after 60 seconds, metadata-only access log). Writing a value (`secret-set-value`) is write-only and returns no secret material.

**Restore an older value:** select an older version, acknowledge its read, choose
**Review restore of version N**, check the exact variable/account/backend, then
approve **Restore version N**. CLIHarbor reuses the existing write-only task and
its backend approval and mutation journal. The selected value is kept hidden,
unchanged, and only temporarily in memory; it must pass the existing 4,096-character
write limit. Conjur requires execute permission to retrieve it and update
permission to store it. This creates a new current version; it does not reset the
password/key in the consuming service or undo a concurrent external change.
List versions again after completion. An unconfirmed result must be checked in
Execution History and against the target before retrying. See ADR-044; real-tenant
and native Windows acceptance remain pending.

### Interactive authentication

The pack still does not expose `login` or `authenticate` commands. The separate reviewed adapter supports only password-style authn/LDAP handoff. OIDC, MFA/challenge, certificate and similar interactive flows remain vendor-owned; CLIHarbor does not synthesize keystrokes or pass credentials through argv.

### Mutating/destructive

Free-form policy load/update/replace, issuer create/update, API-key rotation, password changes, host-factory mutations, and other change/destructive operations remain excluded. Only the fixed templates above, the LDAP mapping tasks, and issuer delete run, each behind backend-bound approval.

### Environment-conditional/deprecated

Commands registered only for some deployment types are not placed in the general cross-environment browser pack unless deployment mode can be established deterministically. Deprecated commands are excluded from new browser authority.

## Run from source

Normal development startup now exercises the embedded first-party pack:

```bash
go run ./cmd/cliharbor serve
```

Explicit source-pack qualification remains available:

```bash
go run ./cmd/cliharbor doctor --pack-file packs/conjur/conjur-v9.yaml
go run ./cmd/cliharbor serve --pack-file packs/conjur/conjur-v9.yaml --no-auto-setup
```

This explicit path is useful when reviewing a modified pack and deliberately does not imply trust from repository location alone.

## Work-laptop qualification boundary

Online evidence is sufficient to implement, pin, and regression-test the command and fallback-download contracts, but it cannot prove a specific organization's policy, endpoint configuration, authentication state, or corporate executable provenance.

For a managed laptop:

1. run `evaluation preflight` against the unchanged qualified CLIHarbor bundle;
2. start CLIHarbor normally;
3. if a compatible corporate `conjur.exe` exists, require unambiguous discovery/version qualification;
4. if no Conjur exists and policy permits the pinned GitHub release, allow the verified current-user fallback;
5. if automatic download is blocked by policy, do not bypass it—use the approved corporate install or `--no-auto-setup`;
6. establish a vendor session either through the reviewed Authentication-page password bridge (when the configured Conjur mode supports it) or through the organization's approved vendor-owned flow;
7. run the reviewed session check, then execute a non-secret read workflow.

A corporate CLI/version/help mismatch is evidence to revise or version the pack, not a reason to loosen discovery, version, argument, or supply-chain validation.

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Task } from '../../api/tasks';
import { createRun, previewRun, type RunPreview } from '../../api/runs';
import { ExecutionContext } from '../../OperationResult';
import { useMutationActivity, useMutationPending } from '../../OperationActivity';
import { WorkingStatus } from '../../WorkingStatus';
import { validConjurID } from './ConjurAccessExplorer';
import { policyRelativeVariableID, readVariableAccess, type VariableAccess } from './ConjurManagePermissions';
import {
  approvalsFresh, completedRun, GRANTEE_KINDS, InventoryStatus, matchingPlans, PACK, PERMISSION_INPUTS,
  PRIVILEGE_LABELS, RoleOptions, splitRole, successful, supportedTask, TOOL, useConjurInventory,
} from './conjurRuns';

const KINDS = ['variable', ...GRANTEE_KINDS] as const;
const PRIVILEGES = ['read', 'execute', 'update'] as const;
const LIMIT = 10;
const INPUT_LIMIT = LIMIT * 2049;
const ANCHOR = 'conjur-bulk-permission-work-progress';
type Command = 'secret-permit' | 'secret-deny';
type Privilege = typeof PRIVILEGES[number];

interface Props {
  tasks: Task[];
  csrfToken: string;
  account?: string;
  endpoint?: string;
  onOpenRuns?: () => void;
}
interface Candidate {
  variable: string;
  branch: string;
  role: string;
  privilege: Privilege;
  commandId: Command;
  values: Record<string, unknown>;
}
interface Change extends Candidate { preview: RunPreview }
interface Review { changes: Change[]; skipped: string[]; count: number; continuation: boolean }
interface Result {
  variable: string; branch: string; role: string; privilege: Privilege; commandId: Command; state: string; runId?: string;
}

const localID = (fullID: string) => fullID.split(':').slice(2).join(':');

export function bulkVariableIDs(input: string, account: string): string[] {
  const lines = input.split(/\r?\n/u).filter(Boolean);
  if (input.length > INPUT_LIMIT || lines.length < 1 || lines.length > LIMIT) {
    throw new Error('Enter between 1 and 10 variable IDs, one per line.');
  }
  const prefix = account + ':variable:';
  const ids = lines.map((line) => {
    const id = line.startsWith(prefix) ? line.slice(prefix.length) : line;
    // Never silently reinterpret a full ID belonging to another account or resource kind.
    if ((id === line && /^[^:]+:[a-z_]+:/u.test(line)) ||
        id.trim() !== id || /^[/-]/u.test(id) || !validConjurID(prefix + id, account)) {
      throw new Error('Use exact variable paths or full variable IDs from the displayed account.');
    }
    return id;
  });
  return [...new Set(ids)];
}

function hasGrant(access: VariableAccess, account: string, change: Candidate): boolean {
  return access.permissions.some((grant) => grant.role === change.role &&
    grant.privilege === change.privilege && grant.policy === account + ':policy:' + change.branch);
}

function preconditionHolds(access: VariableAccess, account: string, change: Candidate): boolean {
  const present = hasGrant(access, account, change);
  return change.commandId === 'secret-permit' ? !present && localID(access.policy) === change.branch : present;
}

/** Grants go in the defining policy; revocations use every matching explicit grant's original policy. */
export function bulkPermissionCandidates(account: string, variable: string, access: VariableAccess,
  role: string, privilege: Privilege, commandId: Command): Candidate[] {
  const branches = commandId === 'secret-permit' ? [localID(access.policy)] :
    [...new Set(access.permissions.filter((grant) => grant.role === role && grant.privilege === privilege)
      .map((grant) => localID(grant.policy)))];
  return branches.flatMap((branch) => {
    const relative = policyRelativeVariableID(variable, branch);
    if (relative === null || /^[/-]/u.test(relative) || branch.length > 512 || branch.startsWith('-')) {
      throw new Error('A selected variable cannot be safely expressed in its policy branch.');
    }
    const change: Candidate = {
      variable, branch, role, privilege, commandId,
      values: { 'policy-branch': branch, 'variable-id': relative, 'role-kind': role.split(':')[1],
        'role-id': '/' + localID(role), privileges: privilege, 'dry-run': false },
    };
    return commandId === 'secret-permit' && hasGrant(access, account, change) ? [] : [change];
  });
}

export function ConjurBulkPermissions({ tasks, csrfToken, account, endpoint, onOpenRuns }: Props) {
  const [open, setOpen] = useState(false);
  const [variables, setVariables] = useState('');
  const [role, setRole] = useState('');
  const [manualRole, setManualRole] = useState(false);
  const [privilege, setPrivilege] = useState<Privilege>('read');
  const [command, setCommand] = useState<Command>('secret-permit');
  const [review, setReview] = useState<Review | null>(null);
  const [remaining, setRemaining] = useState<Candidate[] | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [results, setResults] = useState<Result[]>([]);
  const [error, setError] = useState('');
  const [stage, setStage] = useState('');
  const busyRef = useRef(false);
  const alive = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const beginMutation = useMutationActivity();
  const singlePending = useMutationPending('conjur-permission-work-progress');
  const bulkPending = useMutationPending(ANCHOR);
  const busy = stage !== '' || singlePending || bulkPending;
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => { if (review?.changes.length) heading.current?.focus(); }, [review]);

  const { inventory, state: inventoryState, load: loadInventory } =
    useConjurInventory(csrfToken, account, tasks, KINDS);
  const canPermit = supportedTask(tasks, 'secret-permit', 'change', PERMISSION_INPUTS);
  const canDeny = supportedTask(tasks, 'secret-deny', 'change', PERMISSION_INPUTS);
  const available = Boolean(account && endpoint) && (canPermit || canDeny) &&
    supportedTask(tasks, 'resource-show', 'read', { 'resource-id': 'string' });
  const actionAvailable = command === 'secret-permit' ? canPermit : canDeny;
  const [roleKind, roleID] = splitRole(role);
  const validRole = Boolean(account) && (GRANTEE_KINDS as readonly string[]).includes(roleKind) &&
    roleID.trim() === roleID && !roleID.startsWith('/') && !/^[^:]+:[a-z_]+:/u.test(roleID) &&
    validConjurID(account + ':' + role, account);

  function clearReview() {
    setReview(null); setConfirmation(''); setError(''); setRemaining(null);
  }

  async function previewCandidates(candidates: Candidate[]): Promise<Change[] | null> {
    setStage('Preparing exact policy approvals…');
    const changes: Change[] = [];
    for (const candidate of candidates) {
      if (!alive.current) return null;
      const preview = await previewRun(csrfToken, { packId: PACK, commandId: candidate.commandId, values: candidate.values });
      if (!alive.current) return null;
      if (preview.packId !== PACK || preview.toolId !== TOOL || preview.commandId !== candidate.commandId ||
          !preview.impact || preview.impact.target !== candidate.values['variable-id'] || preview.impact.scope !== 'single' ||
          !preview.stdin || !matchingPlans([...changes.map((change) => change.preview), preview], account, endpoint) ||
          changes.some((change) => change.preview.approval!.id === preview.approval!.id)) {
        throw new Error('Conjur did not return distinct matching approvals for this batch.');
      }
      changes.push({ ...candidate, preview });
    }
    if (changes.length && !approvalsFresh(changes.map((change) => change.preview))) {
      throw new Error('Approvals expired or are too close to expiry. Review a smaller batch.');
    }
    return changes;
  }

  async function prepare(event: FormEvent) {
    event.preventDefault();
    if (!available || !actionAvailable || !validRole || !PRIVILEGES.includes(privilege) || busy || busyRef.current || !account || !endpoint) return;
    busyRef.current = true;
    clearReview();
    setStage('Reading selected variables…');
    try {
      const ids = bulkVariableIDs(variables, account);
      const candidates: Candidate[] = [];
      const skipped: string[] = [];
      // Resolve all targets before issuing short-lived approvals. One bad target blocks the whole review.
      for (const id of ids) {
        if (!alive.current) return;
        const access = await readVariableAccess(csrfToken, account, id);
        if (!alive.current) return;
        const changes = bulkPermissionCandidates(account, id, access, account + ':' + role, privilege, command);
        if (!changes.length) skipped.push(id);
        candidates.push(...changes);
        if (candidates.length > LIMIT) throw new Error('The batch exceeds 10 explicit policy changes. Select fewer variables.');
      }
      const changes = await previewCandidates(candidates);
      if (alive.current && changes) setReview({ changes, skipped, count: ids.length, continuation: false });
    } catch (caught) {
      if (alive.current) setError(caught instanceof Error && /^(Enter between|Use exact|A selected|The batch|Conjur did not return distinct|Approvals expired)/u.test(caught.message)
        ? caught.message : 'A variable or approval could not be verified. No permission changes were sent. Check Execution History.');
    } finally {
      busyRef.current = false;
      if (alive.current) setStage('');
    }
  }

  // Expiry is not a mutation failure. Re-review only the exact unstarted steps,
  // never an unknown write or a newly discovered granting policy.
  async function reviewRemaining() {
    if (!remaining?.length || !available || !actionAvailable || busy || busyRef.current || !account) return;
    busyRef.current = true;
    setReview(null); setConfirmation(''); setError('');
    setStage('Rechecking unstarted permission changes…');
    try {
      for (const change of remaining) {
        if (!alive.current) return;
        const before = await readVariableAccess(csrfToken, account, change.variable);
        if (!alive.current) return;
        if (!preconditionHolds(before, account, change)) {
          setRemaining(null);
          throw new Error('Stale review');
        }
      }
      const changes = await previewCandidates(remaining);
      if (alive.current && changes) {
        setReview({ changes, skipped: [], count: new Set(changes.map((change) => change.variable)).size, continuation: true });
        setRemaining(null);
      }
    } catch {
      if (alive.current) setError('Remaining changes could not be re-reviewed. No writes were sent. Inspect current grants before preparing a new batch.');
    } finally {
      busyRef.current = false;
      if (alive.current) setStage('');
    }
  }

  async function apply() {
    if (!review?.changes.length || !available || !actionAvailable || busy || busyRef.current || !account ||
        confirmation !== 'APPLY ' + review.changes.length) return;
    const batch = review.changes;
    busyRef.current = true;
    setReview(null);
    setConfirmation('');
    setError('');
    setRemaining(null);
    const plannedResults: Result[] = [
      ...batch.map(({ variable, branch, role, privilege, commandId }) => ({ variable, branch, role, privilege, commandId, state: 'Not started' })),
      ...review.skipped.map((variable) => ({ variable, branch: '—', role: account + ':' + role, privilege,
        commandId: command, state: 'No matching change needed at review' })),
    ];
    setResults((previous) => review.continuation
      ? previous.map((item) => plannedResults.find((planned) => planned.variable === item.variable && planned.branch === item.branch) ?? item)
      : plannedResults);
    const finish = beginMutation('Applying bulk Conjur permissions…', ANCHOR);
    const update = (change: Candidate, state: string, runId?: string) => {
      if (alive.current) setResults((previous) => previous.map((item) =>
        item.variable === change.variable && item.branch === change.branch ? { ...item, state, runId } : item));
    };
    try {
      for (const [index, change] of batch.entries()) {
        if (!alive.current) return;
        setStage('Checking change ' + (index + 1) + ' of ' + batch.length + '…');
        let state = 'Not started — preflight failed';
        let runId: string | undefined;
        let expiredBeforeWrite = false;
        try {
          if (!approvalsFresh([change.preview])) {
            expiredBeforeWrite = true;
            state = 'Not started — approval expired or too close to expiry';
            throw new Error('Expired approval');
          }
          const before = await readVariableAccess(csrfToken, account, change.variable);
          if (!alive.current) return;
          if (!preconditionHolds(before, account, change)) {
            state = 'Not started — permissions changed since review';
            throw new Error('Stale review');
          }
          if (!approvalsFresh([change.preview])) {
            expiredBeforeWrite = true;
            state = 'Not started — approval expired or too close to expiry';
            throw new Error('Expired approval');
          }
          setStage('Applying change ' + (index + 1) + ' of ' + batch.length + '…');
          state = 'Unconfirmed — inspect Execution History before retrying';
          update(change, 'Applying');
          const run = await completedRun(await createRun(csrfToken, {
            packId: PACK, commandId: change.commandId, values: change.values,
            approval: { id: change.preview.approval!.id },
          }));
          runId = run.runId;
          if (!successful(run, change.commandId)) throw new Error('Unconfirmed change');
          if (!alive.current) return;
          state = 'Run succeeded — explicit permission not verified';
          setStage('Verifying change ' + (index + 1) + ' of ' + batch.length + '…');
          const after = await readVariableAccess(csrfToken, account, change.variable);
          if (!alive.current) return;
          if (hasGrant(after, account, change) !== (change.commandId === 'secret-permit')) {
            throw new Error('Readback mismatch');
          }
          update(change, 'Verified', runId);
        } catch {
          update(change, state, runId);
          if (alive.current) {
            if (expiredBeforeWrite) {
              setRemaining(batch.slice(index));
              setError('Batch stopped before an unstarted write because its approval is no longer fresh. Review the remaining exact changes and confirm again.');
            } else {
              setError('Batch stopped. Inspect current explicit grants and Execution History before reviewing remaining changes. No automatic retry or rollback was attempted.');
            }
          }
          return;
        }
      }
    } finally {
      finish();
      busyRef.current = false;
      if (alive.current) setStage('');
    }
  }

  return <section className="conjur-create-secret" aria-label="Bulk Conjur secret permissions">
    <button type="button" className="conjur-action conjur-action--primary" aria-expanded={open} disabled={!available || busy}
      onClick={() => {
        if (busyRef.current || busy) return;
        if (!open) {
          if (!canPermit && canDeny) setCommand('secret-deny');
          if (!inventory) void loadInventory();
        } else clearReview();
        setOpen(!open);
      }}>
      <span className="conjur-action-text"><strong>Bulk update permissions</strong>
        <span>Grant or revoke one privilege for one role across selected secret variables.</span></span>
      <span className="task-risk-badge task-risk-badge--change">Approval required</span>
    </button>
    {open && <div className="conjur-create-form conjur-permissions-form">
      <ExecutionContext fields={[{ label: 'Account', value: account ?? 'Unavailable' },
        { label: 'Backend', value: endpoint ?? 'Unavailable' }]} target="Selected secret variables" />
      <InventoryStatus state={inventoryState} disabled={busy} onRetry={() => void loadInventory()} />
      <form autoComplete="off" onSubmit={(event) => void prepare(event)}>
        <label>Add a visible variable
          <select value="" disabled={busy || inventoryState === 'loading'} onChange={(event) => {
            const id = event.target.value;
            if (!id || variables.split(/\r?\n/u).includes(id)) return;
            const next = variables ? variables + '\n' + id : id;
            if (next.length > INPUT_LIMIT || next.split(/\r?\n/u).filter(Boolean).length > LIMIT) {
              setError('Select at most 10 variable IDs.'); return;
            }
            clearReview(); setVariables(next);
          }}>
            <option value="">Choose a variable…</option>
            {[...new Set(inventory?.variable ?? [])].map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
        <label>Secret variable IDs (one per line)
          <textarea rows={5} value={variables} maxLength={INPUT_LIMIT} spellCheck={false} disabled={busy}
            required onChange={(event) => { clearReview(); setVariables(event.target.value); }} />
        </label>
        <p className="field-help">Select or paste up to 10 exact variable IDs from this account. No wildcards or secret values.</p>
        <label>Permission action
          <select value={command} disabled={busy} onChange={(event) => {
            clearReview(); setCommand(event.target.value === 'secret-deny' ? 'secret-deny' : 'secret-permit');
          }}>
            <option value="secret-permit" disabled={!canPermit}>Grant</option>
            <option value="secret-deny" disabled={!canDeny}>Revoke explicit grants</option>
          </select>
        </label>
        <label>Bulk role
          <select value={manualRole ? 'manual' : role} disabled={busy || inventoryState === 'loading'}
            onChange={(event) => {
              clearReview(); setManualRole(event.target.value === 'manual');
              setRole(event.target.value === 'manual' ? 'group:' : event.target.value);
            }}>
            <option value="">Choose a role</option>
            <RoleOptions inventory={inventory} kinds={GRANTEE_KINDS} selected={manualRole ? '' : role} />
            <option value="manual">Enter another role…</option>
          </select>
        </label>
        {manualRole && <>
          <label>Role kind<select value={roleKind} disabled={busy} onChange={(event) => {
            clearReview(); setRole(event.target.value + ':' + roleID);
          }}>{GRANTEE_KINDS.map((kind) => <option key={kind} value={kind}>{kind}</option>)}</select></label>
          <label>Role ID<input value={roleID} maxLength={2048} spellCheck={false} disabled={busy} required
            onChange={(event) => { clearReview(); setRole(roleKind + ':' + event.target.value); }} /></label>
        </>}
        <label>Bulk privilege
          <select value={privilege} disabled={busy} onChange={(event) => {
            clearReview(); setPrivilege(event.target.value as Privilege);
          }}>{PRIVILEGES.map((value) => <option key={value} value={value}>{PRIVILEGE_LABELS.get(value)}</option>)}</select>
        </label>
        <p>Grant adds access. Revoke removes only the matching explicit grant from its original policy;
          ownership and inherited access may still apply. Changes are sequential, not atomic.</p>
        <button type="submit" disabled={!available || !actionAvailable || !validRole || !variables || busy}>Review bulk changes</button>
      </form>
      {remaining && <button type="button" className="secondary-button" disabled={busy || !available || !actionAvailable}
        onClick={() => void reviewRemaining()}>Review remaining changes</button>}
      {review && <section className="mutation-approval" aria-label="Bulk permission review">
        <h4 ref={heading} tabIndex={-1}>{review.changes.length} policy changes across {review.count} selected variables</h4>
        {review.skipped.length > 0 && <p>No matching change needed at review: {review.skipped.join(', ')}</p>}
        {review.changes.map((change) => <div key={change.variable + '\n' + change.branch}>
          <p><strong>{change.commandId === 'secret-permit' ? 'Grant' : 'Revoke'} {change.privilege}</strong> on
            {' '}<code>{change.variable}</code> for <code>{change.role}</code> in policy <code>{change.branch}</code>.</p>
          <pre className="mutation-stdin">{change.preview.stdin}</pre>
        </div>)}
        {review.changes.length > 0 && <>
          {review.changes[0].preview.context?.fields.map((field) =>
            <p key={field.label}><strong>{field.label}:</strong> {field.value}</p>)}
          <p>Review each policy above. Approvals expire quickly; if a change fails or cannot be verified,
            later changes will not run. If approval expires before a write, review only the remaining
            changes and confirm again. Successful earlier changes are not rolled back.</p>
          <label>Type <code>APPLY {review.changes.length}</code> to confirm these exact changes
            <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} disabled={busy}
              maxLength={16} autoComplete="off" spellCheck={false} />
          </label>
          <button type="button" disabled={busy || !available || !actionAvailable || confirmation !== 'APPLY ' + review.changes.length}
            onClick={() => void apply()}>Apply bulk permissions</button>
        </>}
      </section>}
      <WorkingStatus id={ANCHOR} active={stage !== '' || bulkPending} title={stage || 'Applying bulk Conjur permissions…'}
        mutation={bulkPending} track={!bulkPending} />
      {results.length > 0 && <section aria-label="Bulk permission results">
        <h4>Last batch results</h4>
        <div className="conjur-permissions-table" role="region" aria-label="Batch result table" tabIndex={0}>
          <table><thead><tr><th scope="col">Variable</th><th scope="col">Policy</th><th scope="col">Reviewed change</th><th scope="col">Outcome</th></tr></thead>
            <tbody>{results.map((item) => <tr key={item.variable + '\n' + item.branch}><td><code>{item.variable}</code></td>
              <td><code>{item.branch}</code></td><td>{item.commandId === 'secret-permit' ? 'Grant' : 'Revoke'} {item.privilege} — <code>{item.role}</code></td><td>{item.state}{item.runId && <> — Run <code>{item.runId}</code></>}</td></tr>)}</tbody>
          </table>
        </div>
        {onOpenRuns && <button type="button" className="secondary-button" onClick={onOpenRuns}>Open Execution History</button>}
      </section>}
      {error && <p role="alert">{error}</p>}
    </div>}
  </section>;
}

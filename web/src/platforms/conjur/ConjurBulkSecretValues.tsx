import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createRun, previewRun, type RunPreview } from '../../api/runs';
import type { Task } from '../../api/tasks';
import { useMutationActivity, useMutationPending } from '../../OperationActivity';
import { ExecutionContext } from '../../OperationResult';
import { SecretValueControl } from '../../taskForm';
import { WorkingStatus } from '../../WorkingStatus';
import {
  approvalsFresh, completedRun, InventoryStatus, matchingPlans, PACK, successful, supportedTask, TOOL,
  useConjurInventory, variableExists,
} from './conjurRuns';

const COMMAND = 'secret-set-value';
const KINDS = ['variable'] as const;
// Keep a batch below the run manager's 64 outstanding approvals.
const LIMIT = 50;
export const BULK_SECRET_VALUES_ACTIVITY = 'conjur-bulk-secret-values-progress';

interface Result {
  id: string;
  state: 'Not started' | 'Applying' | 'Updated' | 'Unconfirmed';
  runId?: string;
}

export function ConjurBulkSecretValues({ tasks, csrfToken, account, endpoint, onOpenRuns }: {
  tasks: Task[]; csrfToken: string; account?: string; endpoint?: string; onOpenRuns?: () => void;
}) {
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [secret, setSecret] = useState('');
  const [plans, setPlans] = useState<RunPreview[]>([]);
  const [confirmation, setConfirmation] = useState('');
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [results, setResults] = useState<Result[]>([]);
  const busyRef = useRef(false);
  const alive = useRef(true);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const beginMutation = useMutationActivity();
  const pending = useMutationPending(BULK_SECRET_VALUES_ACTIVITY);
  const busy = stage !== '' || pending;
  const available = Boolean(account && endpoint) &&
    supportedTask(tasks, COMMAND, 'change', { 'variable-id': 'string', value: 'secret' }) &&
    supportedTask(tasks, 'resource-exists', 'read', { 'resource-id': 'string' }) &&
    tasks.some((task) => task.packId === PACK && task.toolId === TOOL && task.commandId === 'list-resources' && task.risk === 'read');
  const valueRules = tasks.find((task) => task.packId === PACK && task.toolId === TOOL && task.commandId === COMMAND)
    ?.inputs.find((input) => input.id === 'value')?.validation;
  const { inventory, state, load } = useConjurInventory(csrfToken, available && open ? account : undefined, tasks, KINDS);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => { if (open) void load(); }, [open, load]);
  useEffect(() => { if (plans.length) reviewHeading.current?.focus(); }, [plans]);

  function clearReview() {
    setPlans([]);
    setConfirmation('');
    setError('');
  }

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!available || !account || busy || busyRef.current || selected.length < 2 || !event.currentTarget.reportValidity()) return;
    busyRef.current = true;
    clearReview();
    setStage('Checking selected Conjur variables…');
    let problem = 'A selected variable could not be verified. No writes were sent.';
    try {
      for (const id of selected) {
        problem = 'Could not verify ' + id + ' in the displayed account. No writes were sent.';
        if (!await variableExists(csrfToken, id, account)) throw new Error('Variable not confirmed');
        if (!alive.current) return;
      }

      setStage('Preparing exact Conjur approvals…');
      const next: RunPreview[] = [];
      for (const id of selected) {
        const target = account + ':variable:' + id;
        problem = 'Could not prepare a matching approval for ' + id + '. No writes were sent.';
        const plan = await previewRun(csrfToken, {
          packId: PACK, commandId: COMMAND, values: { 'variable-id': target, value: secret },
        });
        if (!alive.current) return;
        if (plan.packId !== PACK || plan.toolId !== TOOL || plan.commandId !== COMMAND || plan.stdin !== undefined ||
            plan.impact?.target !== target || plan.impact.scope !== 'single' ||
            next.some((entry) => entry.approval?.id === plan.approval?.id) ||
            !matchingPlans([...next, plan], account, endpoint)) throw new Error('Approval not confirmed');
        next.push(plan);
      }
      problem = 'Approvals are too close to expiry. Review again or select fewer variables. No writes were sent.';
      if (!approvalsFresh(next)) throw new Error('Approvals are stale');
      setPlans(next);
    } catch {
      if (alive.current) setError(problem);
    } finally {
      busyRef.current = false;
      if (alive.current) setStage('');
    }
  }

  async function apply() {
    if (!available || busy || busyRef.current || plans.length < 2 || confirmation !== 'APPLY ' + plans.length) return;
    busyRef.current = true;
    clearReview();
    setSecret('');
    setResults(selected.map((id) => ({ id, state: 'Not started' })));
    const finish = beginMutation('Updating selected Conjur secret values…', BULK_SECRET_VALUES_ACTIVITY);
    const update = (index: number, state: Result['state'], runId?: string) => {
      if (alive.current) setResults((previous) => previous.map((item, i) => i === index ? { ...item, state, runId } : item));
    };
    try {
      for (const [index, plan] of plans.entries()) {
        if (!alive.current) return;
        const approval = plan.approval!;
        // The server consumes each approval when the corresponding write starts.
        if (!(Date.parse(approval.expiresAt) > Date.now() + 5_000)) {
          setError('Batch stopped because an approval was no longer fresh. Remove completed variables before reviewing the remaining targets. If just one remains, use Update value.');
          return;
        }
        setStage('Updating variable ' + (index + 1) + ' of ' + plans.length + '…');
        update(index, 'Applying');
        let runId: string | undefined;
        try {
          const accepted = await createRun(csrfToken, {
            packId: PACK, commandId: COMMAND, values: { 'variable-id': plan.impact!.target, value: secret },
            approval: { id: approval.id },
          });
          runId = accepted.runId;
          if (!successful(await completedRun(accepted), COMMAND)) throw new Error('Write not confirmed');
          update(index, 'Updated', runId);
        } catch {
          update(index, 'Unconfirmed', runId);
          if (alive.current) setError('Batch stopped on an unconfirmed write. Check Execution History and the target before retrying. No automatic retry or rollback was attempted.');
          return;
        }
      }
    } finally {
      finish();
      busyRef.current = false;
      if (alive.current) setStage('');
    }
  }

  return <section className="conjur-create-secret" aria-label="Bulk Conjur secret value update">
    <button type="button" className="conjur-action conjur-action--change" aria-expanded={open} disabled={!available || busy}
      onClick={() => {
        if (open) { clearReview(); setSecret(''); setSearch(''); }
        setOpen(!open);
      }}>
      <span className="conjur-action-text"><strong>Bulk update secret values</strong>
        <span>Store the same new value in multiple Conjur variables.</span></span>
      <span className="task-risk-badge task-risk-badge--change">Approval required</span>
    </button>
    {open && <div className="conjur-create-form conjur-permissions-form conjur-bulk-secret-values">
      <ExecutionContext fields={[{ label: 'Account', value: account ?? 'Unavailable' }, { label: 'Backend', value: endpoint ?? 'Unavailable' }]} />
      <p>This creates a new version of each selected variable in Conjur. It does not update the credential in its source system.</p>
      <InventoryStatus state={state} disabled={busy} onRetry={() => void load(search)} />
      <form autoComplete="off" onSubmit={(event) => { event.preventDefault(); if (!busy) void load(search); }}>
        <label className="field">Search variable IDs
          <input type="search" value={search} maxLength={512} disabled={busy} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <button type="submit" className="secondary-button" disabled={busy || state === 'loading'}>Search Conjur</button>
      </form>
      <form autoComplete="off" onSubmit={(event) => void review(event)}>
        <fieldset disabled={busy}>
          <label>Add a variable
            <select value="" disabled={state === 'loading' || selected.length >= LIMIT} onChange={(event) => {
              const id = event.target.value;
              if (!id || selected.includes(id)) return;
              clearReview(); setSelected([...selected, id]);
            }}>
              <option value="">Choose a variable…</option>
              {(inventory?.variable ?? []).filter((id) => !selected.includes(id)).map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
          </label>
          <p className="field-help">Select 2–{LIMIT} variables. Selections stay in the batch when you search again. The dropdown shows up to 500 matches.</p>
          <p>{selected.length} selected</p>
          {selected.length > 0 && <ul aria-label="Selected variables">{selected.map((id) => <li key={id}>
            <code>{id}</code>{' '}
            <button type="button" className="secondary-button" aria-label={'Remove ' + id}
              onClick={() => { clearReview(); setSelected(selected.filter((item) => item !== id)); }}>Remove</button>
          </li>)}</ul>}
          <SecretValueControl id={fieldId} label="New shared secret value" value={secret} required
            minLength={valueRules?.minLength} maxLength={valueRules?.maxLength}
            onChange={(value) => { clearReview(); setSecret(value); }} />
          <button type="submit" disabled={selected.length < 2}>Review bulk update</button>
        </fieldset>
      </form>
      {plans.length > 0 && <section className="mutation-approval" aria-label="Bulk secret value approval">
        <h4 ref={reviewHeading} tabIndex={-1}>Review {plans.length} variable updates</h4>
        <ExecutionContext fields={plans[0].context!.fields} />
        <ul>{plans.map((plan) => <li key={plan.approval!.id}>{plan.impact!.target}</li>)}</ul>
        <p>The secret is sent through stdin only and is not retained in run history. This batch is not atomic; it stops at the first unconfirmed write.</p>
        <label>Type <code>APPLY {plans.length}</code> to confirm
          <input aria-label="Bulk update confirmation" autoComplete="off" value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)} />
        </label>
        <button type="button" disabled={busy || confirmation !== 'APPLY ' + plans.length} onClick={() => void apply()}>
          Apply bulk update
        </button>
      </section>}
      <WorkingStatus id={BULK_SECRET_VALUES_ACTIVITY} active={busy} title={stage || 'Finishing the Conjur write…'} mutation={pending} track={!pending} />
      {error && <p role="alert">{error}</p>}
      {results.length > 0 && <section aria-label="Bulk secret value results">
        <h4>Bulk update results</h4>
        <p>{results.filter((result) => result.state === 'Updated').length} of {results.length} writes completed.</p>
        <ul>{results.map(({ id, state, runId }) => <li key={id}><code>{id}</code>: {state}{runId && <> · Run <code>{runId}</code></>}</li>)}</ul>
        {onOpenRuns && <button type="button" className="secondary-button" onClick={onOpenRuns}>Open Execution History</button>}
      </section>}
    </div>}
  </section>;
}

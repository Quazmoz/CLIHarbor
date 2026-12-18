import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ConjurTaskPanel } from './ConjurTaskPanel';
import { ConjurBulkSecretValues } from './ConjurBulkSecretValues';
import { createRun, previewRun, type RunSnapshot } from '../../api/runs';
import type { Task, TaskInput } from '../../api/tasks';
import { clientError } from '../../api/errors';
import { OperationActivityProvider } from '../../OperationActivity';

vi.mock('../../api/runs', async (original) => ({ ...(await original<typeof import('../../api/runs')>()), createRun: vi.fn(), previewRun: vi.fn() }));
const PACK = 'cyberark-conjur-v9';
const input = (id: string, type: TaskInput['type'] = 'string'): TaskInput => ({ id, type, label: id, required: type !== 'boolean', validation: { maxLength: 2048 } });
const task = (commandId: string, risk: Task['risk'], inputs: TaskInput[]): Task => ({ packId: PACK, packName: 'Conjur', toolId: 'conjur', commandId, risk, name: commandId, requiresAuth: true, inputs,
  ...(risk === 'read' ? {} : { impact: { targetInput: inputs.some((input) => input.id === 'variable-id') ? 'variable-id' : 'group-name', targetLabel: 'Target', effect: 'Change selected target', scope: 'single' as const } }) });
const set = task('secret-set-value', 'change', [input('variable-id'), input('value', 'secret')]);
const remove = task('secret-delete', 'destructive', [input('policy-branch'), input('variable-id'), input('dry-run', 'boolean')]);
const inventory = task('list-resources', 'read', []);
const exists = task('resource-exists', 'read', [input('resource-id')]);
const tasks = [set, remove, inventory, exists];
const run = (commandId: string, value: unknown = 'Value added'): RunSnapshot => ({
  packId: PACK, toolId: 'conjur', commandId, runId: 'a'.repeat(32), status: 'exited', exitCode: 0,
  ...(commandId === 'resource-exists' ? { structured: { status: 'available' as const, renderer: 'cards' as const,
    fields: [{ key: 'exists', label: 'Exists', type: 'boolean' as const, present: true, value: String((value as { exists: boolean }).exists) }] } } : {}),
  events: [{ sequence: 1, type: 'stdout.chunk', timestamp: '', dataBase64: btoa(typeof value === 'string' ? value : JSON.stringify(value)) }],
});
const props = { tasks, csrfToken: 'csrf', account: 'dev', endpoint: 'https://example.test' };

beforeEach(() => {
  vi.mocked(createRun).mockImplementation(async (_, request) => request.commandId === 'list-resources'
    ? run(request.commandId, request.values.kind === 'variable' ? ['dev:variable:apps/db/password'] : request.values.kind === 'policy' ? ['dev:policy:apps'] : request.values.kind === 'group' ? ['dev:group:operators'] : [])
    : run(request.commandId, request.commandId === 'resource-exists' ? { exists: true } : 'Value added'));
  vi.mocked(previewRun).mockImplementation(async (_, request) => ({
    packId: PACK, toolId: 'conjur', commandId: request.commandId, executableName: 'conjur', args: ['policy', 'update'],
    risk: request.commandId === 'secret-delete' ? 'destructive' : 'change',
    impact: { target: String(request.values['variable-id'] ?? request.values['group-name']), targetLabel: 'Variable', effect: 'Change selected target', scope: 'single' },
    context: { fields: [{ label: 'Account', value: 'dev' }, { label: 'Endpoint', value: 'https://example.test' }] },
    approval: { id: 'b'.repeat(32), expiresAt: '2099-01-01T00:00:00Z', mode: request.commandId === 'secret-delete' ? 'typed' : 'explicit',
      ...(request.commandId === 'secret-delete' ? { requiredText: 'DELETE apps/db/password' } : {}) },
  }));
});
afterEach(() => vi.resetAllMocks());

async function selectVariable() {
  const select = screen.getByRole('combobox', { name: 'variable-id' });
  await within(select).findByRole('option', { name: 'apps/db/password' });
  fireEvent.change(select, { target: { value: 'value:apps/db/password' } });
}

async function prepareBulk(ids: string[]) {
  vi.mocked(createRun).mockResolvedValueOnce(run('list-resources', ids.slice(0, 1).map((id) => 'dev:variable:' + id)));
  render(<ConjurBulkSecretValues {...props} />);
  fireEvent.click(screen.getByRole('button', { name: /Bulk update secret values/ }));
  const dropdown = screen.getByRole('combobox', { name: 'Add a variable' });
  await within(dropdown).findByRole('option', { name: ids[0] });
  fireEvent.change(dropdown, { target: { value: ids[0] } });

  vi.mocked(createRun).mockResolvedValueOnce(run('list-resources', ids.slice(1).map((id) => 'dev:variable:' + id)));
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search variable IDs' }), { target: { value: 'another match' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search Conjur' }));
  await within(dropdown).findByRole('option', { name: ids[1] });
  for (const id of ids.slice(1)) fireEvent.change(dropdown, { target: { value: id } });

  const secret = screen.getByLabelText('New shared secret value');
  fireEvent.change(secret, { target: { value: 'bulk-secret-fixture' } });
  const original = vi.mocked(previewRun).getMockImplementation()!;
  let index = 0;
  vi.mocked(previewRun).mockImplementation(async (token, request) => {
    const plan = await original(token, request);
    return { ...plan, approval: { ...plan.approval!, id: (++index).toString(16).padStart(32, '0') } };
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review bulk update' }));
  const approval = await screen.findByRole('region', { name: 'Bulk secret value approval' });
  expect(approval).toHaveTextContent('Review ' + ids.length + ' variable updates');
  for (const id of ids) expect(within(approval).getByText('dev:variable:' + id)).toBeInTheDocument();
  expect(approval).not.toHaveTextContent('bulk-secret-fixture');
  expect(vi.mocked(createRun).mock.calls.filter(([, request]) => request.commandId === 'secret-set-value')).toHaveLength(0);
  const apply = within(approval).getByRole('button', { name: 'Apply bulk update' });
  expect(apply).toBeDisabled();
  fireEvent.change(within(approval).getByLabelText('Bulk update confirmation'), { target: { value: 'APPLY ' + ids.length } });
  return { apply, secret };
}

test('bulk update preserves selections across searches and writes the same value to 33 exact targets', async () => {
  const ids = Array.from({ length: 33 }, (_, index) => 'apps/Team-' + (index + 1) + '.client_secret');
  const { apply, secret } = await prepareBulk(ids);
  let finish!: (value: RunSnapshot) => void;
  vi.mocked(createRun).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  fireEvent.click(apply);
  fireEvent.click(apply);
  expect(secret).toHaveValue('');
  const writes = () => vi.mocked(createRun).mock.calls.flatMap(([, request]) => request.commandId === 'secret-set-value' ? [request] : []);
  expect(writes()).toHaveLength(1);
  await act(async () => finish(run('secret-set-value')));
  expect(await screen.findByText('33 of 33 writes completed.')).toBeInTheDocument();
  expect(writes()).toEqual(ids.map((id, index) => ({
    packId: PACK, commandId: 'secret-set-value',
    values: { 'variable-id': 'dev:variable:' + id, value: 'bulk-secret-fixture' },
    approval: { id: (index + 1).toString(16).padStart(32, '0') },
  })));
});

test('bulk update stops after an unconfirmed write without leaking the value or retrying', async () => {
  const { apply, secret } = await prepareBulk(['apps/first', 'apps/second', 'apps/third']);
  vi.mocked(createRun).mockResolvedValueOnce(run('secret-set-value'))
    .mockRejectedValueOnce(new Error('bulk-secret-fixture'));
  fireEvent.click(apply);
  expect(await screen.findByRole('alert')).toHaveTextContent('Batch stopped on an unconfirmed write');
  const results = screen.getByRole('region', { name: 'Bulk secret value results' });
  expect(results).toHaveTextContent('1 of 3 writes completed.');
  expect(results).toHaveTextContent('apps/second: Unconfirmed');
  expect(results).toHaveTextContent('apps/third: Not started');
  expect(document.body).not.toHaveTextContent('bulk-secret-fixture');
  expect(secret).toHaveValue('');
  expect(vi.mocked(createRun).mock.calls.filter(([, request]) => request.commandId === 'secret-set-value')).toHaveLength(2);
});

test('searches Conjur beyond the initial options without submitting the action or its secret', async () => {
  render(<ConjurTaskPanel {...props} task={set} />);
  await selectVariable();
  fireEvent.change(screen.getByLabelText(/^value/), { target: { value: 'search-must-not-send-this' } });
  const search = screen.getByRole('searchbox', { name: 'Search dropdown IDs' });
  fireEvent.change(search, { target: { value: 'unlisted' } });
  expect(createRun).toHaveBeenCalledTimes(1);
  vi.mocked(createRun).mockResolvedValueOnce(run('list-resources', ['dev:variable:apps/unlisted/password']));
  fireEvent.submit(search.closest('form')!);
  const select = screen.getByRole('combobox', { name: 'variable-id' });
  await within(select).findByRole('option', { name: 'apps/unlisted/password' });
  expect(vi.mocked(createRun).mock.calls.at(-1)?.[1]).toEqual({
    packId: PACK, commandId: 'list-resources', values: { kind: 'variable', search: 'unlisted', limit: '100' },
  });
  expect(previewRun).not.toHaveBeenCalled();
  fireEvent.change(select, { target: { value: 'value:apps/unlisted/password' } });
  expect(select).toHaveValue('value:apps/unlisted/password');
  fireEvent.change(search, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search Conjur' }));
  await within(select).findByRole('option', { name: 'apps/db/password' });
  expect(vi.mocked(createRun).mock.calls.at(-1)?.[1].values).toEqual({ kind: 'variable', limit: '100' });
  expect(screen.getByRole('textbox', { name: 'variable-id — enter ID' })).toHaveValue('apps/unlisted/password');
  expect(previewRun).not.toHaveBeenCalled();
});

test('a failed existence check blocks update review even for a listed variable', async () => {
  render(<ConjurTaskPanel {...props} task={set} />);
  await selectVariable();
  fireEvent.change(screen.getByLabelText(/^value/), { target: { value: 'fixture-value' } });
  vi.mocked(createRun).mockResolvedValueOnce({ ...run('resource-exists', { exists: true }), exitCode: 1 });
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('read-only existence check failed; no changes were sent');
  expect(previewRun).not.toHaveBeenCalled();
  expect(vi.mocked(createRun).mock.calls.map(([, request]) => request.commandId)).toEqual(['list-resources', 'resource-exists']);
});

test('offers manual variable entry before inventory and reviews the entered ID', async () => {
  render(<ConjurTaskPanel {...props} task={set} />);
  const select = screen.getByRole('combobox', { name: 'variable-id' });
  await within(select).findByRole('option', { name: 'apps/db/password' });
  expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Choose an option', 'Enter another ID…', 'apps/db/password',
  ]);
  fireEvent.change(select, { target: { value: 'manual' } });
  const manual = screen.getByRole('textbox', { name: 'variable-id — enter ID' });
  expect(manual).toHaveFocus();
  fireEvent.change(manual, { target: { value: 'apps/db/unlisted' } });
  fireEvent.change(screen.getByLabelText(/^value/), { target: { value: 'fixture-value' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  await screen.findByRole('region', { name: 'Conjur action approval' });
  expect(vi.mocked(previewRun).mock.calls.at(-1)?.[1]).toMatchObject({
    commandId: 'secret-set-value', values: { 'variable-id': 'apps/db/unlisted', value: 'fixture-value' },
  });
});

test('updates a selected secret with bound approval, clears its value during the request, and guards duplicate submits', async () => {
  render(<ConjurTaskPanel {...props} task={set} />);
  await selectVariable();
  const secret = screen.getByLabelText(/^value/);
  fireEvent.change(secret, { target: { value: 'write-only-fixture-sentinel' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  await screen.findByRole('region', { name: 'Conjur action approval' });
  expect(screen.queryByText('write-only-fixture-sentinel')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: /I approve this exact action/ }));
  let finish!: (value: RunSnapshot) => void;
  vi.mocked(createRun).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const apply = screen.getByRole('button', { name: 'Approve and run' });
  fireEvent.click(apply); fireEvent.click(apply);
  expect(secret).toHaveValue('');
  expect(vi.mocked(createRun).mock.calls.filter(([, request]) => request.commandId === 'secret-set-value')).toHaveLength(1);
  expect(vi.mocked(createRun).mock.calls.at(-1)?.[1]).toMatchObject({ values: { 'variable-id': 'apps/db/password', value: 'write-only-fixture-sentinel' }, approval: { id: 'b'.repeat(32) } });
  await act(async () => finish(run('secret-set-value')));
  expect(await screen.findByText(/secret-set-value completed/)).toBeInTheDocument();
  expect(screen.queryByText('write-only-fixture-sentinel')).not.toBeInTheDocument();
});

test('updates a secret with the exact multiline value and clears it after approval', async () => {
  render(<ConjurTaskPanel {...props} task={set} />);
  await selectVariable();
  fireEvent.click(screen.getByRole('checkbox', { name: /Multi-line value/ }));
  const secret = screen.getByLabelText(/^value/);
  const chain = '-----BEGIN CERTIFICATE-----\nQ0VSVA==\n-----END CERTIFICATE-----\n';
  expect(secret.tagName).toBe('TEXTAREA');
  fireEvent.change(secret, { target: { value: chain } });
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  await screen.findByRole('region', { name: 'Conjur action approval' });
  expect(vi.mocked(previewRun).mock.calls.at(-1)?.[1]).toMatchObject({
    commandId: 'secret-set-value', values: { 'variable-id': 'apps/db/password', value: chain },
  });
  expect(screen.queryByText(chain)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: /I approve this exact action/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Approve and run' }));
  await screen.findByText(/secret-set-value completed/);
  expect(vi.mocked(createRun).mock.calls.at(-1)?.[1]).toMatchObject({
    commandId: 'secret-set-value', values: { 'variable-id': 'apps/db/password', value: chain },
  });
  expect(secret).toHaveValue('');
});

test('refuses an oversized update without truncating or previewing it', async () => {
  render(<ConjurTaskPanel {...props} task={set} />);
  await selectVariable();
  fireEvent.click(screen.getByRole('checkbox', { name: /Multi-line value/ }));
  const secret = screen.getByLabelText(/^value/);
  fireEvent.change(secret, { target: { value: 'A'.repeat(2049) } });
  expect(secret).toHaveValue('A'.repeat(2049));
  expect(secret).toBeInvalid();
  expect(screen.getByRole('alert')).toHaveTextContent(/2048/);
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  expect(previewRun).not.toHaveBeenCalled();
  fireEvent.change(secret, { target: { value: 'A'.repeat(2048) } });
  expect(secret).toBeValid();
});

test('requires exact typed confirmation for deletion and consumes approval before execution', async () => {
  render(<ConjurTaskPanel {...props} task={remove} />);
  await selectVariable();
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  const typed = await screen.findByRole('textbox', { name: 'Typed confirmation' });
  fireEvent.click(screen.getByRole('checkbox', { name: /I approve this exact action/ }));
  fireEvent.change(typed, { target: { value: 'wrong target' } });
  expect(screen.getByRole('button', { name: 'Approve and run' })).toBeDisabled();
  fireEvent.change(typed, { target: { value: 'DELETE apps/db/password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Approve and run' }));
  await screen.findByText(/secret-delete completed/);
  expect(vi.mocked(createRun).mock.calls.at(-1)?.[1]).toMatchObject({ commandId: 'secret-delete', approval: { confirmation: 'DELETE apps/db/password' } });
  expect(screen.queryByRole('button', { name: 'Approve and run' })).not.toBeInTheDocument();
});

test('invalidates approval after edits and refuses a mismatched backend context', async () => {
  render(<ConjurTaskPanel {...props} task={set} />);
  await selectVariable();
  fireEvent.change(screen.getByLabelText(/^value/), { target: { value: 'test-value' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  await screen.findByRole('region', { name: 'Conjur action approval' });
  fireEvent.change(screen.getByLabelText(/^value/), { target: { value: 'changed-value' } });
  expect(screen.queryByRole('region', { name: 'Conjur action approval' })).not.toBeInTheDocument();
  vi.mocked(previewRun).mockResolvedValueOnce({ packId: PACK, toolId: 'conjur', commandId: set.commandId, executableName: 'conjur', args: [], risk: 'change', context: { fields: [{ label: 'Account', value: 'other' }] } });
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('matching approved plan');
  expect(vi.mocked(createRun).mock.calls.some(([, request]) => request.commandId === set.commandId)).toBe(false);
});

test('provides role multi-selection for LDAP mapping and keeps its exact selected roles in review', async () => {
  const ldap = task('ldap-group-create', 'change', [input('group-name'), input('roles'), input('service-id')]);
  render(<ConjurTaskPanel {...props} task={ldap} />);
  const roles = screen.getByRole('listbox', { name: /Conjur roles — select one or more/ });
  const option = await within(roles).findByRole('option', { name: 'dev:group:operators' }) as HTMLOptionElement;
  option.selected = true; fireEvent.change(roles);
  fireEvent.change(screen.getByRole('textbox', { name: 'group-name' }), { target: { value: 'LDAP operators' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'service-id' }), { target: { value: 'directory' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  await screen.findByRole('region', { name: 'Conjur action approval' });
  expect(vi.mocked(previewRun).mock.calls.at(-1)?.[1].values).toMatchObject({ roles: 'dev:group:operators', 'service-id': 'directory' });
});

test('an unconfirmed start consumes the UI approval and never automatically resubmits a secret value', async () => {
  render(<ConjurTaskPanel {...props} task={set} />);
  await selectVariable();
  fireEvent.change(screen.getByLabelText(/^value/), { target: { value: 'unconfirmed-fixture-value' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  await screen.findByRole('region', { name: 'Conjur action approval' });
  vi.mocked(createRun).mockRejectedValueOnce(clientError('run_start_unknown'));
  fireEvent.click(screen.getByRole('checkbox', { name: /I approve this exact action/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Approve and run' }));
  await screen.findByRole('heading', { name: /Conjur action is unconfirmed/ });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Review action' })).toBeEnabled());
  expect(screen.getByLabelText(/^value/)).toHaveValue('');
  expect(screen.queryByRole('button', { name: 'Approve and run' })).not.toBeInTheDocument();
  expect(vi.mocked(createRun).mock.calls.filter(([, request]) => request.commandId === set.commandId)).toHaveLength(1);
});

test('read query results keep hostile-looking output inert in the Conjur workspace', async () => {
  const read = task('whoami', 'read', []);
  vi.mocked(createRun).mockResolvedValueOnce(run('whoami', '<img id="conjur-task-pwn" onerror=alert(1)>'));
  render(<ConjurTaskPanel {...props} task={read} />);
  fireEvent.click(screen.getByRole('button', { name: 'Run query' }));
  expect(await screen.findByText('<img id="conjur-task-pwn" onerror=alert(1)>')).toBeInTheDocument();
  expect(document.querySelector('#conjur-task-pwn')).toBeNull();
  expect(vi.mocked(previewRun)).not.toHaveBeenCalled();
});

test.each([set, remove])('$commandId refuses raw existence output rejected by the reviewed parser', async (task) => {
  render(<ConjurTaskPanel {...props} task={task} />);
  await selectVariable();
  if (task === set) fireEvent.change(screen.getByLabelText(/^value/), { target: { value: 'fixture-value' } });
  vi.mocked(createRun).mockResolvedValueOnce({ ...run('resource-exists', '{"exists":false,"exists":true}'),
    structured: { status: 'invalid', renderer: 'cards', error: 'duplicate_key' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('unrecognized existence result');
  expect(vi.mocked(previewRun)).not.toHaveBeenCalled();
  expect(vi.mocked(createRun).mock.calls.some(([, request]) => request.commandId === task.commandId)).toBe(false);
});

test.each([set, remove])('$commandId refuses an authoritative absent-variable result', async (task) => {
  render(<ConjurTaskPanel {...props} task={task} />);
  await selectVariable();
  if (task === set) fireEvent.change(screen.getByLabelText(/^value/), { target: { value: 'fixture-value' } });
  vi.mocked(createRun).mockResolvedValueOnce(run('resource-exists', { exists: false }));
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('did not confirm that this variable exists');
  expect(vi.mocked(previewRun)).not.toHaveBeenCalled();
});

test('an accepted mutation keeps a remounted Conjur action locked until its original request settles', async () => {
  const view = render(<OperationActivityProvider><ConjurTaskPanel {...props} task={set} /></OperationActivityProvider>);
  await selectVariable();
  fireEvent.change(screen.getByLabelText(/^value/), { target: { value: 'fixture-value' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  await screen.findByRole('region', { name: 'Conjur action approval' });
  let finish!: (value: RunSnapshot) => void;
  vi.mocked(createRun).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  fireEvent.click(screen.getByRole('checkbox', { name: /I approve this exact action/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Approve and run' }));
  view.rerender(<OperationActivityProvider>{null}</OperationActivityProvider>);
  view.rerender(<OperationActivityProvider><ConjurTaskPanel {...props} task={remove} /></OperationActivityProvider>);
  const review = screen.getByRole('button', { name: 'Review action' });
  expect(review).toBeDisabled();
  fireEvent.submit(review.closest('form')!);
  expect(vi.mocked(previewRun)).toHaveBeenCalledTimes(1);
  await act(async () => finish(run('secret-set-value')));
  await waitFor(() => expect(review).toBeEnabled());
  expect(vi.mocked(createRun).mock.calls.filter(([, request]) => request.commandId === set.commandId)).toHaveLength(1);
});

test('refuses approval for a different target even in the matching Conjur account and endpoint', async () => {
  render(<ConjurTaskPanel {...props} task={set} />);
  await selectVariable();
  fireEvent.change(screen.getByLabelText(/^value/), { target: { value: 'fixture-value' } });
  const original = vi.mocked(previewRun).getMockImplementation()!;
  vi.mocked(previewRun).mockImplementationOnce(async (...args) => ({ ...await original(...args),
    impact: { target: 'other/secret', targetLabel: 'Variable', effect: 'Change selected target', scope: 'single' } }));
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('matching approved plan');
  expect(screen.queryByRole('region', { name: 'Conjur action approval' })).not.toBeInTheDocument();
  expect(vi.mocked(createRun).mock.calls.some(([, request]) => request.commandId === set.commandId)).toBe(false);
});

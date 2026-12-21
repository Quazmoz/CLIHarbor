import { useState } from 'react';
import type { AppErrorDetail } from './api/errors';
import type { Task } from './api/tasks';
import type { ToolDiagnostic } from './api/tools';
import { describeToolReadiness } from './operatorLanguage';
import { PackAuthoringWizard } from './PackAuthoringWizard';
import { ToolIcon } from './ToolIcon';

// CLIHarbor already searches this user-owned Windows directory at startup.
const TERRAFORM_WINDOWS_USER_HOME = '%USERPROFILE%';
const TERRAFORM_WINDOWS_USER_BIN = '%USERPROFILE%\\bin';

const vendorSetup: Record<string, { url: string; instructions: string } | undefined> = {
  'cyberark-conjur-v9/conjur': {
    url: 'https://github.com/cyberark/conjur-cli-go/releases/tag/v9.3.1',
    instructions: 'Choose the official Windows or macOS executable for your architecture. On Windows, name it conjur.exe; on macOS, name it conjur. Put it in an approved location on PATH. Configure and sign in separately.',
  },
  'cyberark-idira-pam/idsec': {
    url: 'https://github.com/cyberark/idsec-cli-golang/releases/tag/v0.14.1',
    instructions: 'Choose the release archive for your operating system and architecture. Extract the executable and make it discoverable as idsec, or use the original idsec-windows.exe name on Windows. Configure and sign in separately.',
  },
  'kubectl-cli/kubectl': {
    url: 'https://kubernetes.io/docs/tasks/tools/',
    instructions: 'Follow the Windows, macOS, or Linux instructions. Choose a kubectl version within one minor release of your cluster. Cluster access still requires your kubeconfig.',
  },
  'github-cli/gh': {
    url: 'https://github.com/cli/cli#installation',
    instructions: 'Choose the GitHub CLI instructions for your operating system. Install gh first; GitHub sign-in is separate.',
  },
  'docker-cli/docker': {
    url: 'https://docs.docker.com/engine/install/',
    instructions: 'Follow the Docker Engine instructions for your Linux distribution, or use organization-approved Docker Desktop on Windows or macOS. The Docker CLI can be detected before an engine is running; Docker tasks still need access to a working engine.',
  },
  'helm-cli/helm': {
    url: 'https://helm.sh/docs/intro/install/',
    instructions: 'Choose the Helm release for your operating system and architecture and follow the Helm install instructions. Cluster access still requires your kubeconfig.',
  },
  'aws-cli/aws': {
    url: 'https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html',
    instructions: 'Choose the AWS CLI v2 instructions for your operating system and architecture. The official installer may require administrator approval. AWS profile or SSO setup is separate.',
  },
  'vault-cli/vault': {
    url: 'https://developer.hashicorp.com/vault/install',
    instructions: 'Choose the Vault CLI package or archive for your operating system and architecture. You do not need to run a local Vault server to use the CLI with an existing server.',
  },
};

interface ToolsPageProps {
  tools: ToolDiagnostic[];
  tasks: Task[];
  catalog?: boolean;
  installingKey: string | null;
  notice: { key: string; message: string; failure?: AppErrorDetail } | null;
  installRoots: Record<string, string>;
  tasksLocked: boolean;
  onInstall: (tool: ToolDiagnostic) => void;
  onInstallRoot: (key: string, value: string) => void;
  onOpenTasks: (key: string) => void;
  onOpenAuthentication: () => void;
  refreshingKey?: string | null;
  onRefresh?: (tool: ToolDiagnostic) => void;
}

export function ToolsPage({ tools, tasks, catalog = false, installingKey, notice, installRoots, tasksLocked,
  onInstall, onInstallRoot, onOpenTasks, onOpenAuthentication, refreshingKey = null, onRefresh }: ToolsPageProps) {
  const [query, setQuery] = useState('');
  const [terraformPathCopy, setTerraformPathCopy] = useState<'copied' | 'failed' | null>(null);
  const copyTerraformPath = async () => {
    try {
      await navigator.clipboard.writeText(TERRAFORM_WINDOWS_USER_HOME);
      setTerraformPathCopy('copied');
    } catch {
      setTerraformPathCopy('failed');
    }
  };
  const search = query.trim().toLocaleLowerCase();
  const visible = tools.filter((tool) => !catalog || `${tool.packName} ${tool.packId} ${tool.toolId}`.toLocaleLowerCase().includes(search));
  return (
    <section className="panel tool-diagnostics" aria-labelledby="tool-diagnostics-heading">
      <div className="tool-diagnostics-heading">
        <div>
          <p className="status-label">{catalog ? 'Supported CLIs' : 'Diagnostics'}</p>
          <h2 id="tool-diagnostics-heading">{catalog ? 'Add a CLI' : 'Tool readiness'}</h2>
        </div>
        <span className="summary-meta">{tools.filter((tool) => tool.status === 'ready').length}/{tools.length} ready</span>
      </div>
      {catalog && (
        <div className="cli-catalog-intro">
          <div className="catalog-paths" aria-label="Ways to add a CLI">
            <a href="#supported-cli-list">
              <strong>Install a supported CLI</strong>
              <span>Install a verified download or follow official setup instructions.</span>
            </a>
            <a href="#pack-authoring-heading">
              <strong>Create a custom CLI pack</strong>
              <span>Not listed? Draft a YAML pack for operator review.</span>
            </a>
          </div>
          <h3>Install a supported CLI</h3>
          <p>Choose a reviewed CLI. Where verified in-app installation is available, CLIHarbor can install it for your user. Other tools have guided manual setup.</p>
          <p>CLIHarbor-managed installs are for your user only. Vendor installers may require administrator approval. Sign-in and service configuration remain separate.</p>
          <label>Find a CLI<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search supported tools" /></label>
          <p role="status">{visible.length} supported {visible.length === 1 ? 'CLI' : 'CLIs'}</p>
        </div>
      )}
      <div id={catalog ? 'supported-cli-list' : undefined} className="diagnostics-body" aria-label="Configured CLI tool diagnostics">
        {visible.length === 0 ? (
          <p>{tools.length === 0 ? 'No tools are configured. Load a reviewed pack to add a CLI.' : 'No supported CLIs match your search.'}</p>
        ) : (
          <ul className={'tool-list' + (catalog ? ' cli-catalog-list' : '')}>
            {visible.map((tool) => {
              const key = tool.packId + '/' + tool.toolId;
              const view = describeToolReadiness(tool);
              const taskCount = tasks.filter((task) => task.packId === tool.packId && task.toolId === tool.toolId).length;
              const locationError = notice?.key === key && notice.failure?.field === 'installRoot' ? notice.failure : undefined;
              const manualSetup = tool.status === 'missing' && tool.install === undefined;
              const guide = manualSetup ? vendorSetup[key] : undefined;
              return (
                <li key={key}>
                  <div className="tool-summary">
                    <span className="tool-summary-title"><ToolIcon tool={tool} /><strong>{catalog ? tool.packName : view.heading}</strong></span>
                    <span className={'tool-status ' + (view.ready ? 'tool-status--ready' : 'tool-status--attention')}>{view.statusText}</span>
                  </div>
                  <p>{view.summary}</p>
                  <p className="tool-next-step"><strong>Next:</strong> {manualSetup && (guide || key === 'terraform-cli/terraform')
                    ? 'Follow the official setup below, then check installation here.'
                    : view.nextStep}</p>
                  {tool.status === 'ready' && (
                    <div className="tool-install-actions">
                      {taskCount > 0 && <button type="button" disabled={tasksLocked} onClick={() => onOpenTasks(key)}>Open {taskCount} {taskCount === 1 ? 'task' : 'tasks'}</button>}
                      {tool.requiresVendorSession && <button type="button" className="secondary-button" onClick={onOpenAuthentication}>Sign in to {tool.toolId}</button>}
                    </div>
                  )}
                  {tool.status === 'missing' && tool.install !== undefined && (
                    <div className="tool-install-controls" aria-busy={installingKey === key}>
                      <p>Verified download: v{tool.install.version}</p>
                      {tool.toolId === 'kubectl' && <p>Use a kubectl version within one minor release of your cluster.</p>}
                      {tool.install.customLocation && (
                        <label className="tool-install-location">
                          <span>Install base directory <span className="field-requirement">Optional</span></span>
                          <input type="text" value={installRoots[key] ?? ''} disabled={installingKey !== null}
                            placeholder="Leave blank for CLIHarbor's default user cache" autoComplete="off" spellCheck={false}
                            aria-invalid={locationError ? true : undefined} aria-describedby={locationError ? key + '-install-error' : undefined}
                            onChange={(event) => onInstallRoot(key, event.target.value)} />
                          <small>Custom locations must be absolute paths inside your user home directory.</small>
                          {locationError && <small id={key + '-install-error'}>{locationError.message}</small>}
                        </label>
                      )}
                      <div className="tool-install-actions">
                        <button type="button" disabled={tasksLocked || installingKey !== null || refreshingKey !== null} onClick={() => onInstall(tool)}>
                          {installingKey === key ? 'Installing and verifying…' : 'Install ' + tool.packName}
                        </button>
                        <span>Verified current-user install · no admin credentials</span>
                      </div>
                    </div>
                  )}
                  {key === 'terraform-cli/terraform' && manualSetup && (
                    <div className="tool-install-controls" aria-label="Set up Terraform">
                      <a className="secondary-button vendor-setup-link" href="https://developer.hashicorp.com/terraform/install"
                        target="_blank" rel="noopener noreferrer">Download Terraform from HashiCorp</a>
                      <p>Choose an organization-approved version{tool.versionConstraint ? ` (${tool.versionConstraint})` : ''}. On macOS or Linux, follow HashiCorp's instructions and make Terraform available on PATH or in <code>~/bin</code>.</p>
                      <p><strong>Windows: no administrator or PATH changes needed.</strong> CLIHarbor checks your user-owned <code>bin</code> folder automatically when it starts.</p>
                      <ol className="terraform-setup-steps">
                        <li>
                          <span>Get the Windows ZIP for your computer from the download page.</span>
                        </li>
                        <li>
                          <span>Open File Explorer and go to your existing Windows user folder. Create a folder named <code>bin</code> there if needed.</span>
                          <div className="tool-install-actions">
                            <code>{TERRAFORM_WINDOWS_USER_HOME}</code>
                            <button type="button" className="secondary-button" onClick={() => { void copyTerraformPath(); }}>Copy user folder</button>
                          </div>
                          <small role="status" aria-live="polite">{terraformPathCopy === 'copied'
                            ? 'Copied. Paste into the File Explorer address bar, then create the bin folder.'
                            : terraformPathCopy === 'failed'
                              ? 'Clipboard unavailable. You can select and copy the user folder shown above.'
                              : ''}</small>
                        </li>
                        <li>
                          <span>Extract the ZIP and put <code>terraform.exe</code> directly inside <code>bin</code>, not in a nested folder. The finished file location should be:</span>
                          <code>{`${TERRAFORM_WINDOWS_USER_BIN}\\terraform.exe`}</code>
                        </li>
                        <li>
                          <span>Use Check installation of terraform below to discover and verify this copy. Refreshing this page alone does not repeat discovery.</span>
                        </li>
                      </ol>
                      <details className="technical-details">
                        <summary>Already have Terraform elsewhere? Optional PATH setup</summary>
                        <p>If your approved installation is in another folder, you can add the <strong>folder containing terraform.exe</strong> to your <strong>User Path</strong> (not the system Path):</p>
                        <ol className="terraform-setup-steps">
                          <li>Search Windows Start for <strong>Edit environment variables for your account</strong>.</li>
                          <li>Under <strong>User variables</strong>, select <strong>Path → Edit → New</strong>. Enter the folder containing <code>terraform.exe</code>, not the executable itself.</li>
                          <li>Save the dialogs, open a <strong>new</strong> terminal, and relaunch CLIHarbor. Do this only if your organization's policies allow it.</li>
                        </ol>
                        <p>Alternatively, the CLIHarbor operator can start the backend with <code>--tool-path "terraform-cli/terraform=C:\path\to\terraform.exe"</code>. The browser cannot change which executable is trusted.</p>
                      </details>
                      <small>Manual official download only. In-app automatic Terraform installation is disabled until the executable's hash and size are independently qualified. CLIHarbor still verifies the discovered executable and version before enabling tasks.</small>
                    </div>
                  )}
                  {tool.packId === 'terraform-cli' && tool.status === 'incompatible' && (
                    <div className="tool-install-controls" role="status">
                      <p><strong>Terraform was found, but its version is not supported.</strong> {tool.version ? 'Detected: ' + tool.version + '. ' : ''}Required: {tool.versionConstraint ?? 'a version supported by your reviewed pack'}.</p>
                      <p>CLIHarbor prefers approved explicit or managed installations, then PATH matches, before its user-bin fallback. Placing another copy in <code>{TERRAFORM_WINDOWS_USER_BIN}</code> will not replace an already detected PATH executable. Ask your administrator to update the approved installation or start CLIHarbor with an approved backend <code>--tool-path</code> override.</p>
                    </div>
                  )}
                  {tool.packId === 'terraform-cli' && tool.status === 'invalid-override' && (
                    <p role="status">A configured backend <code>--tool-path</code> override takes precedence over automatic discovery. Correct or remove that override, then relaunch CLIHarbor. The browser cannot change it.</p>
                  )}
                  {guide && (
                    <div className="tool-install-controls">
                      <a className="secondary-button vendor-setup-link" href={guide.url} target="_blank" rel="noopener noreferrer">Official setup for {tool.packName}</a>
                      {key === 'docker-cli/docker' && <a className="secondary-button vendor-setup-link" href="https://docs.docker.com/desktop/"
                        target="_blank" rel="noopener noreferrer">Docker Desktop for Windows or macOS</a>}
                      <p>{guide.instructions}</p>
                      <small>Use an organization-approved installation{tool.versionConstraint ? ` that meets ${tool.versionConstraint}` : ''}.</small>
                    </div>
                  )}
                  {manualSetup && !guide && key !== 'terraform-cli/terraform' && (
                    <p>Follow the installation instructions from the operator who approved this pack, then check installation here.</p>
                  )}
                  {tool.status === 'missing' && onRefresh && <div className="tool-install-actions">
                    <button type="button" className="secondary-button" disabled={tasksLocked || installingKey !== null || refreshingKey !== null}
                      aria-busy={refreshingKey === key} onClick={() => onRefresh(tool)}>
                      {refreshingKey === key ? 'Checking installation…' : 'Check installation of ' + tool.toolId}
                    </button>
                    <small>Checks existing approved locations. PATH changes may still require a fresh terminal and relaunch.</small>
                  </div>}
                  {notice?.key === key && (
                    <div className={'tool-install-result' + (notice.failure ? ' tool-install-result--error' : '')} role={notice.failure ? 'alert' : 'status'}>
                      <p>{notice.message}</p>
                      {notice.failure?.remediation && <p>{notice.failure.remediation}</p>}
                    </div>
                  )}
                  <details className="technical-details tool-technical-details">
                    <summary>Technical details</summary>
                    <p>Pack: {tool.packName} ({tool.packId}) · Pack version: {tool.packVersion} · Tool ID: {tool.toolId}</p>
                    <p>Runtime status: {tool.status}{tool.version ? ' · Detected version: ' + tool.version : ''}{tool.versionConstraint ? ' · Required version: ' + tool.versionConstraint : ''}</p>
                    {tool.message && <p>Runtime detail: {tool.message}</p>}
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {catalog && <PackAuthoringWizard registeredPackIds={[...new Set(tools.map((tool) => tool.packId))]} />}
    </section>
  );
}

import React from 'react';
import {
  CheckCircleIcon,
  CubesIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
  FlagIcon,
  CogIcon,
  OutlinedBuildingIcon,
  CodeBranchIcon,
  LockIcon,
  CloudIcon,
  DesktopIcon
} from '@patternfly/react-icons';
import './review-execution-plan.css';

function StatusIcon({ tone }) {
  if (tone === 'success') {
    return <CheckCircleIcon className="ado-review-status-icon is-success" aria-hidden />;
  }
  if (tone === 'error') {
    return <ExclamationCircleIcon className="ado-review-status-icon is-error" aria-hidden />;
  }
  if (tone === 'warning') {
    return <ExclamationTriangleIcon className="ado-review-status-icon is-warning" aria-hidden />;
  }
  return null;
}

function KvRow({ label, value, href, tone, hint }) {
  const showIcon = tone === 'success' || tone === 'error' || tone === 'warning';
  return (
    <>
      <div className="ado-review-kv-label">{label}</div>
      <div className="ado-review-kv-value">
        <span className="ado-review-status">
          {showIcon ? <StatusIcon tone={tone} /> : null}
          <span>
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer" title={href}>
                {value}
              </a>
            ) : value}
            {hint ? <span className="ado-review-hint">{hint}</span> : null}
          </span>
        </span>
      </div>
    </>
  );
}

function Tile({ icon, title, children, testId, wide }) {
  return (
    <section
      className={`ado-review-tile${wide ? ' is-wide' : ''}`}
      data-testid={testId}
      aria-label={title}
    >
      <div className="ado-review-tile-head">
        <span className="ado-review-tile-head-icon" aria-hidden>{icon}</span>
        <span>{title}</span>
      </div>
      <div className="ado-review-tile-body">{children}</div>
    </section>
  );
}

function platformIcon(id) {
  if (id === 'openshift') return <CloudIcon />;
  if (id === 'rhel' || id === 'patching') return <DesktopIcon />;
  return <OutlinedBuildingIcon />;
}

/**
 * PatternFly-style Step 5 Bootstrap Execution Plan cards.
 * Presentation only — does not mutate form data or start Bootstrap.
 */
export default function ReviewExecutionPlan({ view }) {
  if (!view) return null;
  const {
    header,
    selection,
    environment,
    execution,
    git,
    resolvedFlags,
    platforms,
    rhbkPlan,
    security
  } = view;

  return (
    <div
      className={`ado-review-plan${header?.hubOnly ? ' is-hub-only' : ''}`}
      data-testid="bootstrap-execution-plan"
    >
      <div className="ado-review-plan-head">
        <span className="ado-review-plan-head-icon" aria-hidden>
          <CubesIcon />
        </span>
        <span>
          Bootstrap Execution Plan
          {' '}
          <span className="ado-review-plan-head-meta">
            ({header?.scopeLabel || 'Bootstrap'} — same flags as Run Bootstrap)
          </span>
        </span>
      </div>

      <div className="ado-review-plan-grid">
        <Tile icon={<CogIcon />} title="Environment & Execution" testId="review-tile-execution" wide>
          <div className="ado-review-kv is-summary">
            <KvRow label="Execution mode" value={environment?.executionMode || execution?.executionMode} />
            <KvRow label="Environment type" value={environment?.environmentType} />
            <KvRow label="Connectivity" value={environment?.connectivity} />
            <KvRow label="Global TLS bypass" value={environment?.globalTlsBypass} />
            {environment?.domain ? (
              <KvRow label="Domain" value={environment.domain} />
            ) : null}
            {environment?.additionalEnvironments ? (
              <KvRow label="Additional environments" value={environment.additionalEnvironments} />
            ) : null}
            {environment?.generateAdditionalGroupVars ? (
              <KvRow
                label="Generate group_vars for additional environments"
                value={environment.generateAdditionalGroupVars}
              />
            ) : null}
            <KvRow label="Bootstrap scope" value={execution?.bootstrapScope} />
            <KvRow label="Playbook execution" value={execution?.playbookExecution} />
            <KvRow label="Controller apply" value={execution?.controllerApply} />
            {execution?.organization ? (
              <KvRow label="AAP organization" value={execution.organization} />
            ) : null}
            {execution?.executionEnvironment ? (
              <KvRow label="Execution Environment" value={execution.executionEnvironment} />
            ) : null}
            {execution?.forceControllerCollectionRefresh ? (
              <KvRow
                label="Force Controller collection refresh"
                value={execution.forceControllerCollectionRefresh}
              />
            ) : null}
            {execution?.hubPushEe ? (
              <>
                <KvRow label="Hub image name" value={execution.hubImageName} />
                <KvRow label="Hub Controller EE name" value={execution.hubControllerEeName} />
              </>
            ) : null}
          </div>
        </Tile>

        <Tile icon={<CubesIcon />} title="Platform Selection" testId="review-tile-selection" wide>
          {selection?.chips?.length ? (
            <div className="ado-review-chips">
              {selection.chips.map((chip) => (
                <span
                  key={chip.id}
                  className={`ado-review-chip${
                    chip.validation === 'issue'
                      ? ' is-issue'
                      : (chip.validation === 'uc' || chip.validation === 'unverified'
                        ? ' is-warning'
                        : '')
                  }`}
                  title={chip.validationMessage || chip.label}
                >
                  {chip.label}
                </span>
              ))}
            </div>
          ) : (
            <p className="ado-review-empty">{selection?.emptyLabel}</p>
          )}
        </Tile>

        <Tile icon={<CodeBranchIcon />} title="Git Publishing" testId="review-tile-git" wide>
          <div className="ado-review-kv is-summary">
            <KvRow label="Git provider" value={git?.provider || 'Generic Git'} />
            <KvRow label="Branch" value={git?.branch} />
            <KvRow
              label="Automatic Git push"
              value={git?.autoPush || git?.statusLabel}
              tone={git?.enabled ? 'success' : 'neutral'}
            />
            <KvRow label="Skip Preflight Git TLS verification" value={git?.skipPreflightTls} />
            {git?.controllerTlsBypass ? (
              <KvRow
                label="Controller-wide Git TLS bypass"
                value={git.controllerTlsBypass}
              />
            ) : null}
            <KvRow
              label="Replace environment variables"
              value={git?.replaceEnvironmentVariables}
            />
            <KvRow
              label="Replace job templates and workflows"
              value={git?.replaceJobTemplates}
            />
            <KvRow
              label="Repository"
              value={git?.url}
              href={git?.urlConfigured ? git.url : null}
              tone={git?.urlConfigured ? 'info' : (git?.enabled ? 'warning' : 'neutral')}
            />
          </div>
          {git?.replaceAllEnabled ? (
            <div className="ado-review-git-replace-all" data-testid="review-git-replace-all">
              <div className="ado-review-git-replace-all-title">
                Replace all generated content — Enabled
              </div>
              <div>{git.replaceAllWarning}</div>
            </div>
          ) : (
            <div className="ado-review-kv is-summary" style={{ marginTop: 8 }}>
              <KvRow label="Replace all generated content" value={git?.replaceAll || 'Disabled'} />
            </div>
          )}
        </Tile>

        {rhbkPlan?.applicable ? (
          <Tile icon={<CubesIcon />} title="RHBK Execution Plan" testId="review-tile-rhbk" wide>
            <p className="ado-review-empty" style={{ marginBottom: 4 }} data-testid="rhbk-plan-headline">
              {rhbkPlan.headline}
            </p>
            {rhbkPlan.orchestrator?.label ? (
              <p className="ado-review-hint" data-testid="rhbk-plan-orchestrator" style={{ marginBottom: 8 }}>
                Orchestrator: {rhbkPlan.orchestrator.label}
                {rhbkPlan.orchestrator.playbook
                  ? ` (${rhbkPlan.orchestrator.playbook})`
                  : ''}
              </p>
            ) : null}
            {rhbkPlan.emptySelectionLabel ? (
              <p className="ado-review-hint" data-testid="rhbk-plan-empty-selection" style={{ marginBottom: 8 }}>
                {rhbkPlan.emptySelectionLabel}
              </p>
            ) : null}
            <ol className="ado-review-rhbk-steps" data-testid="rhbk-plan-steps">
              {(rhbkPlan.steps || []).map((step) => (
                <li key={step.option} data-testid={`rhbk-plan-step-${step.option}`}>
                  <strong>{step.title}</strong>
                  {step.detail ? (
                    <div className="ado-review-hint">{step.detail}</div>
                  ) : null}
                  {step.dependencyNote ? (
                    <div className="ado-review-hint" data-testid={`rhbk-dep-${step.option}`}>
                      {step.dependencyNote}
                    </div>
                  ) : null}
                </li>
              ))}
            </ol>
            {rhbkPlan.willNotExecuteLabel ? (
              <div className="ado-review-kv" style={{ marginTop: 10 }}>
                <KvRow
                  label="Unselected operations"
                  value={rhbkPlan.willNotExecuteLabel}
                  tone="neutral"
                />
              </div>
            ) : null}
          </Tile>
        ) : null}

        <Tile icon={<FlagIcon />} title="Resolved Flags" testId="review-tile-flags">
          <table className="ado-review-flag-table">
            <tbody>
              {(resolvedFlags || []).map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.key}</th>
                  <td>
                    <span className={`ado-review-pill is-${row.tone}`}>{row.label}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Tile>

        <Tile
          icon={platforms?.length === 1 ? platformIcon(platforms[0].id) : <CloudIcon />}
          title={platforms?.length === 1 ? platforms[0].title : 'Platform Configuration'}
          testId="review-tile-platforms"
        >
          {!platforms?.length ? (
            <p className="ado-review-empty">No target platforms selected.</p>
          ) : (
            <div className="ado-review-platform-stack">
              {platforms.map((section) => (
                <div key={section.id} className="ado-review-platform-block">
                  {platforms.length > 1 ? (
                    <p className="ado-review-platform-title">{section.title}</p>
                  ) : null}
                  <div className="ado-review-kv">
                    {(section.rows || []).map((row) => (
                      <KvRow
                        key={`${section.id}-${row.label}`}
                        label={row.label}
                        value={row.value}
                        href={row.href}
                        tone={row.tone}
                        hint={row.hint}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Tile>

        <Tile icon={<LockIcon />} title="Security" testId="review-tile-security">
          <div className="ado-review-kv">
            {(security?.rows || []).map((row) => (
              <KvRow
                key={row.label}
                label={row.label}
                value={row.value}
                tone={row.tone}
                hint={row.hint}
              />
            ))}
          </div>
          {security?.warnings?.length ? (
            <ul className="ado-review-warnings">
              {security.warnings.map((msg) => (
                <li key={msg}>{msg}</li>
              ))}
            </ul>
          ) : null}
        </Tile>
      </div>
    </div>
  );
}

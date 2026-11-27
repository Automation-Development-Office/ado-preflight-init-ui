/**
 * Install AAP post-install readiness — never treat HTTP 202 / CR create as success.
 */

import { resolveAapInstallFlags } from './aapInstallComponents.mjs';

/**
 * Extract Platform Operator failure details from discovery inventory.
 */
export function extractPlatformOperatorFailure(inventory = {}) {
  const platforms = Array.isArray(inventory.platforms) ? inventory.platforms : [];
  const failed = platforms.find((p) => {
    const fail = p.conditions?.Failure;
    return fail && String(fail.status).toLowerCase() === 'true';
  }) || null;
  if (!failed) {
    return {
      failed: false,
      platformName: '',
      message: '',
      reason: '',
      failedTask: '',
      ansibleResult: null,
      conditions: []
    };
  }
  const failCond = failed.conditions?.Failure || {};
  const ansibleResult = failed.failure?.ansibleResult
    || failCond.ansibleResult
    || failed.ansibleResult
    || null;
  const failedTask = String(
    failed.operatorFailedTask
    || failed.failure?.failedTask
    || ''
  ).trim();
  return {
    failed: true,
    platformName: failed.name || '',
    message: String(failCond.message || failed.failure?.message || '').trim(),
    reason: String(failCond.reason || failed.failure?.reason || '').trim(),
    failedTask,
    ansibleResult,
    conditions: Object.entries(failed.conditions || {}).map(([type, c]) => ({
      type,
      status: c?.status,
      reason: c?.reason || '',
      message: c?.message || ''
    }))
  };
}

/**
 * Assess whether an Install AAP OpenShift deployment is actually ready.
 *
 * @param {object} inventory from buildAapInstallDiscoveryInventory
 * @param {object} [cfg] component_config.aap (for selected components)
 * @returns {{
 *   ready: boolean,
 *   status: 'ready'|'partial'|'failed'|'not_started'|'unknown',
 *   blockers: string[],
 *   notes: string[],
 *   operatorFailure: object|null,
 *   phase: string
 * }}
 */
export function assessAapInstallReadiness(inventory = {}, cfg = {}) {
  const blockers = [];
  const notes = [];
  const flags = resolveAapInstallFlags(cfg);
  const f = inventory.flags || {};
  const operatorFailure = extractPlatformOperatorFailure(inventory);

  if (!inventory.namespace) {
    return {
      ready: false,
      status: 'unknown',
      blockers: ['No namespace in discovery inventory.'],
      notes,
      operatorFailure: null,
      phase: 'unknown'
    };
  }

  if (!f.hasPlatform) {
    return {
      ready: false,
      status: 'not_started',
      blockers: ['No AnsibleAutomationPlatform CR in the namespace.'],
      notes,
      operatorFailure: null,
      phase: 'not_started'
    };
  }

  if (operatorFailure.failed) {
    let detail = `Platform CR Failure condition is True`;
    if (operatorFailure.message) detail += `: ${operatorFailure.message}`;
    blockers.push(`${detail}.`);
    if (operatorFailure.failedTask) {
      blockers.push(`Operator failed task: ${operatorFailure.failedTask}`);
    } else if (/unknown playbook failure/i.test(operatorFailure.message || '')) {
      notes.push(
        'Operator reported "unknown playbook failure" (often no_log on the failed task). '
        + 'Check aap-gateway-operator-controller-manager logs for the last TASK name '
        + '(DEV observation: Check django users list for admin user).'
      );
    }
  }

  if (f.gatewayCrashLoop) {
    blockers.push(
      'Gateway workload is in CrashLoopBackOff (often SECRET_KEY / PostgreSQL reuse). '
      + 'Installation is not successful.'
    );
  }

  if (f.specDatabaseMissing) {
    notes.push(
      'Platform CR has no spec.database — postgres StorageClass override may not have applied '
      + '(database must be under spec, not at the CR root). PVC may use Operator defaults.'
    );
  }

  const gatewayPods = inventory.gatewayPods || [];
  let gatewayReady = false;
  if (gatewayPods.length) {
    const readyGw = gatewayPods.every(
      (p) => p.phase === 'Running' && !p.crashLoop
        && (p.waiting || []).every((c) => c.ready !== false || !c.name)
    );
    // Prefer explicit container ready when present
    const containersReady = gatewayPods.every((p) => {
      const waits = p.waiting || [];
      if (!waits.length) return p.phase === 'Running' && !p.crashLoop;
      return waits.every((c) => c.ready === true || /Completed|Succeeded/i.test(c.reason || ''));
    });
    if (!containersReady && !f.gatewayCrashLoop) {
      blockers.push('Gateway workload is not Ready yet.');
    } else if (readyGw || containersReady) {
      gatewayReady = true;
      notes.push('Gateway pods are Running without CrashLoopBackOff.');
    }
  } else if (f.hasPlatform) {
    blockers.push('No Gateway pod found yet for the platform install.');
  }

  const postgresPods = (inventory.pods || []).filter((p) => p.isPostgres);
  if (postgresPods.length) {
    const pgOk = postgresPods.every((p) => p.phase === 'Running' && !p.crashLoop);
    if (!pgOk) blockers.push('PostgreSQL pod is not healthy.');
    else notes.push('PostgreSQL pod is Running.');
  } else if (f.hasPostgresPvc) {
    notes.push('PostgreSQL PVC exists; pod not listed yet.');
  }

  const redisPods = (inventory.pods || []).filter(
    (p) => /redis/i.test(p.name || '') && !p.isOperatorManager
  );
  if (redisPods.length) {
    const redisOk = redisPods.every((p) => p.phase === 'Running' && !p.crashLoop);
    if (redisOk) notes.push('Redis pod is Running.');
  }

  if (flags.install_controller) {
    if (!(inventory.controllers || []).length) {
      blockers.push('AutomationController CR was not created (Controller selected).');
      if (gatewayReady) {
        notes.push(
          'Gateway is up but Controller CR is missing — Operator reconciliation has not '
          + 'advanced past Gateway admin/bootstrap (not a Preflight component-disable).'
        );
      }
    } else {
      notes.push('AutomationController CR present.');
    }
  }

  if (flags.install_hub) {
    if (!(inventory.hubs || []).length) {
      blockers.push('AutomationHub CR was not created (Hub selected).');
      if (gatewayReady) {
        notes.push(
          'Gateway is up but Hub CR is missing — same Operator reconciliation stall as Controller.'
        );
      }
    } else {
      notes.push('AutomationHub CR present.');
    }
  }

  if (!flags.install_eda) {
    if ((inventory.edas || []).length) {
      blockers.push('EDA application CR exists but EDA was not selected.');
    } else {
      notes.push(
        'EDA application CR absent (selected off). '
        + 'EDA operator manager pods from the Operator bundle are ignored.'
      );
    }
  } else if (!(inventory.edas || []).length) {
    blockers.push('EDA application CR was not created (EDA selected).');
  }

  // Operator managers are never success criteria for EDA-off installs.
  if (f.edaOperatorPresentButInstanceDisabled) {
    notes.push(
      'eda-server-operator-controller-manager may be present from the AAP Operator bundle; '
      + 'it is not an EDA application instance.'
    );
  }

  const ready = blockers.length === 0;
  let status = 'ready';
  let phase = 'ready';
  if (!ready) {
    if (f.gatewayCrashLoop || operatorFailure.failed) status = 'failed';
    else if (!f.hasChildCrs && f.hasPlatform) status = 'partial';
    else status = 'partial';
    if (gatewayReady && flags.install_controller && !(inventory.controllers || []).length) {
      phase = 'gateway_ready_children_missing';
    } else if (!gatewayReady && f.hasPlatform) {
      phase = 'gateway_pending';
    } else {
      phase = status;
    }
  }

  return {
    ready,
    status,
    blockers,
    notes,
    operatorFailure: operatorFailure.failed ? operatorFailure : null,
    phase
  };
}

/**
 * Human-readable failure banner for Step 6 when Install AAP finishes Bootstrap
 * but the platform is not ready.
 */
export function formatAapInstallReadinessFailure(assessment = {}, inventory = {}) {
  const lines = [
    '=== Install AAP readiness check FAILED ===',
    'Bootstrap/generation finishing is not the same as a healthy AAP install.',
    `Namespace: ${inventory.namespace || '(unknown)'}`,
    `Status: ${assessment.status || 'failed'}`,
    assessment.phase ? `Phase: ${assessment.phase}` : null,
    ''
  ].filter((l) => l !== null);
  list(assessment.blockers).forEach((b) => lines.push(`• ${b}`));
  const op = assessment.operatorFailure;
  if (op?.failed) {
    lines.push('');
    lines.push('Platform Operator failure:');
    lines.push(`- CR: ${op.platformName || '(platform)'}`);
    if (op.reason) lines.push(`- Reason: ${op.reason}`);
    if (op.message) lines.push(`- Message: ${op.message}`);
    if (op.failedTask) lines.push(`- Failed task: ${op.failedTask}`);
    list(op.conditions).forEach((c) => {
      lines.push(`- Condition ${c.type}=${c.status}${c.message ? ` — ${c.message}` : ''}`);
    });
  }
  if (list(assessment.notes).length) {
    lines.push('');
    lines.push('Notes:');
    list(assessment.notes).forEach((n) => lines.push(`- ${n}`));
  }
  lines.push('');
  lines.push(
    'Do not treat this as a successful Install AAP. '
    + 'Fix Gateway/Postgres/encryption (often Clean Reinstall) then re-run.'
  );
  return `${lines.join('\n')}\n`;
}

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

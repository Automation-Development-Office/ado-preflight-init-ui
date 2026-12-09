/**
 * What a finished Bootstrap run says about Gateway authentication. Pure: reads the Ansible log
 * and the exit code, nothing else.
 *
 * Gateway authentication has no result object of its own. It is a few tasks inside the one
 * Bootstrap play (infra.ado roles/bootstrap_controller/tasks/apply_gateway_auth.yml), so the exit
 * code is the whole truth about success, and the log names the failing task. This reads both so
 * the run log and recap can say which of these happened:
 *
 *   not-requested  The run had no authentication method enabled. Nothing to say.
 *   failed         The play failed in a Gateway authentication task. Names the task.
 *   not-reached    The play failed before reaching Gateway authentication.
 *   skipped        Ansible succeeded but the apply task said "no authenticators configured".
 *                  Nothing was written to AAP. Exit code 0 alone would have hidden that.
 *   ran            The authenticator tasks ran and Ansible reported success. This is not proof
 *                  the authenticator is correct: "Check in AAP" reads it back.
 *   unconfirmed    Ansible succeeded but the log (which can be cut) has no sign either way.
 */

const SKIP_MARKER = /No gateway_authenticators configured; skipping AAP Auth apply/;
const GATEWAY_TASK = /^(?:[^:]*:\s+)?(?:Gateway auth \||Authenticators \||Authenticator Map \||Authenticator Maps \|)/;
const TASK_LINE = /^TASK \[(.*?)\]\s*\**\s*$/;
const FAILURE_LINE = /^(?:fatal|failed): \[/;

function failingTask(lines) {
  let current = '';
  for (const line of lines) {
    const task = TASK_LINE.exec(line);
    if (task) {
      current = task[1];
      continue;
    }
    if (FAILURE_LINE.test(line)) return current;
  }
  return '';
}

function ranGatewayTask(lines) {
  return lines.some((line) => {
    const task = TASK_LINE.exec(line);
    return task && GATEWAY_TASK.test(task[1]);
  });
}

/**
 * @param {{ requested: boolean, exitCode: number, log: string }} args
 * @returns {{ outcome: string, task: string, message: string }}
 */
export function assessGatewayAuthOutcome({ requested, exitCode, log }) {
  if (requested !== true) return { outcome: 'not-requested', task: '', message: '' };
  const lines = String(log || '').split(/\r?\n/);
  const reached = ranGatewayTask(lines);

  if (exitCode !== 0) {
    const task = failingTask(lines);
    if (task && GATEWAY_TASK.test(task)) {
      return {
        outcome: 'failed',
        task,
        message: `Gateway authentication failed in the task "${task}". Ansible's own output above names the cause. Nothing is claimed as applied.`
      };
    }
    return {
      outcome: 'not-reached',
      task: task || '',
      message: `Gateway authentication was not applied: the run failed${task ? ` in "${task}"` : ''}${reached ? ' after starting it' : ' before reaching it'}.`
    };
  }

  if (SKIP_MARKER.test(log || '')) {
    return {
      outcome: 'skipped',
      task: '',
      message: 'Gateway authentication was requested, but Ansible skipped it ("No gateway_authenticators configured"). Nothing was written to AAP, even though the run succeeded. Check that Keycloak is switched on and complete, then run again.'
    };
  }
  if (reached) {
    return {
      outcome: 'ran',
      task: '',
      message: 'Gateway authentication tasks ran and Ansible reported success. Use Check in AAP to read the authenticator back. The client secret cannot be read back.'
    };
  }
  return {
    outcome: 'unconfirmed',
    task: '',
    message: 'Ansible reported success, but this log has no sign that the Gateway authentication tasks ran (the log may be cut). Use Check in AAP to see whether the authenticator exists.'
  };
}

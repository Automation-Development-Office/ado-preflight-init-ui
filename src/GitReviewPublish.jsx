import React, { useMemo, useState } from 'react';
import { useConfirmDialog } from './useConfirmDialog.jsx';
import {
  Alert,
  Button,
  Checkbox,
  ExpandableSection,
  FormGroup,
  Spinner
} from '@patternfly/react-core';

/**
 * Review & Publish — human-operated Git publication from Preflight-generated output.
 * Keeps auto-push available elsewhere for experienced operators.
 */
export default function GitReviewPublish({
  formData,
  bootstrapResult = null,
  disabled = false,
  publishDisabled = false,
  onNotify = () => {}
}) {
  const { confirm: askConfirm, dialog: confirmDialog } = useConfirmDialog();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState([]);
  const [candidate, setCandidate] = useState(null);
  const [selected, setSelected] = useState([]);
  const [ackVault, setAckVault] = useState([]);
  const [ackOverwrite, setAckOverwrite] = useState([]);
  const [allowDeletes, setAllowDeletes] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [publishResult, setPublishResult] = useState(null);
  const [syncResult, setSyncResult] = useState(null);

  const destination = useMemo(() => {
    const url = formData?.aap?.git_url || formData?.git?.url || candidate?.remoteUrl || '';
    const branch = formData?.aap?.git_branch || formData?.git?.branch || candidate?.branch || '';
    return { url, branch };
  }, [formData, candidate]);

  const payloadBase = () => ({
    ...formData,
    repoDir: bootstrapResult?.repoDir || candidate?.repoDir || undefined
  });

  const runJson = async (url, body) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || data.message || res.statusText);
      err.fix = data.fix;
      err.payload = data;
      throw err;
    }
    return data;
  };

  const refreshReview = async () => {
    setBusy('review');
    setError('');
    setPublishResult(null);
    setSyncResult(null);
    try {
      const data = await runJson('/api/git/review', {
        ...payloadBase(),
        mode: 'additive'
      });
      setCandidate(data.candidate || null);
      setWarnings(data.warnings || []);
      setSelected([...(data.candidate?.selected || [])]);
      setAckVault([]);
      setAckOverwrite([]);
      setAllowDeletes(false);
      onNotify('Publication candidate ready for review.');
    } catch (err) {
      setError([err.message, err.fix].filter(Boolean).join(' — '));
      setCandidate(null);
    } finally {
      setBusy('');
    }
  };

  const discardCandidate = async () => {
    setBusy('discard');
    setError('');
    try {
      await runJson('/api/git/discard-candidate', {});
      setCandidate(null);
      setSelected([]);
      setPublishResult(null);
      onNotify('Unpublished candidate discarded.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const toggleSelected = (path, on) => {
    setSelected((prev) => {
      const set = new Set(prev);
      if (on) set.add(path);
      else set.delete(path);
      return [...set];
    });
  };

  const publishApproved = async () => {
    if (!candidate) return;
    const ok = await askConfirm({
      title: 'Publish approved files?',
      message: `Publish ${selected.length} approved file(s) to:\n\n`
        + `${destination.url}\nbranch: ${destination.branch}\n\n`
        + 'Preflight will commit and push only the selected files.\n'
        + 'This does not sync Controller or launch jobs.\n\nContinue?',
      confirmLabel: 'Publish'
    });
    if (!ok) return;
    setBusy('publish');
    setError('');
    try {
      const data = await runJson('/api/git/publish', {
        ...payloadBase(),
        approve: true,
        candidateId: candidate.id,
        selectedPaths: selected,
        allowDeletes,
        acknowledgeVaultPaths: ackVault,
        acknowledgeOverwritePaths: ackOverwrite
      });
      setPublishResult(data);
      onNotify('Publish completed. Sync Controller separately when ready.');
    } catch (err) {
      setError([err.message, err.fix].filter(Boolean).join(' — '));
    } finally {
      setBusy('');
    }
  };

  const syncControllerProject = async () => {
    setBusy('sync');
    setError('');
    try {
      const data = await runJson('/api/controller/project-sync', payloadBase());
      setSyncResult(data);
      onNotify('Controller project sync requested. No jobs were launched.');
    } catch (err) {
      setError([err.message, err.fix].filter(Boolean).join(' — '));
    } finally {
      setBusy('');
    }
  };

  const changeList = candidate
    ? [
      ...candidate.added.map((p) => ({ path: p, kind: 'add' })),
      ...candidate.modified.map((p) => ({ path: p, kind: 'modify' })),
      ...(allowDeletes ? candidate.deleted.map((p) => ({ path: p, kind: 'delete' })) : [])
    ]
    : [];

  return (
    <div className="ado-git-review-publish" style={{ marginTop: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div>
          <strong>Review &amp; Publish</strong>
          <div style={{ fontSize: 13, opacity: 0.85, maxWidth: 640 }}>
            Optional staged Git publication for troubleshooting. Normal use relies on Run Bootstrap
            (with Automatically push when enabled). Review only when you need to inspect or selectively
            publish generated files.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button
            variant="secondary"
            onClick={refreshReview}
            isDisabled={disabled || Boolean(busy)}
          >
            {busy === 'review' ? <Spinner size="md" /> : null}
            {' '}
            Review generated changes
          </Button>
          <Button
            variant="tertiary"
            onClick={discardCandidate}
            isDisabled={disabled || !candidate || Boolean(busy)}
          >
            Discard unpublished candidate
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="danger" title="Review & Publish" isInline style={{ marginTop: 12 }}>
          {error}
        </Alert>
      )}

      {warnings.length > 0 && (
        <Alert variant="warning" title="Before you publish" isInline style={{ marginTop: 12 }}>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        </Alert>
      )}

      {candidate && (
        <div style={{ marginTop: 12, border: '1px solid var(--pf-t--global--border--color--default, #d2d2d2)', borderRadius: 8, padding: 12 }}>
          <p style={{ marginTop: 0 }}>{candidate.plainEnglish}</p>
          <p style={{ fontSize: 13 }}>
            Destination:
            {' '}
            <code>{destination.url || '(not set)'}</code>
            {' '}
            /
            {' '}
            <code>{destination.branch || '(not set)'}</code>
          </p>
          <p style={{ fontSize: 13 }}>
            Mode:
            {' '}
            <strong>{candidate.mode}</strong>
            {' · '}
            Add {candidate.summary.added}
            {' · '}
            Modify {candidate.summary.modified}
            {' · '}
            Delete {candidate.summary.deleted}
            {' · '}
            Excluded {candidate.summary.excluded}
          </p>

          {candidate.controller?.scmCompare && !candidate.controller.scmCompare.match && (
            <Alert variant="warning" isInline title="Controller project mismatch" style={{ marginBottom: 8 }}>
              {candidate.controller.scmCompare.message}
            </Alert>
          )}

          {candidate.controller?.playbookReadiness?.missingOnController?.length > 0 && (
            <Alert variant="info" isInline title="Controller playbooks" style={{ marginBottom: 8 }}>
              {candidate.controller.playbookReadiness.message}
            </Alert>
          )}

          <ExpandableSection
            toggleText={advancedOpen ? 'Hide technical details' : 'Show technical details'}
            isExpanded={advancedOpen}
            onToggle={(_, v) => setAdvancedOpen(v)}
          >
            <FormGroup label="Files in this publication candidate">
              <div style={{ maxHeight: 260, overflow: 'auto', fontSize: 13 }}>
                {changeList.map((row) => (
                  <div key={`${row.kind}-${row.path}`} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <Checkbox
                      id={`pub-sel-${row.path}`}
                      isChecked={selected.includes(row.path)}
                      onChange={(_, v) => toggleSelected(row.path, v)}
                      label={`${row.kind.toUpperCase()} ${row.path}`}
                    />
                  </div>
                ))}
                {!changeList.length && <div>No publishable file changes in additive mode.</div>}
              </div>
            </FormGroup>

            {candidate.excluded?.length > 0 && (
              <FormGroup label="Excluded (never published)">
                <ul style={{ fontSize: 13 }}>
                  {candidate.excluded.map((e) => (
                    <li key={e.path}>
                      <code>{e.path}</code>
                      {' — '}
                      {e.reason}
                    </li>
                  ))}
                </ul>
              </FormGroup>
            )}

            {candidate.vaultReview?.length > 0 && (
              <FormGroup label="Encrypted vaults (explicit acknowledgement required)">
                {candidate.vaultReview.map((p) => (
                  <Checkbox
                    key={p}
                    id={`vault-ack-${p}`}
                    isChecked={ackVault.includes(p)}
                    onChange={(_, v) => {
                      setAckVault((prev) => (v ? [...new Set([...prev, p])] : prev.filter((x) => x !== p)));
                      if (v) toggleSelected(p, true);
                    }}
                    label={`I reviewed encrypted vault ${p}`}
                  />
                ))}
              </FormGroup>
            )}

            {candidate.modified?.length > 0 && (
              <FormGroup label="Overwrite confirmations">
                {candidate.modified.map((p) => (
                  <Checkbox
                    key={p}
                    id={`ow-ack-${p}`}
                    isChecked={ackOverwrite.includes(p)}
                    onChange={(_, v) => setAckOverwrite((prev) => (v ? [...new Set([...prev, p])] : prev.filter((x) => x !== p)))}
                    label={`Allow overwrite of ${p}`}
                  />
                ))}
              </FormGroup>
            )}

            <Checkbox
              id="allow-deletes"
              isChecked={allowDeletes}
              onChange={(_, v) => setAllowDeletes(v === true)}
              label="Allow deletions (not recommended — additive publish is the default)"
            />
          </ExpandableSection>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            <Button
              variant="primary"
              onClick={publishApproved}
              isDisabled={disabled || publishDisabled || Boolean(busy) || selected.length === 0}
              title={publishDisabled ? 'Publishing is disabled in Simulation Mode or until a live candidate is ready.' : undefined}
            >
              {busy === 'publish' ? <Spinner size="md" /> : null}
              {' '}
              Publish approved changes
            </Button>
            <Button
              variant="secondary"
              onClick={syncControllerProject}
              isDisabled={disabled || publishDisabled || Boolean(busy)}
              title="Separate from publish and from Controller bootstrap apply"
            >
              {busy === 'sync' ? <Spinner size="md" /> : null}
              {' '}
              Sync Controller project
            </Button>
          </div>
        </div>
      )}

      {publishResult?.ok && (
        <Alert variant="success" isInline title="Published to Git" style={{ marginTop: 12 }}>
          <div>
            Pushed
            {' '}
            {publishResult.files?.length || 0}
            {' '}
            file(s). Controller apply:
            {' '}
            {String(publishResult.controllerApply)}
            ; jobs launched:
            {' '}
            {String(publishResult.jobsLaunched)}
            .
          </div>
          <ul>
            {(publishResult.nextSteps || []).map((s) => <li key={s}>{s}</li>)}
          </ul>
        </Alert>
      )}

      {syncResult?.ok && (
        <Alert variant="info" isInline title="Controller project sync" style={{ marginTop: 12 }}>
          {syncResult.message}
        </Alert>
      )}
      {confirmDialog}
    </div>
  );
}

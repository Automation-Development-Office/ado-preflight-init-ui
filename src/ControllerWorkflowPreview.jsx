import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  buildBootstrapSteps,
  buildCombinedPreviewGraph,
  layoutWorkflowLayers,
  resolveApplicableBootstrapSteps,
} from './controllerWorkflowCatalog.mjs';
import './ControllerWorkflowPreview.css';

/**
 * View-only preview of the actual execution plan for the selected mode.
 * No AAP: generation, optional Git, selected playbook order — no Controller tab.
 * Using AAP: bootstrap chain + Controller JT/workflow graph.
 */
export default function ControllerWorkflowPreview({
  isOpen,
  onClose,
  selectedComponents = [],
  usingAap = true,
  environment = 'prod',
  gitAutoPush = false,
  gitUrl = '',
  gitBranch = 'main',
  aapProject = '',
  aapOrganization = '',
  hubPublishAdo = false,
  hubPublishPreflight = false,
  hubPushEe = false,
  hubOnly = false,
  varsOnly = false,
  clusterPrepDuringBootstrap = false,
  selectedPlaybookLabels = [],
}) {
  const [tab, setTab] = useState(usingAap ? 'controller' : 'plan');
  const [zoom, setZoom] = useState(1);
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const scrollRef = useRef(null);
  const contentRef = useRef(null);
  const clampZoom = (value) => Math.min(2.5, Math.max(0.15, value));
  const zoomOut = () => setZoom((z) => clampZoom(Math.round((z - 0.1) * 10) / 10));
  const zoomIn = () => setZoom((z) => clampZoom(Math.round((z + 0.1) * 10) / 10));
  const planTab = usingAap ? 'bootstrap' : 'plan';

  useEffect(() => {
    setTab(usingAap ? 'controller' : 'plan');
  }, [usingAap, isOpen]);

  const fitToScreen = () => {
    const scroll = scrollRef.current;
    const content = contentRef.current;
    if (!scroll || !content) return;
    const w = content.offsetWidth;
    const h = content.offsetHeight;
    if (!w || !h) return;
    setNatural({ w, h });
    const fit = Math.min(
      (scroll.clientWidth - 24) / w,
      (scroll.clientHeight - 24) / h,
      1
    );
    if (Number.isFinite(fit) && fit > 0) setZoom(clampZoom(fit));
  };

  const formCtx = useMemo(() => ({
    environment,
    usingAap,
    varsOnly,
    gitAutoPush,
    gitUrl,
    gitBranch,
    aapProject,
    aapOrganization,
    hubPublishAdo,
    hubPublishPreflight,
    hubPushEe,
    hubOnly,
    clusterPrepDuringBootstrap: usingAap && clusterPrepDuringBootstrap,
    executionPhase: usingAap ? 'generation' : 'session',
    includePlaybookExecution: !usingAap,
  }), [
    environment, usingAap, varsOnly, gitAutoPush, gitUrl, gitBranch,
    aapProject, aapOrganization, hubPublishAdo, hubPublishPreflight, hubPushEe, hubOnly,
    clusterPrepDuringBootstrap,
  ]);

  const planSteps = useMemo(
    () => (usingAap ? buildBootstrapSteps(formCtx) : resolveApplicableBootstrapSteps(formCtx)),
    [formCtx, usingAap]
  );
  const graph = useMemo(
    () => buildCombinedPreviewGraph(selectedComponents, formCtx),
    [selectedComponents, formCtx]
  );
  const layers = useMemo(() => layoutWorkflowLayers(graph), [graph]);
  const playbookLabels = useMemo(
    () => (Array.isArray(selectedPlaybookLabels) ? selectedPlaybookLabels.filter(Boolean) : []),
    [selectedPlaybookLabels]
  );

  useLayoutEffect(() => {
    if (!isOpen || tab !== 'controller' || !usingAap) return undefined;
    let frame = 0;
    const run = () => {
      const scroll = scrollRef.current;
      if (scroll && scroll.clientHeight < 40) {
        frame = requestAnimationFrame(run);
        return;
      }
      fitToScreen();
    };
    run();
    return () => cancelAnimationFrame(frame);
  }, [isOpen, tab, graph, usingAap]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!isOpen || tab !== 'controller' || !usingAap || !el) return undefined;
    const onWheel = (event) => {
      event.preventDefault();
      const step = event.deltaY > 0 ? -0.08 : 0.08;
      setZoom((z) => clampZoom(Math.round((z + step) * 100) / 100));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [isOpen, tab, graph.nodes.length, usingAap]);

  if (!isOpen) return null;

  const nodeKind = (node) => {
    if (node.kind === 'bootstrap') return 'bootstrap';
    if (node.id === 'Print ADO Routes' || node.id === 'Alt Routes Workflow') return 'sink';
    return node.kind === 'workflow' ? 'workflow' : 'jt';
  };

  return (
    <div
      className="ado-wf-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ado-wf-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ado-wf-modal">
        <div className="ado-wf-header">
          <div>
            <h2 id="ado-wf-title">Workflow preview (view only)</h2>
            <p>
              {usingAap
                ? 'Shows how this form maps to bootstrap steps and Contoller job/workflow templates. Nothing is launched from here.'
                : 'Shows the Local / No AAP execution plan: generation, optional Git publication, and selected playbooks. Nothing is launched from here.'}
            </p>
          </div>
          <button type="button" className="pf-v5-c-button pf-m-plain" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="ado-wf-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            className={`ado-wf-tab${tab === planTab ? ' is-active' : ''}`}
            aria-selected={tab === planTab}
            onClick={() => setTab(planTab)}
          >
            {usingAap ? 'Bootstrap playbooks' : 'Execution plan'}
          </button>
          {usingAap ? (
            <button
              type="button"
              role="tab"
              className={`ado-wf-tab${tab === 'controller' ? ' is-active' : ''}`}
              aria-selected={tab === 'controller'}
              onClick={() => setTab('controller')}
            >
              Contoller JT / workflow
            </button>
          ) : null}
        </div>

        <div className="ado-wf-body">
          {tab === planTab && (
            <>
              <p style={{ marginTop: 0, color: '#475569', fontSize: '0.9rem' }}>
                <strong>{usingAap ? 'Preflight Bootstrap' : 'Local / No AAP'}</strong>
                {' — '}
                only the steps this form will actually run.
              </p>
              <ol className="ado-wf-bootstrap-list">
                {planSteps.map((step, idx) => (
                  <li key={step.id}>
                    <div className="ado-wf-step-num">{idx + 1}</div>
                    <div>
                      <div className="ado-wf-step-label">{step.label}</div>
                      <div className="ado-wf-step-detail">{step.detail}</div>
                    </div>
                  </li>
                ))}
              </ol>
              {!usingAap && playbookLabels.length > 0 ? (
                <>
                  <p style={{ marginTop: 16, color: '#475569', fontSize: '0.9rem' }}>
                    <strong>Selected playbooks</strong> (execution order)
                  </p>
                  <ol className="ado-wf-bootstrap-list">
                    {playbookLabels.map((label, idx) => (
                      <li key={`${label}-${idx}`}>
                        <div className="ado-wf-step-num">{idx + 1}</div>
                        <div>
                          <div className="ado-wf-step-label">{label}</div>
                        </div>
                      </li>
                    ))}
                  </ol>
                </>
              ) : null}
            </>
          )}

          {usingAap && tab === 'controller' && (
            <>
              <div className="ado-wf-toolbar">
                <button type="button" className="pf-v5-c-button pf-m-secondary pf-m-small" onClick={zoomOut}>−</button>
                <button type="button" className="pf-v5-c-button pf-m-secondary pf-m-small" onClick={fitToScreen}>Fit</button>
                <button type="button" className="pf-v5-c-button pf-m-secondary pf-m-small" onClick={zoomIn}>+</button>
                <span className="ado-wf-zoom-label">{Math.round(zoom * 100)}%</span>
              </div>
              <div className="ado-wf-scroll" ref={scrollRef}>
                <div
                  ref={contentRef}
                  className="ado-wf-canvas"
                  style={{
                    transform: `scale(${zoom})`,
                    transformOrigin: 'top left',
                    width: natural.w || undefined,
                  }}
                >
                  {layers.map((layer, li) => (
                    <div key={`layer-${li}`} className="ado-wf-layer">
                      {layer.map((node) => (
                        <div key={node.id} className={`ado-wf-node is-${nodeKind(node)}`} title={node.jobTemplate || node.label}>
                          {node.label}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
              {graph.nodes.length === 0 ? (
                <p style={{ color: '#6a6e73' }}>No Contoller workflow nodes for the current selection.</p>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

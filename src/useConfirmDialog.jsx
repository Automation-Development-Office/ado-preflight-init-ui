/**
 * In-page replacement for window.confirm() / window.alert().
 *
 * Browser dialogs block the page, cannot be styled or tested, and some browsers
 * suppress them. This hook returns an awaitable `confirm()` and a `dialog`
 * element to render once in the component:
 *
 *   const { confirm, dialog } = useConfirmDialog();
 *   const ok = await confirm({ title, message, confirmLabel, danger });
 *   ...
 *   return (<>{...}{dialog}</>);
 *
 * `notice: true` shows a single OK button (an alert). Closing the dialog with
 * Esc, the X, or Cancel resolves false. The message keeps its line breaks.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Button,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant
} from '@patternfly/react-core';

export function useConfirmDialog() {
  const [request, setRequest] = useState(null);
  const resolveRef = useRef(null);

  const settle = useCallback((answer) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setRequest(null);
    if (resolve) resolve(answer === true);
  }, []);

  const confirm = useCallback((options = {}) => new Promise((resolve) => {
    // A second request while one is open cancels the first one.
    if (resolveRef.current) resolveRef.current(false);
    resolveRef.current = resolve;
    setRequest({
      title: String(options.title || 'Please confirm'),
      message: String(options.message || ''),
      confirmLabel: String(options.confirmLabel || (options.notice ? 'OK' : 'Continue')),
      cancelLabel: String(options.cancelLabel || 'Cancel'),
      danger: options.danger === true,
      notice: options.notice === true
    });
  }), []);

  // Never leave a caller awaiting forever if the component goes away.
  useEffect(() => () => {
    if (resolveRef.current) {
      resolveRef.current(false);
      resolveRef.current = null;
    }
  }, []);

  const dialog = request ? (
    <Modal
      variant={ModalVariant.small}
      isOpen
      onClose={() => settle(false)}
      aria-label={request.title}
      data-testid="ado-confirm-dialog"
    >
      <ModalHeader title={request.title} />
      <ModalBody>
        <div style={{ whiteSpace: 'pre-line' }} data-testid="ado-confirm-message">
          {request.message}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button
          variant={request.danger ? 'danger' : 'primary'}
          onClick={() => settle(true)}
          data-testid="ado-confirm-ok"
        >
          {request.confirmLabel}
        </Button>
        {!request.notice && (
          <Button variant="link" onClick={() => settle(false)} data-testid="ado-confirm-cancel">
            {request.cancelLabel}
          </Button>
        )}
      </ModalFooter>
    </Modal>
  ) : null;

  return { confirm, dialog };
}

export default useConfirmDialog;

import React, { useState } from 'react';

/**
 * Compact shell/command block with one-click Copy of the full text.
 * Reuses Documentation workspace code chrome (.ado-docs-code).
 */
export default function ShellCommandBlock({
  text = '',
  lang = 'bash',
  'data-testid': testId = 'shell-command-block'
} = {}) {
  const [copied, setCopied] = useState(false);
  const body = String(text || '');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="ado-docs-code ado-shell-command-block" data-testid={testId}>
      <div className="ado-docs-code-bar">
        <span className="ado-docs-code-lang">{lang}</span>
        <button
          type="button"
          className="ado-docs-copy"
          onClick={copy}
          data-testid={`${testId}-copy`}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre><code>{body}</code></pre>
    </div>
  );
}

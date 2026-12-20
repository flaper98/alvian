'use client';

import { useState } from 'react';

/**
 * Un dato para pagar (cuenta, CCI, número de Yape, monto) con «Copiar».
 * `copyValue` es lo que se copia (p. ej. la cuenta sin guiones).
 */
export default function CopyField({ label, value, copyValue = value }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(String(copyValue));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      setCopied(false);
    }
  }

  return (
    <div className="chk-copy">
      <span className="chk-copy-label">{label}</span>
      <div className="chk-copy-row">
        <span className="chk-copy-value">{value}</span>
        <button type="button" className="chk-copy-btn" onClick={copy} aria-label={`Copiar ${label.toLowerCase()}`}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="9" y="9" width="12" height="12" rx="2" />
            <path d="M5 15V5a2 2 0 0 1 2-2h10" />
          </svg>
          <span aria-live="polite">{copied ? 'Copiado' : 'Copiar'}</span>
        </button>
      </div>
    </div>
  );
}

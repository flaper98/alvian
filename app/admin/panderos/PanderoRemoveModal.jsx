'use client';

import { useState, useTransition } from 'react';
import { deletePanderoEntryAction } from '@/lib/actions';
import { PANDERO_CUOTA_AMOUNT } from '@/lib/pandero';
import { openNumbers } from '@/lib/pandero-turns.mjs';

/**
 * Quitar el número de esta semana cuando ya se cobraron cuotas: ¿esas cuotas
 * eran para este número (se guardan como cobradas de su semana) o pasan al
 * número siguiente?
 */
export default function PanderoRemoveModal({ entry, groupEntries, onClose }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState(null);
  const payers = groupEntries.filter((e) => Number(e.paid_ahead) > 0);
  const next = openNumbers(groupEntries).find((e) => e.id !== entry.id);
  const total = payers.length * PANDERO_CUOTA_AMOUNT;

  function remove(closeWeek) {
    setError(null);
    startTransition(async () => {
      const result = await deletePanderoEntryAction(entry.id, closeWeek);
      if (result?.error) setError(result.error);
      else onClose();
    });
  }

  return (
    <div className="modal-backdrop" onClick={isPending ? undefined : onClose}>
      <div className="modal-dialog" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="modal-close" aria-label="Cerrar" onClick={onClose} disabled={isPending}>
          ×
        </button>
        <div className="perfume-form">
          <h2>
            Quitar el número {entry.position} ({entry.customer_name})
          </h2>
          <p className="hint">
            Es el número de esta semana y ya cobraste {payers.length} cuota{payers.length === 1 ? '' : 's'} (S/{' '}
            {total}): {payers.map((e) => e.customer_name).join(', ')}.
          </p>
          <p>
            <strong>¿Esas cuotas eran para el número {entry.position}?</strong>
          </p>
          <div className="pandero-remove-options">
            <button type="button" className="btn-primary" onClick={() => remove(true)} disabled={isPending}>
              {isPending ? 'Quitando…' : `Sí, eran del número ${entry.position}`}
            </button>
            <small>
              Se guardan como cobradas del número {entry.position}
              {next ? ` y el número ${next.position} empieza sin pagos (salvo quien pagó adelantado)` : ''}.
            </small>
            {next ? (
              <>
                <button type="button" className="btn-secondary" onClick={() => remove(false)} disabled={isPending}>
                  No, son para el número {next.position}
                </button>
                <small>
                  Las cuotas pasan a la semana del número {next.position} ({next.customer_name}).
                </small>
              </>
            ) : null}
          </div>
          {error ? <p className="form-error">{error}</p> : null}
          <div className="form-actions">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={isPending}>
              Cancelar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

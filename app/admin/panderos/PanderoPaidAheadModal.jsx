'use client';

import { useState, useTransition } from 'react';
import { setPanderoEntryPaidAheadAction } from '@/lib/actions';
import { PANDERO_CUOTA_AMOUNT } from '@/lib/pandero';
import { maxPaidAhead, paidThrough } from '@/lib/pandero-turns.mjs';

// turn_date es una fecha pura: viene como medianoche UTC.
const formatDateOnly = (value) => new Date(value).toLocaleDateString('es-PE', { timeZone: 'UTC' });

/**
 * Cuántas cuotas tiene pagadas un participante, contando la de esta semana.
 * Quien paga adelantado sigue en «Pagó» las semanas siguientes: cada semana
 * que se cierra usa una de sus cuotas.
 */
export default function PanderoPaidAheadModal({ entry, groupEntries, onClose }) {
  const max = maxPaidAhead(groupEntries);
  const [value, setValue] = useState(String(Number(entry.paid_ahead) || 0));
  const [error, setError] = useState(null);
  const [saving, startSaving] = useTransition();
  const n = Number(value);
  const valid = value !== '' && Number.isInteger(n) && n >= 0 && n <= max;
  const until = valid ? paidThrough(groupEntries, n) : null;

  function step(delta) {
    const next = Math.min(Math.max((Number.isInteger(n) ? n : 0) + delta, 0), max);
    setValue(String(next));
  }

  function save(event) {
    event.preventDefault();
    if (!valid) return;
    setError(null);
    startSaving(async () => {
      const result = await setPanderoEntryPaidAheadAction(entry.id, n);
      if (result?.error) setError(result.error);
      else onClose();
    });
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="modal-close" aria-label="Cerrar" onClick={onClose}>
          ×
        </button>
        <form onSubmit={save} className="perfume-form">
          <h2>Cuotas pagadas · {entry.customer_name}</h2>
          <p className="hint">
            Número {entry.position} · {entry.perfume_name}. Cuenta la cuota de esta semana: si te dio S/{' '}
            {PANDERO_CUOTA_AMOUNT * 3}, son 3 cuotas (esta semana y las 2 siguientes). Cada semana que se cierra usa
            una, y mientras le queden sigue saliendo «Pagó».
          </p>
          <label htmlFor={`paid-ahead-${entry.id}`}>Cuotas pagadas (S/ {PANDERO_CUOTA_AMOUNT} cada una)</label>
          <div className="pandero-stepper">
            <button type="button" className="btn-secondary" onClick={() => step(-1)} disabled={saving || n <= 0} aria-label="Una cuota menos">
              −
            </button>
            <input
              id={`paid-ahead-${entry.id}`}
              type="number"
              inputMode="numeric"
              min="0"
              max={max}
              step="1"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              aria-invalid={!valid}
            />
            <button type="button" className="btn-secondary" onClick={() => step(1)} disabled={saving || n >= max} aria-label="Una cuota más">
              +
            </button>
          </div>
          <p className={valid ? 'pandero-stepper-note' : 'form-error'}>
            {!valid
              ? `Escribe un número del 0 al ${max} (al pandero le ${max === 1 ? 'queda 1 semana' : `quedan ${max} semanas`}).`
              : n === 0
                ? 'Sin pagar esta semana.'
                : `S/ ${n * PANDERO_CUOTA_AMOUNT} · cubre hasta el número ${until.position} (${formatDateOnly(until.turn_date)}).`}
          </p>
          {error ? <p className="form-error">{error}</p> : null}
          <div className="form-actions">
            <button type="submit" className="btn-primary" disabled={!valid || saving}>
              {saving ? 'Guardando...' : 'Guardar'}
            </button>
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Números del pandero: cada participante tiene su número (su semana) y todos
// pagan una cuota por semana. La semana en curso es el primer número que
// todavía no se cerró. Cerrar un número guarda quiénes pagaron esa semana.
//
// - Entregar el perfume del número en curso cierra su semana (como siempre).
// - Entregar el de un número que viene después es una entrega adelantada: solo
//   se registra la entrega; su número no se mueve y su semana se cierra cuando
//   le toque («Cerrar semana»).
// - `paid_ahead`: cuotas que ya pagó un participante y todavía no se usaron
//   (la de esta semana y las adelantadas). Cada número que se cierra usa una.
//
// Lógica pura (sin base de datos) para poder probarla con `npm test`.

const byPosition = (a, b) => a.position - b.position;

/** Los números que todavía no se cerraron, en orden: el primero es el de esta semana. */
export function openNumbers(entries) {
  return entries.filter((e) => !e.round_recorded).sort(byPosition);
}

/** El número de esta semana (o null si el pandero ya terminó). */
export function currentNumber(entries) {
  return openNumbers(entries)[0] || null;
}

/** ¿Entregar este turno ahora sería adelantado? (su semana todavía no llega). */
export function isEarlyDelivery(entry, entries) {
  if (entry.fulfilled || entry.round_recorded) return false;
  return currentNumber(entries)?.id !== entry.id;
}

/** Cuántas cuotas puede tener pagadas alguien: una por cada número que falta cerrar. */
export function maxPaidAhead(entries) {
  return openNumbers(entries).length;
}

/**
 * Hasta qué número cubren `paidAhead` cuotas pagadas (contando la de esta
 * semana): 3 cuotas con la semana en el #4 → hasta el #6. Null si no pagó.
 */
export function paidThrough(entries, paidAhead) {
  const n = Math.floor(Number(paidAhead) || 0);
  if (n < 1) return null;
  const open = openNumbers(entries);
  return open[Math.min(n, open.length) - 1] || null;
}

/** Valida cuántas cuotas pagadas se guardan. Lanza un Error con un mensaje claro. */
export function checkPaidAhead(value, maxOpen) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error('Escribe cuántas cuotas pagó: 0, 1, 2…');
  if (n > maxOpen) {
    throw new Error(
      maxOpen === 0
        ? 'Este pandero ya no tiene semanas por cobrar.'
        : `Al pandero le ${maxOpen === 1 ? 'queda 1 semana' : `quedan ${maxOpen} semanas`}: no se pueden pagar más de ${maxOpen} cuota${maxOpen === 1 ? '' : 's'}.`,
    );
  }
  return n;
}

/**
 * ¿Se puede deshacer la entrega de este turno? Una adelantada (su número sigue
 * abierto), siempre; una con su semana cerrada, solo si es el último número
 * cerrado del pandero, para no desordenar las semanas siguientes.
 */
export function canUndoDelivery(entry, entries) {
  if (!entry.round_recorded) return Boolean(entry.fulfilled);
  return !entries.some((e) => e.round_recorded && e.position > entry.position);
}

// ---------- Ver un pandero a la vez ----------

/** Los panderos del más antiguo al más nuevo (por fecha de inicio): «Anterior» y «Siguiente» siguen este orden. */
export function panderoOrder(groups) {
  return [...groups].sort((a, b) => new Date(a.start_date) - new Date(b.start_date) || a.id - b.id);
}

/**
 * Qué pandero se muestra al abrir: el pedido (?pandero=id) si existe; si no,
 * el más nuevo que sigue en curso; si todos terminaron, el más nuevo.
 * `ordered`: la lista de panderoOrder().
 */
export function defaultPanderoId(ordered, requestedId) {
  if (ordered.length === 0) return null;
  const requested = ordered.find((g) => String(g.id) === String(requestedId));
  if (requested) return requested.id;
  const active = ordered.filter((g) => g.entries.some((e) => !e.round_recorded));
  return (active.at(-1) || ordered.at(-1)).id;
}

// ---------- Cuotas de cada número (anterior / siguiente) ----------

/**
 * Todos los números para «anterior / siguiente», en orden: los del pandero y
 * las semanas de números que se quitaron después de cobrar sus cuotas
 * (`removedRounds`, de listPanderoGroups). Estos van cerrados y marcados `removed`.
 */
export function weekNumbers(entries, removedRounds = []) {
  const removed = removedRounds.map((round) => ({
    ...round,
    id: `quitado-${round.position}`,
    removed: true,
    round_recorded: true,
    fulfilled: false,
  }));
  return [...entries, ...removed].sort(byPosition);
}

/**
 * Las cuotas de un número del pandero, para verlo con «anterior / siguiente»:
 * - closed: ya se cerró; quiénes pagaron es lo que se guardó al cerrarlo
 *   (`removed`: quienes pagaron y luego salieron del pandero). También las
 *   semanas de números quitados (`removedRounds`).
 * - current: la semana en curso; pagó quien tiene al menos 1 cuota.
 * - upcoming: le toca más adelante; ya pagó quien adelantó cuotas hasta ahí
 *   (`offset`: cuántos números faltan cerrar antes de este).
 * Null si el número no existe.
 */
export function numberPayments(entries, entryId, removedRounds = []) {
  const entry = weekNumbers(entries, removedRounds).find((e) => e.id === entryId);
  if (!entry) return null;
  const participants = [...entries].sort(byPosition);
  if (entry.round_recorded) {
    const payments = entry.round_payments || [];
    const payerIds = new Set(payments.map((p) => p.payer_entry_id).filter((id) => id != null));
    return {
      entry,
      kind: 'closed',
      offset: null,
      paid: participants.filter((e) => payerIds.has(e.id)),
      missing: participants.filter((e) => !payerIds.has(e.id)),
      removed: payments.filter((p) => p.payer_entry_id == null).map((p) => p.payer_name),
      collected: Math.round(payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0) * 100) / 100,
    };
  }
  const offset = openNumbers(entries).findIndex((e) => e.id === entryId);
  const hasPaid = (e) => (Number(e.paid_ahead) || 0) > offset;
  return {
    entry,
    kind: offset === 0 ? 'current' : 'upcoming',
    offset,
    paid: participants.filter(hasPaid),
    missing: participants.filter((e) => !hasPaid(e)),
    removed: [],
    collected: null,
  };
}

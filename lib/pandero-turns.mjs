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

// Corregir el stock a mano (Catálogo → Editar perfume).
//
// El formulario manda el stock que mostraba al abrirse (`shown`) y el que
// escribiste (`typed`). Así:
// - Si no lo tocaste, el stock no se toca: una venta, compra o entrega que pasó
//   mientras tenías el perfume abierto no se borra al guardar otro cambio.
// - Si lo cambiaste pero el stock se movió mientras editabas, no se guarda nada
//   y te pide volver a abrirlo (si no, pisarías ese movimiento).
// Cada cambio queda anotado (de cuánto a cuánto, quién y cuándo).
//
// Lógica pura (sin base de datos) para poder probarla con `npm test`.

/** El stock escrito: entero de 0 o más. */
export function parseStockInput(value) {
  const text = String(value ?? '').trim();
  const stock = Number(text);
  if (text === '' || !Number.isInteger(stock) || stock < 0) {
    throw new Error('El stock debe ser un número entero de 0 o más.');
  }
  return stock;
}

/**
 * Qué hacer con el stock al guardar.
 * Devuelve null (no se toca) o { from, to } (cambiarlo y anotarlo).
 */
export function stockChange({ shown, typed, current, name = 'este perfume' }) {
  // Sin el stock que se mostraba no se puede saber si lo tocaste: no se toca.
  if (shown == null || String(shown).trim() === '') return null;
  const before = Number(shown);
  const after = parseStockInput(typed);
  const now = Number(current);
  if (after === before || after === now) return null;
  if (now !== before) {
    throw new Error(
      `Mientras editabas, el stock de ${name} cambió de ${before} a ${now} (por una venta, compra o entrega). ` +
        'No se guardó nada: cierra, vuelve a abrir el perfume y corrige el stock de nuevo.',
    );
  }
  return { from: now, to: after };
}

/** Los últimos cambios a mano de cada perfume: { [perfumeId]: [...] } (el más reciente primero). */
export function groupAdjustments(rows, perPerfume = 5) {
  const byPerfume = {};
  for (const row of rows) {
    const list = (byPerfume[row.perfume_id] ||= []);
    if (list.length < perPerfume) list.push(row);
  }
  return byPerfume;
}

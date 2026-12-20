// Perfumes agotados: sin stock en almacén salen «Agotado» y, si está activado
// en Tienda → Ajustes, se pueden reservar. La reserva es una compra normal (el
// cliente paga el total y sube su comprobante); en el pedido queda marcado
// cuántas unidades hay que pedir al proveedor y cuándo llegan.
// Sin imports del servidor: lo usan componentes cliente y las pruebas.

export const MAX_CART_QTY = 10;

export const DEFAULT_RESERVE = {
  // Mostrar «Reservar» en los perfumes sin stock (si no, solo «Agotado»).
  enabled: true,
  // Cuánto tarda en llegar una reserva (lo que demora el proveedor).
  daysMin: 7,
  daysMax: 15,
};

function wholeDays(value, fallback) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && String(value ?? '').trim() !== '' ? Math.max(0, Math.min(90, n)) : fallback;
}

/** La configuración de reservas, siempre completa y con días válidos. */
export function normalizeReserve(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const daysMin = wholeDays(value.daysMin, DEFAULT_RESERVE.daysMin);
  const daysMax = Math.max(daysMin, wholeDays(value.daysMax, Math.max(daysMin, DEFAULT_RESERVE.daysMax)));
  return { enabled: value.enabled !== false, daysMin, daysMax };
}

/** «7 a 15 días», «10 días», «1 día». */
export function reserveDaysText(reserve) {
  const { daysMin, daysMax } = normalizeReserve(reserve);
  if (daysMin === daysMax) return `${daysMax} ${daysMax === 1 ? 'día' : 'días'}`;
  return `${daysMin} a ${daysMax} días`;
}

/** Stock del almacén como número entero (nunca negativo). */
export function stockOf(perfume) {
  return Math.max(0, Math.floor(Number(perfume?.stock) || 0));
}

/**
 * Cómo se vende un perfume según su stock: 'disponible', 'reserva' (sin stock
 * pero se puede reservar) o 'agotado' (sin stock y las reservas apagadas).
 */
export function stockStatus(stock, reserve) {
  if (Math.floor(Number(stock) || 0) > 0) return 'disponible';
  return normalizeReserve(reserve).enabled ? 'reserva' : 'agotado';
}

/** Unidades que faltan en el almacén y hay que pedir al proveedor. */
export function reservedUnits(stock, qty) {
  const have = Math.max(0, Math.floor(Number(stock) || 0));
  return Math.max(0, Math.floor(Number(qty) || 0) - have);
}

/** Máximo de unidades en el carrito: con reservas, hasta 10; sin reservas, lo que hay. */
export function cartLimit(stock, reserve) {
  if (normalizeReserve(reserve).enabled) return MAX_CART_QTY;
  return Math.max(0, Math.min(MAX_CART_QTY, Math.floor(Number(stock) || 0)));
}

/** Mensaje si no se puede vender (reservas apagadas y falta stock); null si se puede. */
export function stockProblem(name, stock, qty, reserve) {
  if (normalizeReserve(reserve).enabled || reservedUnits(stock, qty) === 0) return null;
  const have = Math.max(0, Math.floor(Number(stock) || 0));
  if (have === 0) return `${name} está agotado.`;
  return `Solo ${have === 1 ? 'queda 1 unidad' : `quedan ${have} unidades`} de ${name}.`;
}

/**
 * Lo que se le dice al cliente de una línea del carrito o del pedido.
 * `available`: stock cuando se vio (undefined = no se sabe, p. ej. un decant).
 * null si no hay nada que avisar.
 */
export function reserveNote(available, qty, daysText) {
  if (available === undefined || available === null) return null;
  const missing = reservedUnits(available, qty);
  if (missing === 0) return null;
  const when = daysText ? ` · llega en ${daysText}` : '';
  if (missing >= qty) return `Reserva${when}`;
  return `${missing} en reserva${when}`;
}

/** Texto de una línea del pedido guardado (reserved_qty = unidades por pedir). */
export function orderItemReserveText(item) {
  const reserved = Math.max(0, Math.floor(Number(item?.reserved_qty ?? item?.reservedQty) || 0));
  if (!reserved) return null;
  const qty = Math.floor(Number(item?.quantity) || 0);
  return reserved >= qty ? 'Reserva' : `${reserved} en reserva`;
}

/** Disponibilidad para Google según stockStatus (datos estructurados y el feed de Merchant). */
export const SCHEMA_AVAILABILITY = {
  disponible: 'https://schema.org/InStock',
  reserva: 'https://schema.org/BackOrder',
  agotado: 'https://schema.org/OutOfStock',
};
export const FEED_AVAILABILITY = { disponible: 'in_stock', reserva: 'backorder', agotado: 'out_of_stock' };

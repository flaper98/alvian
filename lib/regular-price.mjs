import { roundPrice } from './pricing.mjs';

// «Precio regular» de la tienda: el precio de la boutique (tienda física).
// - Si el perfume está hoy en la boutique, es su precio real de ahí (no se toca).
// - Si todavía no está, es el precio online + 25%, terminado en 9, que es lo
//   que costará cuando se lleve a la boutique.
// El precio online (el que se cobra en la web) no cambia.

export const REGULAR_MARKUP_PERCENT = 25;

/** Precio regular de un perfume, o null si no tiene precio online. */
export function regularPrice(perfume, markupPercent = REGULAR_MARKUP_PERCENT) {
  const online = Number(perfume?.price);
  if (!(online > 0)) return null;
  const boutique = Number(perfume?.boutique_price);
  if (boutique > 0) return boutique;
  return roundPrice(online * (1 + markupPercent / 100), 'nueve');
}

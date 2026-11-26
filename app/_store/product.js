import { slugify } from '@/lib/slug';
import { regularPrice } from '@/lib/regular-price.mjs';

// La tienda vende todo como disponible, aunque el stock real sea 0: si falta,
// se compra al proveedor después del pedido. El stock real solo se usa en el
// panel. Este valor es solo el tope de unidades por perfume en el carrito.
export const STORE_MAX_QTY = 10;

/** Datos mínimos de un perfume para el carrito (se guardan en el navegador). */
export function toCartProduct(perfume) {
  return {
    id: perfume.id,
    name: perfume.name,
    price: Number(perfume.price),
    image: perfume.image_url,
    slug: slugify(perfume.name),
    stock: STORE_MAX_QTY,
  };
}

/**
 * Precio con el que se compara el precio online: el «Precio regular» (el de la
 * boutique si el perfume está ahí; si no, online + 25%). Ver lib/regular-price.mjs.
 * null si no es mayor que el precio de la web.
 */
export function referencePrice(perfume) {
  const price = Number(perfume.price);
  const regular = regularPrice(perfume);
  if (regular > price) return { kind: 'regular', value: regular };
  return null;
}

export function discountPercent(perfume) {
  const ref = referencePrice(perfume);
  if (!ref) return 0;
  return Math.round((1 - Number(perfume.price) / ref.value) * 100);
}

const CATEGORY_LABELS = { hombre: 'Para él', mujer: 'Para ella', unisex: 'Unisex' };

export function categoryLabel(category) {
  return CATEGORY_LABELS[category] || '';
}

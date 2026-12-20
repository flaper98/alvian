import { slugify } from '@/lib/slug';
import { regularPrice } from '@/lib/regular-price.mjs';
import { cartLimit, reserveDaysText, stockOf, stockStatus } from '@/lib/reserve.mjs';

/**
 * Datos mínimos de un perfume para el carrito (se guardan en el navegador).
 * Sin stock en el almacén sale «Agotado»; si las reservas están activas
 * (Tienda → Ajustes) se puede reservar: va al carrito igual y se avisa cuándo
 * llega. `reserve`: config.reserve. `stock` es el tope de unidades en el
 * carrito; `available`, lo que había en el almacén al verlo (el servidor lo
 * vuelve a revisar al confirmar el pedido).
 */
export function toCartProduct(perfume, reserve) {
  const available = stockOf(perfume);
  return {
    id: perfume.id,
    name: perfume.name,
    price: Number(perfume.price),
    image: perfume.image_url,
    slug: slugify(perfume.name),
    stock: cartLimit(available, reserve),
    available,
    status: stockStatus(available, reserve),
    reserveDays: reserveDaysText(reserve),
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

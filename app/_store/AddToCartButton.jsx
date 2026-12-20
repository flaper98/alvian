'use client';

import { useRouter } from 'next/navigation';
import { cartKey, useCart } from './CartProvider';
import { IconBag, IconCheck } from './icons';

/**
 * Botón "Agregar al carrito". `product` = { id, name, price, image, slug, stock,
 * status } (ver toCartProduct). `showAdded`: si el perfume ya está en el
 * carrito, el botón dice «Agregado ✓» (y otro clic suma uno más).
 * `openDrawer`: abre el panel del carrito al agregar. Un perfume agotado sin
 * reservas (status 'agotado') muestra «Agotado» y no se puede agregar.
 */
export default function AddToCartButton({
  product,
  qty = 1,
  className = 'btn-gold',
  label = 'Agregar al carrito',
  buyNow = false,
  compact = false,
  showAdded = false,
  openDrawer = true,
}) {
  const { add, items } = useCart();
  const router = useRouter();
  const added = showAdded && items.some((item) => cartKey(item) === cartKey(product));

  if (product.status === 'agotado') {
    return (
      <button type="button" className={`${className} is-disabled`} disabled>
        Agotado
      </button>
    );
  }

  return (
    <button
      type="button"
      className={`${className}${added ? ' is-added' : ''}`}
      aria-label={added ? `${product.name} ya está en tu carrito. Agregar otro` : undefined}
      onClick={() => {
        add(product, qty, { openDrawer: openDrawer && !buyNow });
        if (buyNow) router.push('/checkout');
      }}
    >
      {compact ? null : added ? <IconCheck size={16} /> : <IconBag size={18} />}
      {added ? 'Agregado' : label}
    </button>
  );
}

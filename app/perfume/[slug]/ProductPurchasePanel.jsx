'use client';

import { useEffect, useRef, useState } from 'react';
import { buildWhatsAppLink } from '@/lib/whatsapp';
import { formatMoney } from '@/lib/store-config';
import { reservedUnits } from '@/lib/reserve.mjs';
import AddToCartButton from '../../_store/AddToCartButton';
import { IconMinus, IconPlus } from '../../_store/icons';
import WhatsAppIcon from '../../WhatsAppIcon';

/**
 * Compra del perfume. Si vende decants, primero se elige el tamaño: el frasco
 * completo o un decant (3, 5, 10 ml…); cada uno va al carrito como línea propia.
 * Frasco sin stock en el almacén: si se puede reservar, los botones dicen
 * «Reservar» y se avisa cuándo llega; si no, solo «Agotado». Los decants salen
 * de los ml abiertos, así que no dependen del stock de frascos.
 */
export default function ProductPurchasePanel({ product: bottle, decants = [], bottleMl = null }) {
  const [quantity, setQuantity] = useState(1);
  const [showSticky, setShowSticky] = useState(false);
  const [size, setSize] = useState(null); // null = frasco completo; si no, ml del decant
  const panelRef = useRef(null);
  const decant = size == null ? null : decants.find((d) => d.ml === size);
  const product = decant
    ? {
        ...bottle,
        key: `${bottle.id}:${decant.ml}`,
        ml: decant.ml,
        name: `${bottle.name} · Decant ${decant.ml} ml`,
        price: decant.price,
        stock: 10,
        available: undefined,
        status: 'disponible',
      }
    : bottle;
  const maxQty = Math.max(1, Math.min(10, product.stock || 1));
  const total = product.price * quantity;
  const soldOut = product.status === 'agotado';
  const reserving = product.status === 'reserva';
  // Unidades que no hay en el almacén y se reservan (0 si hay, o si es decant).
  const missing = soldOut || product.available === undefined ? 0 : reservedUnits(product.available, quantity);
  const verb = reserving ? 'Reservar' : 'Agregar';

  // Barra fija inferior en móvil cuando el bloque de compra sale de la pantalla.
  useEffect(() => {
    const el = panelRef.current;
    if (!el || !('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver(([entry]) => {
      setShowSticky(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const consultHref = buildWhatsAppLink(
    soldOut
      ? `Hola, vengo desde su página web. Quiero el perfume "${product.name}". ¿Me avisan cuando vuelva a llegar?`
      : `Hola, vengo desde su página web. Tengo una consulta sobre el perfume "${product.name}" (${formatMoney(product.price)}).`,
  );

  return (
    <>
      <div className="product-purchase" ref={panelRef}>
        {decants.length > 0 ? (
          <div className="size-picker" role="radiogroup" aria-label="Tamaño">
            {[{ ml: null, price: bottle.price }, ...decants].map((option) => {
              const active = option.ml === size;
              return (
                <button
                  key={option.ml ?? 'frasco'}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`size-option${active ? ' is-on' : ''}`}
                  onClick={() => setSize(option.ml)}
                >
                  <span>{option.ml == null ? `Frasco${bottleMl ? ` ${bottleMl} ml` : ''}` : `Decant ${option.ml} ml`}</span>
                  <strong>{formatMoney(option.price)}</strong>
                </button>
              );
            })}
          </div>
        ) : null}
        {decant ? (
          <p className="size-note">
            Decant: la misma fragancia, fraccionada en un frasquito de vidrio con atomizador. Ideal para probarlo antes
            de comprar el frasco.
          </p>
        ) : null}
        {soldOut ? (
          <p className="stock-note is-out">
            <strong>Agotado por ahora.</strong> Escríbenos por WhatsApp y te avisamos cuando vuelva.
          </p>
        ) : missing > 0 ? (
          <p className="stock-note" role="status">
            {reserving ? (
              <>
                <strong>Agotado en almacén, pero puedes reservarlo.</strong> Pagas hoy, lo pedimos para ti y te llega
                en {product.reserveDays}, más el tiempo de envío.
              </>
            ) : (
              <>
                <strong>
                  {product.available === 1 ? 'Queda 1' : `Quedan ${product.available}`} en almacén.
                </strong>{' '}
                {missing === 1 ? 'La otra se reserva y llega' : `Las otras ${missing} se reservan y llegan`} en{' '}
                {product.reserveDays}.
              </>
            )}
          </p>
        ) : null}
        {soldOut ? null : (
          <div className="purchase-row">
            <div className="qty qty-lg" aria-label="Cantidad">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                aria-label="Quitar uno"
                disabled={quantity <= 1}
              >
                <IconMinus size={18} />
              </button>
              <span aria-live="polite">{quantity}</span>
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.min(maxQty, q + 1))}
                aria-label="Agregar uno"
                disabled={quantity >= maxQty}
              >
                <IconPlus size={18} />
              </button>
            </div>
            <AddToCartButton
              product={product}
              qty={quantity}
              className="btn-gold btn-lg purchase-add"
              label={`${verb} · ${formatMoney(total)}`}
            />
          </div>
        )}
        <AddToCartButton
          product={product}
          qty={quantity}
          buyNow
          compact
          className="btn-dark btn-lg btn-block"
          label={reserving ? 'Reservar ahora' : 'Comprar ahora'}
        />
        <a className="btn-wa-outline btn-block" href={consultHref} target="_blank" rel="noopener noreferrer">
          <WhatsAppIcon width={18} height={18} />
          {soldOut ? 'Avísame cuando vuelva' : '¿Dudas? Pregúntanos por WhatsApp'}
        </a>
      </div>

      <div className={`sticky-buy${showSticky ? ' show' : ''}`} aria-hidden={!showSticky}>
        <div className="sticky-buy-info">
          <strong>{product.name}</strong>
          <span>{formatMoney(product.price)}</span>
        </div>
        <AddToCartButton product={product} qty={quantity} className="btn-gold" label={verb} />
      </div>
    </>
  );
}

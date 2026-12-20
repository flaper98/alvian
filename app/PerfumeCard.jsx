import Link from 'next/link';
import { formatMoney } from '@/lib/store-config';
import { perfumeBrand } from '@/lib/brands';
import AddToCartButton from './_store/AddToCartButton';
import HoverVideo from './_store/HoverVideo';
import ProductImage from './_store/ProductImage';
import { toCartProduct, discountPercent, categoryLabel, referencePrice } from './_store/product';

const NEW_DAYS = 30;

/**
 * Tarjeta de producto de la tienda: foto cuadrada con fondo tenue, etiquetas
 * (Top ventas = destacado, % frente al precio regular, Nuevo), género, nombre,
 * marca, precio online + precio regular y botón «Agregar» que pasa a «Agregado».
 * Sin stock en el almacén: etiqueta «Agotado» y botón «Reservar» (o «Agotado»
 * apagado si las reservas están desactivadas). `reserve`: config.reserve.
 */
export default function PerfumeCard({ perfume, reserve, preload = false }) {
  const product = toCartProduct(perfume, reserve);
  const out = product.status !== 'disponible';
  const href = `/perfume/${product.slug}`;
  const off = discountPercent(perfume);
  // Precio online + «Precio regular» (el de la boutique; ver lib/regular-price.mjs).
  const ref = referencePrice(perfume);
  const brand = perfumeBrand(perfume);
  const isNew =
    perfume.created_at &&
    Date.now() - new Date(perfume.created_at).getTime() < NEW_DAYS * 24 * 60 * 60 * 1000;
  const label = categoryLabel(perfume.category);

  return (
    <article className={`pc-card${out ? ' is-out' : ''}`} data-hover-video={perfume.video_url ? '' : undefined}>
      {/* La foto lleva al mismo lugar que el nombre: se salta con el teclado. */}
      <Link href={href} className="pc-media" tabIndex={-1} aria-hidden="true">
        <span className="pc-badges">
          {perfume.featured ? <span className="pc-badge pc-badge-top">Top ventas</span> : null}
          {off ? <span className="pc-badge pc-badge-off">-{off}%</span> : null}
          {isNew ? <span className="pc-badge pc-badge-new">Nuevo</span> : null}
          {out ? <span className="pc-badge pc-badge-out">Agotado</span> : null}
        </span>
        <span className="pc-photo">
          <ProductImage
            src={perfume.image_url}
            alt={`Perfume ${perfume.name}`}
            sizes="(max-width: 760px) 45vw, 260px"
            className="pc-img"
            preload={preload}
          />
        </span>
        {perfume.video_url ? <HoverVideo src={perfume.video_url} className="sf-card-video" /> : null}
      </Link>
      <div className="pc-body">
        {label ? <span className="pc-gender">{label}</span> : null}
        <h3 className="pc-name">
          <Link href={href}>{perfume.name}</Link>
        </h3>
        {brand ? <span className="pc-brand">{brand}</span> : null}
        <div className="pc-price">
          <strong>{formatMoney(perfume.price)}</strong>
          {ref ? <span className="sf-online">Online</span> : null}
        </div>
        {ref ? (
          <p className="pc-regular">
            Precio regular <span>{formatMoney(ref.value)}</span>
          </p>
        ) : null}
        <AddToCartButton
          product={product}
          className={product.status === 'reserva' ? 'pc-add is-reserve' : 'pc-add'}
          label={product.status === 'reserva' ? 'Reservar' : 'Agregar'}
          showAdded
          openDrawer={false}
        />
      </div>
    </article>
  );
}

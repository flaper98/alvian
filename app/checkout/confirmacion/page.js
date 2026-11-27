import { notFound } from 'next/navigation';
import { getStoreConfig, getWebOrderByToken } from '@/lib/store-db';
import { DEFAULT_STORE_CONFIG } from '@/lib/store-config';
import { orderMessageFromOrder } from '@/lib/checkout-whatsapp.mjs';
import { buildWhatsAppLink } from '@/lib/whatsapp';
import ClearCart from '../../_store/ClearCart';
import MetaPixelPurchase from '../../_store/MetaPixelPurchase';
import GooglePurchaseEvent from '../../_store/GooglePurchaseEvent';
import ConfirmationView from './ConfirmationView';
import OpenWhatsApp from './OpenWhatsApp';
import '../checkout.css';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: '¡Listo! Confirma tu pedido',
  robots: { index: false, follow: false },
};

/** Para el evento de compra de Google: solo montos y productos, sin datos del cliente. */
function purchaseEventData(order) {
  return {
    code: order.code,
    subtotal: Number(order.subtotal) || 0,
    shipping: Number(order.shipping_cost) || 0,
    items: (order.items || []).map((item) => ({
      item_id: String(item.perfume_id || item.name),
      item_name: item.name,
      price: Number(item.unit_price) || 0,
      quantity: Number(item.quantity) || 1,
    })),
  };
}

/**
 * Paso «¡Listo!»: el pedido ya está guardado («Esperando WhatsApp»). Vacía el
 * carrito, abre WhatsApp con el mensaje (solo al llegar del checkout) y deja
 * el botón para abrirlo de nuevo. `t` es la clave del pedido: sin ella no se
 * muestran sus datos.
 */
export default async function ConfirmacionPage({ searchParams }) {
  const { pedido, t, abrir } = await searchParams;
  let order = null;
  try {
    order = await getWebOrderByToken(String(pedido || '').toUpperCase(), String(t || ''));
  } catch (error) {
    order = null;
  }
  if (!order) notFound();

  const config = await getStoreConfig().catch(() => DEFAULT_STORE_CONFIG);
  const message = orderMessageFromOrder(order);
  const waHref = buildWhatsAppLink(message);

  return (
    <ConfirmationView code={order.code} message={message} waHref={waHref} business={config.business}>
      <ClearCart />
      <MetaPixelPurchase order={order} />
      <GooglePurchaseEvent order={purchaseEventData(order)} />
      <OpenWhatsApp href={waHref} open={abrir === '1'} />
    </ConfirmationView>
  );
}

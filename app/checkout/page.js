import { getStoreConfig } from '@/lib/store-db';
import { DEFAULT_STORE_CONFIG } from '@/lib/store-config';
import { activeShippingOptions } from '@/lib/shipping.mjs';
import { CheckoutFooter } from '../_store/CheckoutHeader';
import { CheckoutTop } from './CheckoutChrome';
import CheckoutForm from './CheckoutForm';
import './checkout.css';

export const metadata = {
  title: 'Finalizar pedido',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function CheckoutPage() {
  // Pie (razón social y RUC), formas de entrega y medios de pago; si la base no responde, igual se puede pedir.
  const config = await getStoreConfig().catch(() => DEFAULT_STORE_CONFIG);
  return (
    <div className="chk-root">
      <CheckoutTop />
      <main className="chk-main">
        {/* La barra de pasos va dentro del formulario: el paso cambia en el navegador.
            Las formas de entrega y los medios de pago salen de /admin/tienda (Envíos y Pagos). */}
        <CheckoutForm
          payment={config.payment}
          shippingOptions={activeShippingOptions(config.shipping.options)}
          freeFrom={Number(config.shipping.freeFrom) || 0}
        />
      </main>
      <CheckoutFooter business={config.business} />
    </div>
  );
}

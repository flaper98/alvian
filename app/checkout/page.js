import { getStoreConfig } from '@/lib/store-db';
import { DEFAULT_STORE_CONFIG } from '@/lib/store-config';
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
  // Pie (razón social y RUC) y medios de pago; si la base no responde, igual se puede pedir.
  const config = await getStoreConfig().catch(() => DEFAULT_STORE_CONFIG);
  return (
    <div className="chk-root">
      <CheckoutTop />
      <main className="chk-main">
        {/* La barra de pasos va dentro del formulario: el paso cambia en el navegador.
            Los medios de pago salen de /admin/tienda → Pagos. */}
        <CheckoutForm payment={config.payment} />
      </main>
      <CheckoutFooter business={config.business} />
    </div>
  );
}

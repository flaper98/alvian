import { getStoreConfig } from '@/lib/store-db';
import { DEFAULT_STORE_CONFIG } from '@/lib/store-config';
import { CheckoutFooter } from '../_store/CheckoutHeader';
import { CheckoutStepBar, CheckoutTop } from './CheckoutChrome';
import CheckoutForm from './CheckoutForm';
import './checkout.css';

export const metadata = {
  title: 'Finalizar pedido',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function CheckoutPage() {
  // Solo para el pie (razón social y RUC); si la base no responde, igual se puede pedir.
  const config = await getStoreConfig().catch(() => DEFAULT_STORE_CONFIG);
  return (
    <div className="chk-root">
      <CheckoutTop />
      <main className="chk-main">
        <CheckoutStepBar current={1} />
        <CheckoutForm />
      </main>
      <CheckoutFooter business={config.business} />
    </div>
  );
}

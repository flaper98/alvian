import { getPerfumeStockMap, getStoreConfig } from '@/lib/store-db';
import { DEFAULT_STORE_CONFIG } from '@/lib/store-config';
import { activeShippingOptions } from '@/lib/shipping.mjs';
import { getCurrentCustomer } from '@/lib/customer-session';
import AccountForms from '../cuenta/AccountForms';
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
  // Si en Tienda se pide cuenta para comprar, primero crea su cuenta o ingresa (vuelve aquí).
  const customer = await getCurrentCustomer();
  const mustLogin = config.accounts?.required !== false && !customer;
  // Stock de ahora en el almacén: el resumen avisa qué perfumes van en reserva.
  const stockById = mustLogin ? {} : await getPerfumeStockMap().catch(() => ({}));
  return (
    <div className="chk-root">
      <CheckoutTop />
      <main className="chk-main">
        {/* La barra de pasos va dentro del formulario: el paso cambia en el navegador.
            Las formas de entrega y los medios de pago salen de /admin/tienda (Envíos y Pagos). */}
        {mustLogin ? (
          <div className="acct-narrow">
            <AccountForms
              next="/checkout"
              title="Para comprar, crea tu cuenta"
              lead="Es un solo paso: así guardamos tus datos y sigues tus pedidos en «Mi cuenta». Si ya tienes una, ingresa."
            />
          </div>
        ) : (
          <CheckoutForm
            payment={config.payment}
            shippingOptions={activeShippingOptions(config.shipping.options)}
            freeFrom={Number(config.shipping.freeFrom) || 0}
            customer={customer ? { name: customer.name, phone: customer.phone, doc: customer.doc || '', email: customer.email } : null}
            reserve={config.reserve}
            stockById={stockById}
          />
        )}
      </main>
      <CheckoutFooter business={config.business} />
    </div>
  );
}

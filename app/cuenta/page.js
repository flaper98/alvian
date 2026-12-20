import Link from 'next/link';
import { getCurrentCustomer } from '@/lib/customer-session';
import { listCustomerOrders } from '@/lib/customers-db';
import { logoutCustomerAction } from '@/lib/customer-actions';
import { safeNext } from '@/lib/customers.mjs';
import { ORDER_STATUSES, formatMoney } from '@/lib/store-config';
import SiteHeader from '../_store/SiteHeader';
import SiteFooter from '../SiteFooter';
import AccountForms from './AccountForms';
import AccountSettings from './AccountSettings';
import '../checkout/checkout.css';

export const metadata = {
  title: 'Mi cuenta',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const dateFmt = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeZone: 'America/Lima' });

/**
 * Mi cuenta: sin sesión, crear cuenta o ingresar (`?next=` dice a dónde
 * volver, `?modo=ingresar` abre esa pestaña). Con sesión: sus pedidos, sus
 * datos, cambiar contraseña y salir.
 */
export default async function CuentaPage({ searchParams }) {
  const { next, modo } = await searchParams;
  const customer = await getCurrentCustomer();
  const orders = customer ? await listCustomerOrders(customer.id).catch(() => []) : [];

  return (
    <>
      <SiteHeader />
      <main className="chk-root chk-embed">
        <div className="chk-main acct-main">
          {customer ? (
            <>
              <header className="acct-hello">
                <div>
                  <h1 className="chk-h2">Hola, {customer.name.split(' ')[0]}</h1>
                  <p className="chk-step-lead">{customer.email}</p>
                </div>
                <form action={logoutCustomerAction}>
                  <button type="submit" className="chk-btn chk-btn-outline acct-logout">
                    Cerrar sesión
                  </button>
                </form>
              </header>

              <section className="chk-card acct-box" aria-labelledby="acct-orders">
                <h2 className="chk-h2 acct-box-title" id="acct-orders">
                  Mis pedidos
                </h2>
                {orders.length ? (
                  <ul className="acct-orders">
                    {orders.map((order) => (
                      <li key={order.id} className="acct-order">
                        <div className="acct-order-main">
                          <strong>{order.code}</strong>
                          <span className={`acct-status is-${order.status}`}>
                            {ORDER_STATUSES[order.status] || order.status}
                          </span>
                          <span className="acct-order-meta">
                            {dateFmt.format(new Date(order.created_at))} · {order.units}{' '}
                            {order.units === 1 ? 'producto' : 'productos'} · {formatMoney(order.total)}
                          </span>
                          {order.names ? <span className="acct-order-names">{order.names}</span> : null}
                        </div>
                        <div className="acct-order-actions">
                          {order.status === 'pendiente_comprobante' ? (
                            <Link className="chk-btn" href={`/checkout/pago?pedido=${order.code}&t=${order.token}`}>
                              Subir comprobante
                            </Link>
                          ) : null}
                          <Link className="chk-btn chk-btn-outline" href={`/pedido/${order.code}?t=${order.token}`}>
                            Ver pedido
                          </Link>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="chk-step-lead">
                    Todavía no tienes pedidos.{' '}
                    <Link className="chk-link" href="/#catalogo">
                      Ver perfumes
                    </Link>
                  </p>
                )}
              </section>

              <AccountSettings customer={customer} />
            </>
          ) : (
            <div className="acct-narrow">
              <AccountForms
                next={safeNext(next, '/cuenta')}
                mode={modo === 'ingresar' ? 'ingresar' : 'registro'}
                lead="Con tu cuenta ves tus pedidos y compras más rápido."
              />
            </div>
          )}
        </div>
      </main>
      <SiteFooter />
    </>
  );
}

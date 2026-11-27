import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getWebOrderByToken } from '@/lib/store-db';
import SiteHeader from '../../_store/SiteHeader';
import SiteFooter from '../../SiteFooter';
import OrderView from '../../_store/OrderView';
import { IconCheck } from '../../_store/icons';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Tu pedido',
  robots: { index: false, follow: false },
};

/**
 * Estado de un pedido (con su clave `t`). La confirmación de un pedido recién
 * hecho está en /checkout/confirmacion.
 */
export default async function PedidoPage({ params, searchParams }) {
  const { code } = await params;
  const { t } = await searchParams;
  let order = null;
  try {
    order = await getWebOrderByToken(String(code), String(t || ''));
  } catch (error) {
    order = null;
  }
  if (!order) notFound();

  return (
    <>
      <SiteHeader />
      <section className="store-section">
        <div className="wrap narrow">
          <div className="thanks">
            <span className="thanks-ic">
              <IconCheck size={30} />
            </span>
            <h1 className="h2">Pedido {order.code}</h1>
            <p className="muted small">
              Sigue el estado de tu pedido aquí o en <Link href="/seguimiento">Mi pedido</Link>.
            </p>
          </div>
          <OrderView order={order} />
        </div>
      </section>
      <SiteFooter />
    </>
  );
}

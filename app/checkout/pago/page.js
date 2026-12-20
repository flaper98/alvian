import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getStoreConfig, getWebOrderByToken } from '@/lib/store-db';
import { DEFAULT_STORE_CONFIG, PAYMENT_METHODS, formatMoney } from '@/lib/store-config';
import { agencyLabel, deliveryOfOrder } from '@/lib/shipping.mjs';
import { optionsForOrder, paidMessage } from '@/lib/checkout-payment.mjs';
import { buildWhatsAppLink } from '@/lib/whatsapp';
import ClearCart from '../../_store/ClearCart';
import MetaPixelPurchase from '../../_store/MetaPixelPurchase';
import GooglePurchaseEvent from '../../_store/GooglePurchaseEvent';
import { CheckoutFooter } from '../../_store/CheckoutHeader';
import { CHECKOUT_STEPS, CheckoutStepBar, CheckoutTop, IconChatBubble } from '../CheckoutChrome';
import PayMark from '../PayMark';
import { purchaseEventData } from '../purchase-event';
import CopyField from './CopyField';
import VoucherUpload from './VoucherUpload';
import '../checkout.css';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Paga tu pedido',
  robots: { index: false, follow: false },
};

const PAID = ['pagado', 'preparando', 'enviado', 'entregado'];

const TEXTS = {
  transfer: { title: 'Detalles de la transferencia', lead: 'Transfiere el total y sube tu comprobante.' },
  yape: { title: 'Paga con Yape o Plin', lead: 'Escanea el QR o yapea al número, y sube tu comprobante.' },
  contraentrega: { title: 'Pagas al recibir', lead: 'Te escribimos por WhatsApp para coordinar la entrega.' },
};

/** Los datos para pagar con una opción (cuenta y CCI, o QR y número). */
function PayDetails({ option }) {
  return (
    <div className="chk-pay-box">
      <div className="chk-pay-box-head">
        <PayMark option={option} />
        <span className="chk-pay-text">
          <span className="chk-pay-title">{option.title}</span>
          {option.holder ? (
            <span className="chk-pay-sub">
              {option.method === 'contraentrega' ? option.holder : `A nombre de ${option.holder}`}
            </span>
          ) : null}
        </span>
      </div>
      {option.method === 'yape' ? (
        <div className="chk-pay-yape">
          {option.qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="chk-pay-qr" src={option.qr} alt={`QR de Yape de ${option.holder || 'Alvian'}`} />
          ) : null}
          <CopyField label="Número de Yape o Plin" value={option.number} copyValue={option.number.replace(/\D/g, '')} />
        </div>
      ) : null}
      {option.method === 'transfer' ? (
        <>
          {option.account ? (
            <CopyField label="Número de cuenta" value={option.account} copyValue={option.account.replace(/\D/g, '')} />
          ) : null}
          {option.cci ? <CopyField label="CCI (desde otro banco)" value={option.cci} copyValue={option.cci.replace(/\D/g, '')} /> : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * Después de «Confirmar y pagar»: el pedido ya está guardado («Por
 * confirmar»). Muestra los datos para pagar (cuentas o Yape), deja subir el
 * comprobante y lleva a «Ver mi pedido». `t` es la clave del pedido: sin ella
 * no se muestran sus datos. Se puede volver desde /pedido/<código>.
 */
export default async function PagoPage({ searchParams }) {
  const { pedido, t } = await searchParams;
  let order = null;
  try {
    order = await getWebOrderByToken(String(pedido || '').toUpperCase(), String(t || ''));
  } catch (error) {
    order = null;
  }
  if (!order) notFound();
  if (order.payment_method === 'whatsapp') redirect(`/checkout/confirmacion?pedido=${order.code}&t=${order.token}`);

  const config = await getStoreConfig().catch(() => DEFAULT_STORE_CONFIG);
  const delivery = deliveryOfOrder(order);
  const options = optionsForOrder(config.payment, delivery.type, order.payment_method);
  const texts = TEXTS[order.payment_method] || TEXTS.transfer;
  const paid = PAID.includes(order.status);
  const cancelled = order.status === 'cancelado';
  const methodTitle = options[0]?.title || PAYMENT_METHODS[order.payment_method] || 'transferencia';
  const waHref = buildWhatsAppLink(paidMessage({ code: order.code, total: order.total, title: methodTitle }));
  const orderHref = `/pedido/${order.code}?t=${order.token}`;
  const count = order.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);

  return (
    <div className="chk-root">
      <ClearCart />
      <MetaPixelPurchase order={order} />
      <GooglePurchaseEvent order={purchaseEventData(order)} />
      <CheckoutTop />
      <main className="chk-main">
        <CheckoutStepBar current={CHECKOUT_STEPS.length} />
        <div className="chk-layout">
          <div className="chk-col-main">
            <section className="chk-card chk-step-card chk-pay" aria-labelledby="chk-pay-page-title">
              <header className="chk-step-head">
                <p className="chk-done-code">PEDIDO {order.code}</p>
                <h1 className="chk-h2" id="chk-pay-page-title">
                  {paid ? '¡Tu pago está confirmado!' : cancelled ? 'Este pedido fue cancelado' : texts.title}
                </h1>
                {!paid && !cancelled ? <p className="chk-step-lead">{texts.lead}</p> : null}
              </header>

              {paid || cancelled ? (
                <p className="chk-info">
                  {paid
                    ? 'Ya validamos tu pago. Sigue el estado de tu pedido en «Ver mi pedido».'
                    : 'Si tienes dudas, escríbenos por WhatsApp.'}
                </p>
              ) : (
                <>
                  <div className="chk-pay-total">
                    <CopyField
                      label="Total a pagar"
                      value={formatMoney(order.total)}
                      copyValue={Number(order.total).toFixed(2)}
                    />
                  </div>

                  {options.length ? (
                    options.map((option) => <PayDetails option={option} key={option.id} />)
                  ) : (
                    <p className="chk-note">Escríbenos por WhatsApp y te pasamos los datos para pagar.</p>
                  )}

                  {order.payment_method !== 'contraentrega' ? (
                    <>
                      <p className="chk-note is-blue">
                        Tu pedido ya fue creado y queda pendiente hasta que validemos tu pago.
                      </p>
                      <VoucherUpload code={order.code} token={order.token} initialUrl={order.voucher_url || ''} />
                      <p className="chk-note is-amber">
                        Si cierras esta página, vuelve a ella desde «Ver mi pedido» o desde{' '}
                        <Link href="/seguimiento" className="chk-link">
                          Mi pedido
                        </Link>{' '}
                        con tu código <strong>{order.code}</strong> y tu celular.
                      </p>
                    </>
                  ) : null}
                </>
              )}

              <div className="chk-nav chk-pay-actions">
                {!paid && !cancelled && order.payment_method !== 'contraentrega' ? (
                  <a className="chk-btn chk-btn-outline" href={waHref} target="_blank" rel="noopener noreferrer">
                    <IconChatBubble size={20} />
                    <span>Enviar comprobante por WhatsApp</span>
                  </a>
                ) : null}
                <Link className="chk-btn" href={orderHref}>
                  Ver mi pedido
                </Link>
              </div>
            </section>
          </div>

          <aside className="chk-col-side" aria-labelledby="chk-pay-summary">
            <h2 className="chk-h2" id="chk-pay-summary">
              Tu pedido
            </h2>
            <section className="chk-card chk-summary">
              <ul className="chk-pay-items">
                {order.items.map((item) => (
                  <li key={item.id}>
                    <span>
                      {item.quantity} × {item.name}
                    </span>
                    <span>{formatMoney(item.line_total)}</span>
                  </li>
                ))}
              </ul>
              <dl className="chk-sum-list">
                <div className="chk-sum-row">
                  <dt>Productos ({count})</dt>
                  <dd>{formatMoney(order.subtotal)}</dd>
                </div>
                <div className={`chk-sum-row chk-sum-ship${Number(order.shipping_cost) > 0 ? ' is-cost' : ''}`}>
                  <dt>Envío</dt>
                  <dd>{Number(order.shipping_cost) > 0 ? formatMoney(order.shipping_cost) : 'Gratis'}</dd>
                </div>
                <div className="chk-sum-row chk-sum-total">
                  <dt>Total</dt>
                  <dd>{formatMoney(order.total)}</dd>
                </div>
              </dl>
              <div className="chk-pay-ship">
                <strong>{delivery.name}</strong>
                {delivery.type === 'agencia' ? (
                  <>
                    <span>
                      {delivery.courier || 'Agencia'} a{' '}
                      {[order.district, order.province, order.department].filter(Boolean).join(', ')}
                    </span>
                    {order.reference ? (
                      <span>
                        {agencyLabel(delivery.courier)}: {order.reference}
                      </span>
                    ) : null}
                  </>
                ) : null}
                {delivery.type === 'domicilio' ? (
                  <>
                    {order.address ? <span>{[order.address, order.district].filter(Boolean).join(', ')}</span> : null}
                    {order.reference ? <span>Referencia: {order.reference}</span> : null}
                  </>
                ) : null}
              </div>
            </section>
          </aside>
        </div>
      </main>
      <CheckoutFooter business={config.business} />
    </div>
  );
}

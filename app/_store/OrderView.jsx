import { buildWhatsAppLink } from '@/lib/whatsapp';
import { ORDER_FLOW, ORDER_STATUSES, PAYMENT_METHODS, formatMoney, orderFlowIndex } from '@/lib/store-config';
import { SHALOM_TRACK_URL, SHIPMENT_STATUSES } from '@/lib/shalom';
import WhatsAppIcon from '../WhatsAppIcon';
import { orderItemReserveText } from '@/lib/reserve.mjs';
import { IconTruck } from './icons';

export default function OrderView({ order }) {
  const idx = orderFlowIndex(order.status);
  return (
    <div className="order-box">
      <div className="order-top">
        <div>
          <p className="muted small">Pedido</p>
          <p className="order-code">{order.code}</p>
        </div>
        <span className={`status status-${order.status}`}>
          {ORDER_STATUSES[order.status] || order.status}
        </span>
      </div>

      {order.status === 'cancelado' ? (
        <p className="alert alert-error">
          Este pedido fue cancelado. Si tienes dudas, escríbenos por WhatsApp.
        </p>
      ) : (
        <ol className="timeline">
          {ORDER_FLOW.map((st, i) => (
            <li key={st} className={`${idx >= 0 && i <= idx ? 'done' : ''} ${i === idx ? 'now' : ''}`}>
              <span className="dot" />
              {ORDER_STATUSES[st]}
            </li>
          ))}
        </ol>
      )}

      {order.shipments?.map((shipment) => (
        <div className="tracking shalom-tracking" key={shipment.id}>
          <IconTruck size={22} />
          <div>
            <strong>Envío por Shalom · {SHIPMENT_STATUSES[shipment.status] || shipment.status}</strong>
            <p>
              N° de orden: <b>{shipment.order_number}</b> · Código: <b>{shipment.order_code}</b>
              {shipment.destination ? `\nAgencia de destino: ${shipment.destination}` : ''}
              {shipment.status === 'en_destino' ? '\n¡Ya puedes recogerlo con tu DNI!' : ''}
            </p>
            <a href={SHALOM_TRACK_URL} target="_blank" rel="noopener noreferrer">
              Rastrear en Shalom ↗
            </a>
          </div>
        </div>
      ))}

      {order.tracking ? (
        <div className="tracking">
          <IconTruck size={22} />
          <div>
            <strong>Seguimiento del envío</strong>
            <p>{order.tracking}</p>
          </div>
        </div>
      ) : null}

      <div className="order-items">
        {order.items.map((item) => (
          <div className="row-between" key={item.id ?? item.name}>
            <span>
              {item.quantity} × {item.name}
              {/* Sin stock en el almacén al comprar: se pidió al proveedor. */}
              {orderItemReserveText(item) ? <span className="order-reserve">{orderItemReserveText(item)}</span> : null}
            </span>
            <span>{formatMoney(item.line_total ?? item.lineTotal)}</span>
          </div>
        ))}
        <div className="row-between muted">
          <span>Envío · {order.shipping_name}</span>
          <span>{Number(order.shipping_cost) > 0 ? formatMoney(order.shipping_cost) : 'Gratis'}</span>
        </div>
        <div className="row-between total">
          <span>Total</span>
          <strong>{formatMoney(order.total)}</strong>
        </div>
      </div>
      <p className="muted small">
        Entrega: {[order.district, order.province, order.department].filter(Boolean).join(', ') || order.shipping_name} · Pago:{' '}
        {PAYMENT_METHODS[order.payment_method] || order.payment_method}
      </p>
      {/* Pago por Yape/Plin o transferencia sin comprobante o sin validar: vuelve a los datos para pagar y al comprobante. */}
      {['pendiente', 'pendiente_comprobante'].includes(order.status) &&
      ['yape', 'transfer'].includes(order.payment_method) &&
      order.token ? (
        <a className="btn-dark" href={`/checkout/pago?pedido=${order.code}&t=${order.token}`}>
          {order.voucher_url ? 'Ver mi pago' : 'Pagar y subir comprobante'}
        </a>
      ) : null}
      <a
        className="btn-wa-outline"
        href={buildWhatsAppLink(`Hola, consulto por mi pedido ${order.code}`)}
        target="_blank"
        rel="noopener noreferrer"
      >
        <WhatsAppIcon width={18} height={18} /> Consultar por WhatsApp
      </a>
    </div>
  );
}

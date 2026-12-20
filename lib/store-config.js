// Configuración de la tienda online (pagos, envíos, anuncio, datos legales).
// Los datos de pago (Yape, cuentas) salen al final del checkout para que el
// cliente pague y suba su comprobante (lib/checkout-payment.mjs), en tus
// comprobantes y en la ficha del producto. Las formas de entrega
// (lib/shipping.mjs) son el primer paso del checkout y salen también en el
// carrito, la ficha del producto y Google.
// Se guarda como JSON en la tabla `settings` (clave "store_config") y se edita
// desde /admin/tienda. Estos son los valores por defecto hasta que se guarde algo.
// Este archivo no importa nada del servidor: lo pueden usar componentes cliente.

import { DEFAULT_SHIPPING_OPTIONS, normalizeShippingOptions } from './shipping.mjs';
import { DEFAULT_RESERVE, normalizeReserve } from './reserve.mjs';

export const DEFAULT_STORE_CONFIG = {
  announce: {
    enabled: true,
    text: 'Entrega GRATIS en Pucallpa · Envíos a todo el Perú · Paga con Yape o Plin',
  },
  payment: {
    yapeEnabled: true,
    yapeNumber: '994 379 917',
    yapeName: 'Alvian Perfumes',
    yapeQr: '',
    transferEnabled: false,
    banks: [{ bank: 'BCP', account: '', cci: '', holder: '' }],
    cashOnDeliveryEnabled: true,
    // «Coordinar el pago por WhatsApp» en el selector de pago.
    whatsappEnabled: true,
  },
  shipping: {
    // Formas de entrega del checkout (ver lib/shipping.mjs).
    options: DEFAULT_SHIPPING_OPTIONS,
    freeFrom: 0,
  },
  accounts: {
    // El cliente debe crear su cuenta (o ingresar) antes de comprar (/cuenta).
    required: true,
  },
  // Perfumes sin stock en almacén: «Agotado» y, si está activado, «Reservar»
  // (paga el total y lo pides al proveedor; ver lib/reserve.mjs).
  reserve: DEFAULT_RESERVE,
  business: {
    razonSocial: '',
    ruc: '',
    address: 'Pucallpa, Ucayali, Perú',
    email: '',
    hours: 'Lun – Sáb: 9:00 – 20:00',
  },
  marketing: {
    // ID del Pixel de Meta (Facebook/Instagram Ads). Editable en
    // /admin/tienda sin tocar código ni variables de entorno.
    metaPixelId: '1098750579283252',
  },
};

function isPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

/** Mezcla lo guardado sobre los valores por defecto (así nuevas claves nunca faltan). */
export function mergeStoreConfig(saved) {
  const out = {};
  for (const [section, defaults] of Object.entries(DEFAULT_STORE_CONFIG)) {
    const current = isPlainObject(saved?.[section]) ? saved[section] : {};
    out[section] = { ...defaults };
    for (const [key, value] of Object.entries(current)) {
      if (key in defaults && value !== undefined && value !== null) out[section][key] = value;
    }
  }
  // Las opciones de envío de antes (sin tipo) se convierten a las de ahora.
  out.shipping.options = normalizeShippingOptions(out.shipping.options);
  out.shipping.freeFrom = Math.max(0, Number(out.shipping.freeFrom) || 0);
  out.reserve = normalizeReserve(out.reserve);
  return out;
}

export const ORDER_STATUSES = {
  // Eligió Yape/Plin o transferencia pero aún no sube su comprobante: el
  // pedido recién cuenta cuando lo sube (pasa a «Por confirmar»).
  pendiente_comprobante: 'Esperando comprobante',
  // Pedido hecho en la web: falta que el cliente mande el mensaje por WhatsApp.
  pendiente_whatsapp: 'Esperando WhatsApp',
  pendiente: 'Por confirmar',
  pagado: 'Pago confirmado',
  preparando: 'Preparando',
  enviado: 'Enviado',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
};

export const ORDER_FLOW = ['pendiente', 'pagado', 'preparando', 'enviado', 'entregado'];

/** Paso de ORDER_FLOW en el que va un pedido («Esperando WhatsApp» y «Esperando comprobante» cuentan como «Por confirmar»). */
export function orderFlowIndex(status) {
  return ORDER_FLOW.indexOf(['pendiente_whatsapp', 'pendiente_comprobante'].includes(status) ? 'pendiente' : status);
}

export const PAYMENT_METHODS = {
  whatsapp: 'Se coordina por WhatsApp',
  yape: 'Yape / Plin',
  transfer: 'Transferencia bancaria',
  contraentrega: 'Pago contra entrega',
};

export function formatMoney(value) {
  const n = Number(value) || 0;
  return `S/ ${n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

/** Con qué se puede pagar (se coordina por WhatsApp): "Yape o Plin, transferencia". */
export function paymentMethodsText(payment) {
  return (
    [
      payment?.yapeEnabled ? 'Yape o Plin' : null,
      payment?.transferEnabled ? 'transferencia' : null,
      payment?.cashOnDeliveryEnabled ? 'contra entrega (Pucallpa)' : null,
    ]
      .filter(Boolean)
      .join(', ') || 'Yape o Plin'
  );
}

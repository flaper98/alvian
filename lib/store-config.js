// Configuración de la tienda online (pagos, envíos, anuncio, datos legales).
// Los datos de pago (Yape, cuentas) salen al final del checkout para que el
// cliente pague y suba su comprobante (lib/checkout-payment.mjs), en tus
// comprobantes y en la ficha del producto; las opciones de envío, en la ficha
// del producto y en Google.
// Se guarda como JSON en la tabla `settings` (clave "store_config") y se edita
// desde /admin/tienda. Estos son los valores por defecto hasta que se guarde algo.
// Este archivo no importa nada del servidor: lo pueden usar componentes cliente.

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
  },
  shipping: {
    options: [
      {
        id: 'pucallpa',
        name: 'Delivery en Pucallpa',
        detail: 'Mismo día o al día siguiente',
        price: 0,
        local: true,
      },
      {
        id: 'provincia',
        name: 'Envío a provincia (Shalom / Olva)',
        detail: '2 a 5 días hábiles',
        price: 15,
        local: false,
      },
      {
        id: 'recojo',
        name: 'Recojo coordinado en Pucallpa',
        detail: 'Coordinamos el punto por WhatsApp',
        price: 0,
        local: true,
      },
    ],
    freeFrom: 0,
  },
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
  return out;
}

export const ORDER_STATUSES = {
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

/** Paso de ORDER_FLOW en el que va un pedido («Esperando WhatsApp» cuenta como «Por confirmar»). */
export function orderFlowIndex(status) {
  return ORDER_FLOW.indexOf(status === 'pendiente_whatsapp' ? 'pendiente' : status);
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

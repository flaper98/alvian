// Medios de pago del checkout. Salen de lo que guardas en /admin/tienda → Pagos
// (Yape/Plin, cuentas para transferencia, contra entrega y «Coordinar por
// WhatsApp», para quien prefiere hablar antes de pagar). Lógica pura: la usan el formulario, el servidor y las pruebas
// (tests/checkout-payment.test.mjs).

import { WHATSAPP_ORDER_STATUS, formatPhone, soles } from './checkout-whatsapp.mjs';

/** Grupos del selector de pago, en orden. */
export const PAYMENT_GROUPS = [
  { id: 'billetera', title: 'Billeteras digitales', detail: 'Paga con el QR o el número desde tu app.' },
  { id: 'transferencia', title: 'Transferencia bancaria', detail: 'Transfiere desde tu banco o su app.' },
  { id: 'entrega', title: 'Al recibir', detail: 'Pagas cuando lo recibes.' },
  { id: 'whatsapp', title: '¿Prefieres hablar antes de pagar?', detail: '' },
];

/** Pagó con Yape/Plin o transferencia pero falta su comprobante: el pedido aún no cuenta. */
export const VOUCHER_STATUS = 'pendiente_comprobante';

/** Medios con los que el cliente debe subir su comprobante para que el pedido cuente. */
export function needsVoucher(method) {
  return method === 'yape' || method === 'transfer';
}

/**
 * Estado con el que se guarda el pedido: con WhatsApp espera el mensaje; con
 * Yape/Plin o transferencia espera el comprobante; contra entrega queda por
 * confirmar.
 */
export function orderStatusFor(method) {
  if (method === 'whatsapp') return WHATSAPP_ORDER_STATUS;
  return needsVoucher(method) ? VOUCHER_STATUS : 'pendiente';
}

/**
 * Las opciones que ve el cliente. `payment` es config.payment de la tienda y
 * `shipType` el tipo de entrega elegido: 'domicilio' | 'agencia' | 'recojo'
 * (contra entrega no va por agencia: se paga al recibirlo de nuestra mano).
 * Cada opción: { id, method, group, title, badge, holder, ... }.
 */
export function paymentOptions(payment, shipType) {
  const options = [];
  const yape = String(payment?.yapeNumber || '').replace(/\D/g, '');
  if (payment?.yapeEnabled && yape) {
    options.push({
      id: 'yape',
      method: 'yape',
      group: 'billetera',
      title: 'Yape o Plin',
      badge: 'QR',
      holder: String(payment.yapeName || '').trim(),
      number: formatPhone(yape),
      qr: String(payment.yapeQr || '').trim(),
    });
  }
  if (payment?.transferEnabled) {
    (payment.banks || []).forEach((bank, index) => {
      const name = String(bank?.bank || '').trim();
      const account = String(bank?.account || '').trim();
      const cci = String(bank?.cci || '').trim();
      if (!name || !(account || cci)) return;
      options.push({
        id: `banco-${index}`,
        method: 'transfer',
        group: 'transferencia',
        title: `Transferencia ${name}`,
        badge: 'Transferencia',
        bank: name,
        holder: String(bank.holder || '').trim(),
        account,
        cci,
      });
    });
  }
  if (payment?.cashOnDeliveryEnabled && (shipType === 'domicilio' || shipType === 'recojo')) {
    options.push({
      id: 'contraentrega',
      method: 'contraentrega',
      group: 'entrega',
      title: 'Pago contra entrega',
      badge: 'Al recibir',
      holder: 'Efectivo, Yape o Plin cuando te llega',
    });
  }
  if (payment?.whatsappEnabled !== false) {
    options.push({
      id: 'whatsapp',
      method: 'whatsapp',
      group: 'whatsapp',
      title: 'Coordinar el pago por WhatsApp',
      badge: '',
      holder: 'Te abrimos WhatsApp con tu pedido y ahí acordamos el pago.',
    });
  }
  return options;
}

/** La opción elegida (por su id), o null si ya no existe. */
export function findPaymentOption(payment, shipType, id) {
  return paymentOptions(payment, shipType).find((option) => option.id === id) || null;
}

/** Las opciones con las que paga un pedido ya hecho (todas las cuentas si es transferencia). */
export function optionsForOrder(payment, shipType, method) {
  return paymentOptions(payment, shipType).filter((option) => option.method === method);
}

/** Nombre del archivo del comprobante: «comprobantes/ALV-01001-<marca>.<ext>». */
export function voucherPathname(code, fileName, stamp = Date.now()) {
  const ext = (String(fileName || '').match(/\.([a-z0-9]{2,5})$/i)?.[1] || 'jpg').toLowerCase();
  return `comprobantes/${code}-${stamp}.${ext}`;
}

/** ¿El nombre pedido para subir es el de un comprobante de ese pedido? */
export function isVoucherPathname(pathname, code) {
  return new RegExp(`^comprobantes/${code}-\\d{1,15}\\.(jpe?g|png|webp|heic|heif|pdf)$`, 'i').test(String(pathname || ''));
}

/** ¿La dirección es un comprobante de ese pedido guardado en Vercel Blob? */
export function isVoucherUrl(url, code) {
  let parsed;
  try {
    parsed = new URL(String(url || ''));
  } catch (error) {
    return false;
  }
  return (
    parsed.protocol === 'https:' &&
    parsed.hostname.endsWith('.public.blob.vercel-storage.com') &&
    parsed.pathname.startsWith(`/comprobantes/${code}-`)
  );
}

/** Mensaje de WhatsApp para avisar que ya pagó. */
export function paidMessage({ code, total, title }) {
  return `Hola Alvian, ya pagué mi pedido *${code}* (${soles(total)}) por ${title}. Te envío mi comprobante.`;
}

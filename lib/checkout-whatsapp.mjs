// Checkout por pasos: dónde lo recibe (las formas de entrega que activas en
// /admin/tienda → Envíos, ver lib/shipping.mjs), la dirección (a domicilio, o
// la agencia donde lo recoge), sus datos y el resumen. Al final elige cómo
// pagar. Lógica pura: la usan el formulario (navegador), el servidor y las
// pruebas (tests/checkout-whatsapp.test.mjs).

import {
  DEFAULT_SHIPPING_OPTIONS,
  agencyLabel,
  deliveryOfOrder,
  findShippingOption,
} from './shipping.mjs';
import { orderItemReserveText } from './reserve.mjs';

/** Campos que revisa cada paso del checkout, en orden. */
export const CHECKOUT_STEP_FIELDS = [
  ['ship', 'department', 'province', 'district'],
  ['address', 'reference', 'agency'],
  ['name', 'phone', 'doc'],
  ['terms'],
];

/** Estado y forma de pago con los que se guarda un pedido de la web. */
export const WHATSAPP_ORDER_STATUS = 'pendiente_whatsapp';
export const WHATSAPP_PAYMENT = 'whatsapp';

/** "S/ 1,234.50", igual que formatMoney de lib/store-config.js. */
export function soles(value) {
  const n = Number(value) || 0;
  return `S/ ${n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

/** Solo los 9 dígitos del celular (quita espacios, guiones y el +51). */
export function normalizePhone(value) {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('51')) digits = digits.slice(2);
  return digits;
}

export function isValidPhone(value) {
  return /^9\d{8}$/.test(normalizePhone(value));
}

/** "987654321" → "987 654 321". */
export function formatPhone(value) {
  const digits = normalizePhone(value);
  if (digits.length !== 9) return String(value ?? '').trim();
  return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
}

export function cleanName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
}

/** Texto libre de una línea (dirección, referencia, agencia): sin espacios de más. */
export function cleanText(value, max = 200) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
}

/** DNI o carné de extranjería sin espacios, puntos ni guiones. */
export function normalizeDoc(value) {
  return String(value ?? '').replace(/[\s.-]/g, '');
}

/** DNI: 8 dígitos. Carné de extranjería: 9 a 12 dígitos. */
export function isValidDoc(value) {
  return /^\d{8,12}$/.test(normalizeDoc(value));
}

/** Letras (con tildes y ñ), espacios, apóstrofo, punto y guion; al menos 2 letras. */
export function isValidName(value) {
  const name = cleanName(value);
  return /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' .\-]+$/.test(name) && name.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '').length >= 2;
}

// ---------- Ubigeo (lib/ubigeo-peru.json: departamento → provincia → distritos) ----------

export function departmentsOf(ubigeo) {
  return Object.keys(ubigeo || {});
}

export function provincesOf(ubigeo, department) {
  return Object.keys(ubigeo?.[department] || {});
}

export function districtsOf(ubigeo, department, province) {
  return ubigeo?.[department]?.[province] || [];
}

export function isValidDestination(ubigeo, { department, province, district }) {
  return districtsOf(ubigeo, department, province).includes(district);
}

/**
 * Revisa el formulario. `form.ship` es el id de la forma de entrega elegida
 * (una de `options`, las de Tienda → Envíos). Según su tipo pide:
 *   - domicilio: distrito (de su lista, si tiene), dirección y referencia;
 *   - agencia: departamento, provincia y distrito (que existan en `ubigeo`,
 *     si se pasa), la agencia donde lo recoge y el DNI si la opción lo pide;
 *   - recojo: nada más.
 * Siempre: name, phone y terms. Con `fields` solo revisa esos campos (los de
 * un paso). Devuelve { ok, invalid: { campo: true }, message } con un aviso
 * como "Falta completar tu nombre, el distrito."
 */
export function checkOrderForm(form, { options = DEFAULT_SHIPPING_OPTIONS, ubigeo = null, fields = null } = {}) {
  const option = findShippingOption(options, form?.ship);
  const type = option?.type || '';
  const name = cleanName(form?.name);
  const phone = normalizePhone(form?.phone);
  const doc = normalizeDoc(form?.doc);
  const district = cleanText(form?.district, 80);
  const address = cleanText(form?.address);
  const reference = cleanText(form?.reference);
  const agency = cleanText(form?.agency, 250);
  const askDoc = type === 'agencia' && option.askDoc;
  const courier = option?.courier ? ` ${option.courier}` : '';
  const wanted = (field) => !fields || fields.includes(field);
  const invalid = {};
  const missing = [];
  const problems = [];
  const need = (field, label, value) => {
    if (value || !wanted(field)) return;
    missing.push(label);
    invalid[field] = true;
  };
  const bad = (field, text) => {
    if (!wanted(field) || invalid[field]) return;
    invalid[field] = true;
    problems.push(text);
  };

  need('ship', 'dónde recibes tu pedido', option);
  if (type === 'domicilio') {
    need('district', 'tu distrito', district);
    need('address', 'tu dirección', address);
    need('reference', 'una referencia', reference);
  } else if (type === 'agencia') {
    need('department', 'el departamento', form?.department);
    need('province', 'la provincia', form?.province);
    need('district', 'el distrito', district);
    need('agency', `la dirección de la agencia${courier}`, agency);
  }
  need('name', 'tu nombre', name);
  need('phone', 'tu celular', phone);
  if (askDoc) need('doc', 'tu DNI', doc);

  if (type === 'domicilio' && district && option.districts.length && !option.districts.includes(district)) {
    bad('district', `Elige tu distrito de ${option.title}.`);
  }
  if (
    type === 'agencia' &&
    ubigeo &&
    form?.department &&
    form?.province &&
    district &&
    !isValidDestination(ubigeo, { department: form.department, province: form.province, district })
  ) {
    bad('district', 'Elige de nuevo tu departamento, provincia y distrito.');
  }
  if (type === 'domicilio' && address && address.length < 5) {
    bad('address', 'Escribe tu dirección completa: calle y número, o manzana y lote.');
  }
  if (type === 'agencia' && agency && agency.length < 6) {
    bad('agency', `Escribe la dirección completa de la agencia${courier}.`);
  }
  if (name && !isValidName(name)) bad('name', 'Escribe tu nombre solo con letras.');
  if (phone && !isValidPhone(phone)) bad('phone', 'Revisa tu celular: son 9 dígitos y empieza con 9.');
  if (askDoc && doc && !isValidDoc(doc)) {
    bad('doc', 'Revisa tu DNI: son 8 dígitos (o de 9 a 12 si es carné de extranjería).');
  }
  if (!form?.terms && wanted('terms')) {
    invalid.terms = true;
    problems.push('Acepta los términos y condiciones para continuar.');
  }
  if (missing.length) problems.unshift(`Falta completar ${missing.join(', ')}.`);
  return { ok: problems.length === 0, invalid, message: problems.join(' ') };
}

/** El primer paso (0 a 3) con un campo por corregir, o -1 si no hay. */
export function firstStepWithErrors(invalid) {
  return CHECKOUT_STEP_FIELDS.findIndex((fields) => fields.some((field) => invalid?.[field]));
}

/**
 * Mensaje que el cliente envía por WhatsApp (los * son negritas).
 * `items`: [{ quantity, name, lineTotal, reservedQty }] (reservedQty: unidades en
 * reserva, sin stock en el almacén). `delivery`: { type, name, courier }
 * (la forma de entrega). `shippingCost`: lo que paga de envío (0 = gratis).
 */
export function buildOrderMessage({
  code,
  items,
  shippingCost = 0,
  total,
  name,
  phone,
  doc,
  delivery,
  department,
  province,
  district,
  address,
  reference,
  agency,
}) {
  const lines = [
    'Hola Alvian, quiero hacer este pedido:',
    '',
    `*Pedido ${code}*`,
    ...(items || []).map((i) => {
      const reserve = orderItemReserveText(i);
      return `• ${i.quantity} x ${i.name}${reserve ? ` (${reserve.toLowerCase()})` : ''} — ${soles(i.lineTotal)}`;
    }),
  ];
  if (Number(shippingCost) > 0) lines.push(`Envío: ${soles(shippingCost)}`);
  lines.push(`*Total: ${soles(total)}*`, '', '*Mis datos*', `Nombre: ${cleanName(name)}`, `Celular: ${formatPhone(phone)}`);
  if (doc) lines.push(`DNI: ${normalizeDoc(doc)}`);
  if (delivery?.name) lines.push(`Entrega: ${delivery.name}`);
  if (delivery?.type === 'agencia') {
    lines.push(`Destino: ${[district, province, department].filter(Boolean).join(', ')}`);
    if (agency) lines.push(`${agencyLabel(delivery.courier)}: ${cleanText(agency, 250)}`);
  } else if (delivery?.type === 'domicilio') {
    const place = [cleanText(address), district].filter(Boolean).join(', ');
    if (place) lines.push(`Dirección: ${place}`);
    if (reference) lines.push(`Referencia: ${cleanText(reference)}`);
  }
  return lines.join('\n');
}

/**
 * El mismo mensaje armado desde un pedido guardado (filas de web_orders). En
 * un envío por agencia, la agencia se guarda en `reference`.
 */
export function orderMessageFromOrder(order) {
  const delivery = deliveryOfOrder(order);
  const byAgency = delivery.type === 'agencia';
  return buildOrderMessage({
    code: order.code,
    items: (order.items || []).map((i) => ({
      quantity: i.quantity,
      name: i.name,
      lineTotal: i.line_total ?? i.lineTotal,
      reservedQty: i.reserved_qty ?? i.reservedQty ?? 0,
    })),
    shippingCost: order.shipping_cost,
    total: order.total,
    name: order.customer_name,
    phone: order.phone,
    doc: order.doc,
    delivery,
    department: order.department,
    province: order.province,
    district: order.district,
    address: byAgency ? null : order.address,
    reference: byAgency ? null : order.reference,
    agency: byAgency ? order.reference : null,
  });
}

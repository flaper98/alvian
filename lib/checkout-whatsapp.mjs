// Checkout simple: la web no cobra. El cliente deja su nombre, su celular y
// cómo lo recibe; el pedido se guarda y se cierra por WhatsApp (ahí se
// coordinan el pago y la entrega). Lógica pura: la usan el formulario
// (navegador), el servidor y las pruebas (tests/checkout-whatsapp.test.mjs).

/** Las dos únicas formas de entrega del checkout (ambas gratis). */
export const DELIVERY = {
  pucallpa: {
    id: 'pucallpa',
    name: 'Delivery en Pucallpa',
    detail: 'Te escribimos por WhatsApp para coordinar la entrega.',
  },
  provincia: {
    id: 'provincia',
    name: 'Envío a provincia',
    detail: 'Por Shalom u Olva, de 2 a 5 días hábiles.',
  },
};

/** Estado y forma de pago con los que se guarda un pedido de la web. */
export const WHATSAPP_ORDER_STATUS = 'pendiente_whatsapp';
export const WHATSAPP_PAYMENT = 'whatsapp';

/** Pucallpa: lo que se guarda como destino del delivery. */
export const PUCALLPA = { department: 'Ucayali', province: 'Coronel Portillo' };

export function deliveryOf(id) {
  return id === 'provincia' ? DELIVERY.provincia : DELIVERY.pucallpa;
}

/** La entrega de un pedido ya guardado (solo se guarda el nombre). */
export function deliveryOfOrder(order) {
  return order?.shipping_name === DELIVERY.provincia.name ? DELIVERY.provincia : DELIVERY.pucallpa;
}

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
 * Revisa el formulario antes de abrir WhatsApp. `form` trae name, phone,
 * ship ('pucallpa' | 'provincia'), department, province, district y terms.
 * Si se pasa `ubigeo`, también revisa que el destino exista.
 * Devuelve { ok, invalid: { campo: true }, message } con un aviso como
 * "Falta completar tu nombre, el distrito."
 */
export function checkOrderForm(form, ubigeo = null) {
  const ship = deliveryOf(form?.ship).id;
  const name = cleanName(form?.name);
  const phone = normalizePhone(form?.phone);
  const invalid = {};
  const missing = [];
  const need = (field, label, value) => {
    if (value) return;
    missing.push(label);
    invalid[field] = true;
  };

  need('name', 'tu nombre', name);
  need('phone', 'tu celular', phone);
  if (ship === 'provincia') {
    need('department', 'el departamento', form?.department);
    need('province', 'la provincia', form?.province);
    need('district', 'el distrito', form?.district);
  }

  const problems = [];
  if (missing.length) problems.push(`Falta completar ${missing.join(', ')}.`);
  if (name && !isValidName(name)) {
    invalid.name = true;
    problems.push('Escribe tu nombre solo con letras.');
  }
  if (phone && !isValidPhone(phone)) {
    invalid.phone = true;
    problems.push('Revisa tu celular: son 9 dígitos y empieza con 9.');
  }
  if (
    ship === 'provincia' &&
    ubigeo &&
    form?.department &&
    form?.province &&
    form?.district &&
    !isValidDestination(ubigeo, form)
  ) {
    invalid.district = true;
    problems.push('Elige de nuevo tu departamento, provincia y distrito.');
  }
  if (!form?.terms) {
    invalid.terms = true;
    problems.push('Acepta los términos y condiciones para continuar.');
  }
  return { ok: problems.length === 0, invalid, message: problems.join(' ') };
}

/**
 * Mensaje que el cliente envía por WhatsApp (los * son negritas).
 * `items`: [{ quantity, name, lineTotal }].
 */
export function buildOrderMessage({ code, items, total, name, phone, ship, department, province, district }) {
  const delivery = deliveryOf(ship);
  const lines = [
    'Hola Alvian, quiero hacer este pedido:',
    '',
    `*Pedido ${code}*`,
    ...(items || []).map((i) => `• ${i.quantity} x ${i.name} — ${soles(i.lineTotal)}`),
    `*Total: ${soles(total)}*`,
    '',
    '*Mis datos*',
    `Nombre: ${cleanName(name)}`,
    `Celular: ${formatPhone(phone)}`,
    `Entrega: ${delivery.name}`,
  ];
  if (delivery.id === 'provincia') {
    lines.push(`Destino: ${[district, province, department].filter(Boolean).join(', ')}`);
  }
  return lines.join('\n');
}

/** El mismo mensaje armado desde un pedido guardado (filas de web_orders). */
export function orderMessageFromOrder(order) {
  return buildOrderMessage({
    code: order.code,
    items: (order.items || []).map((i) => ({
      quantity: i.quantity,
      name: i.name,
      lineTotal: i.line_total ?? i.lineTotal,
    })),
    total: order.total,
    name: order.customer_name,
    phone: order.phone,
    ship: deliveryOfOrder(order).id,
    department: order.department,
    province: order.province,
    district: order.district,
  });
}

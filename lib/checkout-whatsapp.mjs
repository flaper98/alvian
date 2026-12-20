// Checkout simple: la web no cobra. El cliente va por pasos: dónde lo recibe
// (Pucallpa u otra ciudad), la dirección (a domicilio en Pucallpa, o la
// agencia Shalom en otra ciudad), sus datos y el resumen. El pedido se guarda
// y se cierra por WhatsApp (ahí se coordinan el pago y la entrega). Lógica
// pura: la usan el formulario (navegador), el servidor y las pruebas
// (tests/checkout-whatsapp.test.mjs).

/** Las dos únicas formas de entrega del checkout (ambas gratis). */
export const DELIVERY = {
  pucallpa: {
    id: 'pucallpa',
    name: 'Delivery en Pucallpa',
    place: 'Pucallpa',
    detail: 'Te lo llevamos a domicilio.',
  },
  provincia: {
    id: 'provincia',
    name: 'Envío a provincia',
    place: 'Otra ciudad del Perú',
    detail: 'Te lo enviamos por Shalom a la agencia más cercana. Llega en 2 a 5 días hábiles.',
  },
};

/** Distritos de Pucallpa con delivery a domicilio. */
export const PUCALLPA_DISTRICTS = ['Callería', 'Yarinacocha', 'Manantay'];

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

/** Pucallpa: lo que se guarda como destino del delivery. */
export const PUCALLPA = { department: 'Ucayali', province: 'Coronel Portillo' };

/** 'pucallpa' | 'provincia', o '' si todavía no eligió. */
export function shipOf(value) {
  return value === 'pucallpa' || value === 'provincia' ? value : '';
}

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
 * Revisa el formulario antes de abrir WhatsApp. `form` trae ship
 * ('pucallpa' | 'provincia'), district, y según la entrega: en Pucallpa
 * address y reference; en otra ciudad department, province y agency (la
 * agencia Shalom) más doc (Shalom pide el DNI para entregar). Además name,
 * phone y terms. Si se pasa `ubigeo`, también revisa que el destino exista.
 * Con `fields` solo revisa esos campos (los de un paso).
 * Devuelve { ok, invalid: { campo: true }, message } con un aviso como
 * "Falta completar tu nombre, el distrito."
 */
export function checkOrderForm(form, ubigeo = null, fields = null) {
  const ship = shipOf(form?.ship);
  const name = cleanName(form?.name);
  const phone = normalizePhone(form?.phone);
  const doc = normalizeDoc(form?.doc);
  const address = cleanText(form?.address);
  const reference = cleanText(form?.reference);
  const agency = cleanText(form?.agency, 250);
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

  need('ship', 'dónde recibes tu pedido', ship);
  if (ship === 'pucallpa') {
    need('district', 'tu distrito', form?.district);
    need('address', 'tu dirección', address);
    need('reference', 'una referencia', reference);
  } else if (ship === 'provincia') {
    need('department', 'el departamento', form?.department);
    need('province', 'la provincia', form?.province);
    need('district', 'el distrito', form?.district);
    need('agency', 'la dirección de la agencia Shalom', agency);
  }
  need('name', 'tu nombre', name);
  need('phone', 'tu celular', phone);
  if (ship === 'provincia') need('doc', 'tu DNI', doc);

  if (ship === 'pucallpa' && form?.district && !PUCALLPA_DISTRICTS.includes(form.district)) {
    bad('district', 'Elige tu distrito de Pucallpa.');
  }
  if (
    ship === 'provincia' &&
    ubigeo &&
    form?.department &&
    form?.province &&
    form?.district &&
    !isValidDestination(ubigeo, form)
  ) {
    bad('district', 'Elige de nuevo tu departamento, provincia y distrito.');
  }
  if (ship === 'pucallpa' && address && address.length < 5) {
    bad('address', 'Escribe tu dirección completa: calle y número, o manzana y lote.');
  }
  if (ship === 'provincia' && agency && agency.length < 6) {
    bad('agency', 'Escribe la dirección completa de la agencia Shalom.');
  }
  if (name && !isValidName(name)) bad('name', 'Escribe tu nombre solo con letras.');
  if (phone && !isValidPhone(phone)) bad('phone', 'Revisa tu celular: son 9 dígitos y empieza con 9.');
  if (ship === 'provincia' && doc && !isValidDoc(doc)) {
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
 * `items`: [{ quantity, name, lineTotal }].
 */
export function buildOrderMessage({
  code,
  items,
  total,
  name,
  phone,
  doc,
  ship,
  department,
  province,
  district,
  address,
  reference,
  agency,
}) {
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
  ];
  if (doc) lines.push(`DNI: ${normalizeDoc(doc)}`);
  lines.push(`Entrega: ${delivery.name}`);
  if (delivery.id === 'provincia') {
    lines.push(`Destino: ${[district, province, department].filter(Boolean).join(', ')}`);
    if (agency) lines.push(`Agencia Shalom: ${cleanText(agency, 250)}`);
  } else {
    const place = [cleanText(address), district].filter(Boolean).join(', ');
    if (place) lines.push(`Dirección: ${place}`);
    if (reference) lines.push(`Referencia: ${cleanText(reference)}`);
  }
  return lines.join('\n');
}

/**
 * El mismo mensaje armado desde un pedido guardado (filas de web_orders). En
 * un envío a provincia la agencia Shalom se guarda en `reference`.
 */
export function orderMessageFromOrder(order) {
  const toProvince = deliveryOfOrder(order).id === 'provincia';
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
    doc: order.doc,
    ship: toProvince ? 'provincia' : 'pucallpa',
    department: order.department,
    province: order.province,
    district: order.district,
    address: toProvince ? null : order.address,
    reference: toProvince ? null : order.reference,
    agency: toProvince ? order.reference : null,
  });
}

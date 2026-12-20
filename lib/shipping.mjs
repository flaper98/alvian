// Formas de entrega de la tienda. Se editan en /admin/tienda → Envíos y de
// ahí salen el primer paso de la compra («¿Dónde recibes tu pedido?»), el
// precio del envío, la ficha de cada perfume, el carrito y lo que se informa a
// Google. Hay tres tipos:
//   - domicilio: se lleva a la casa en una ciudad (p. ej. Pucallpa), con su
//     lista de distritos; pide dirección y referencia.
//   - agencia: se envía por una empresa (p. ej. Shalom) a cualquier ciudad del
//     Perú; el cliente elige su destino y escribe la agencia donde lo recoge.
//   - recojo: el cliente lo recoge; no pide dirección.
// Lógica pura: la usan el panel, el checkout, el servidor y las pruebas
// (tests/shipping.test.mjs).

export const SHIP_TYPES = {
  domicilio: 'A domicilio',
  agencia: 'Por agencia de envíos',
  recojo: 'Recojo',
};

/** Lo que se ofrece hasta que se guarde algo en el panel. */
export const DEFAULT_SHIPPING_OPTIONS = [
  {
    id: 'pucallpa',
    type: 'domicilio',
    active: true,
    title: 'Pucallpa',
    name: 'Delivery en Pucallpa',
    detail: 'Te lo llevamos a domicilio.',
    price: 0,
    daysMin: 0,
    daysMax: 1,
    department: 'Ucayali',
    province: 'Coronel Portillo',
    districts: ['Callería', 'Yarinacocha', 'Manantay'],
    courier: '',
    agenciesUrl: '',
    askDoc: false,
    pickup: '',
  },
  {
    id: 'provincia',
    type: 'agencia',
    active: true,
    title: 'Otra ciudad del Perú',
    name: 'Envío a provincia',
    detail: 'Te lo enviamos por Shalom a la agencia más cercana.',
    price: 0,
    daysMin: 2,
    daysMax: 5,
    department: '',
    province: '',
    districts: [],
    courier: 'Shalom',
    agenciesUrl: 'https://shalom.com.pe/agencias',
    askDoc: true,
    pickup: '',
  },
  {
    id: 'recojo',
    type: 'recojo',
    active: false,
    title: 'Recojo en Pucallpa',
    name: 'Recojo coordinado en Pucallpa',
    detail: 'Lo recoges tú, sin costo.',
    price: 0,
    daysMin: 0,
    daysMax: 1,
    department: '',
    province: '',
    districts: [],
    courier: '',
    agenciesUrl: '',
    askDoc: false,
    pickup: 'Coordinamos por WhatsApp el punto y la hora de recojo.',
  },
];

function clean(value, max) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, max);
}

function wholeDays(value, fallback) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.max(0, Math.min(60, n)) : fallback;
}

/** "Callería, Yarinacocha" o una lista → ['Callería', 'Yarinacocha'] (sin repetir). */
export function parseDistricts(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[,\n;]/);
  const out = [];
  for (const item of list) {
    const name = clean(item, 60);
    if (name && !out.some((d) => d.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out.slice(0, 60);
}

/** Solo direcciones https:// (es un enlace a otra página). */
function httpsUrl(value) {
  const url = String(value ?? '').trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(url) ? url.slice(0, 300) : '';
}

/** Una opción de antes (sin `type`): se convierte sin cambiar lo que veía el cliente. */
function fromLegacy(raw) {
  const price = Math.max(0, Number(raw?.price) || 0);
  const base = DEFAULT_SHIPPING_OPTIONS.find((o) => o.id === raw?.id);
  if (base && base.id !== 'recojo') return { ...base, price };
  if (base) return { ...base, name: clean(raw.name, 80) || base.name, price, active: false };
  // Otra opción que se agregó en el panel: nunca salió en la compra, queda apagada.
  const name = clean(raw?.name, 80);
  return {
    ...DEFAULT_SHIPPING_OPTIONS[raw?.local ? 0 : 1],
    id: raw?.id,
    active: false,
    title: name,
    name,
    detail: clean(raw?.detail, 160),
    price,
    districts: [],
    courier: '',
    agenciesUrl: '',
  };
}

/** Deja una opción con todos sus campos y valores válidos. */
export function normalizeShippingOption(raw, index = 0) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const o = source.type ? source : fromLegacy(source);
  const type = Object.hasOwn(SHIP_TYPES, o.type) ? o.type : 'domicilio';
  const name = clean(o.name, 80);
  const title = clean(o.title, 60);
  const daysMin = wholeDays(o.daysMin, 0);
  const daysMax = Math.max(daysMin, wholeDays(o.daysMax, daysMin));
  const id =
    String(o.id ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '')
      .slice(0, 40) || `envio-${index + 1}`;
  return {
    id,
    type,
    active: o.active !== false,
    title: title || name,
    name: name || title,
    detail: clean(o.detail, 160),
    price: Math.round(Math.max(0, Number(o.price) || 0) * 100) / 100,
    daysMin,
    daysMax,
    department: clean(o.department, 60),
    province: clean(o.province, 80),
    districts: parseDistricts(o.districts),
    courier: clean(o.courier, 40),
    agenciesUrl: httpsUrl(o.agenciesUrl),
    askDoc: o.askDoc === true,
    pickup: clean(o.pickup, 200),
    // Dentro de la ciudad (no por agencia): lo usan la ficha y Google.
    local: type !== 'agencia',
  };
}

/** Todas las opciones normalizadas, con ids distintos. Sin lista → las de por defecto. */
export function normalizeShippingOptions(list) {
  const source = Array.isArray(list) ? list : DEFAULT_SHIPPING_OPTIONS;
  const ids = new Set();
  return source.slice(0, 12).map((raw, index) => {
    const option = normalizeShippingOption(raw, index);
    let id = option.id;
    for (let n = 2; ids.has(id); n += 1) id = `${option.id}-${n}`;
    ids.add(id);
    return { ...option, id };
  });
}

/** Las que el cliente puede elegir. */
export function activeShippingOptions(options) {
  return (options || []).filter((o) => o && o.active !== false && o.name);
}

/** La opción activa con ese id, o null (un id raro como "constructor" no vale). */
export function findShippingOption(options, id) {
  if (!id) return null;
  return activeShippingOptions(options).find((o) => o.id === String(id)) || null;
}

/** Cuánto paga de envío: su precio, salvo que la compra llegue al «envío gratis desde». */
export function shippingCost(option, subtotal, freeFrom = 0) {
  const price = Math.max(0, Number(option?.price) || 0);
  if (!price) return 0;
  const from = Math.max(0, Number(freeFrom) || 0);
  return from > 0 && Number(subtotal) >= from ? 0 : price;
}

/** "el mismo día", "el mismo día o al día siguiente", "en 2 a 5 días hábiles". */
export function daysText(option) {
  const min = wholeDays(option?.daysMin, 0);
  const max = Math.max(min, wholeDays(option?.daysMax, min));
  if (max === 0) return 'el mismo día';
  if (min === 0 && max === 1) return 'el mismo día o al día siguiente';
  if (min === max) return `en ${max} ${max === 1 ? 'día hábil' : 'días hábiles'}`;
  return `en ${min} a ${max} días hábiles`;
}

/** "Llega en 2 a 5 días hábiles." */
export function arrivalText(option) {
  return `Llega ${daysText(option)}.`;
}

/** "Agencia Shalom" (o solo "Agencia" si no se escribió la empresa). */
export function agencyLabel(courier) {
  const name = clean(courier, 40);
  return name ? `Agencia ${name}` : 'Agencia';
}

/**
 * Revisa las opciones antes de guardarlas. Devuelve el problema a corregir
 * o '' si están bien.
 */
export function shippingProblem(options) {
  const active = activeShippingOptions(options);
  if (active.length === 0) return 'Deja activa al menos una forma de entrega.';
  for (const o of active) {
    if (!o.name || !o.title) return 'Cada forma de entrega activa necesita un nombre.';
    if (o.type === 'domicilio' && (!o.department || !o.province)) {
      return `Escribe el departamento y la provincia de «${o.name}».`;
    }
  }
  return '';
}

/**
 * La entrega de un pedido ya guardado: { type, name, courier }. Los pedidos
 * de antes no guardaban el tipo: «Envío a provincia» era por Shalom.
 */
export function deliveryOfOrder(order) {
  const name = order?.shipping_name || '';
  if (Object.hasOwn(SHIP_TYPES, order?.ship_type || '')) {
    return { type: order.ship_type, name, courier: order.ship_courier || '' };
  }
  if (name === 'Envío a provincia') return { type: 'agencia', name, courier: 'Shalom' };
  return { type: 'domicilio', name, courier: '' };
}

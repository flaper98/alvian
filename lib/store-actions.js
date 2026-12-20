'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { COOKIE_NAME, getActiveSessionUser } from './auth';
import {
  createWebOrder,
  updateWebOrder,
  shouldAutoRegisterWebOrder,
  registerWebOrderAsSales,
  deleteWebOrder,
  getStoreConfig,
  saveStoreConfig,
  createFaq,
  updateFaq,
  deleteFaq,
  createTestimonial,
  updateTestimonial,
  deleteTestimonial,
  createComplaint,
  updateComplaint,
  getWebOrderByToken,
  setWebOrderVoucher,
} from './store-db';
import { findPaymentOption, isVoucherUrl, paymentOptions } from './checkout-payment.mjs';
import { activeShippingOptions, findShippingOption, normalizeShippingOptions, shippingProblem } from './shipping.mjs';
import { normalizeReserve } from './reserve.mjs';
import { getCurrentCustomer } from './customer-session';
import { onlyDigits, phoneError, docError, nameError, emailError } from './customer-validation';
import { checkOrderForm, cleanName, cleanText, normalizeDoc, normalizePhone } from './checkout-whatsapp.mjs';
import UBIGEO from './ubigeo-peru.json';

async function requireUser(...allowedRoles) {
  const cookieStore = await cookies();
  const user = await getActiveSessionUser(cookieStore.get(COOKIE_NAME)?.value);
  if (!user || !allowedRoles.includes(user.role)) throw new Error('No autorizado.');
  return user;
}

async function safely(work) {
  try {
    await work();
    return { error: null };
  } catch (error) {
    return { error: error.message || 'No se pudo completar la acción.' };
  }
}

const text = (formData, key, max = 200) =>
  String(formData.get(key) || '')
    .trim()
    .slice(0, max);

function isSafeUrl(value) {
  return !value || /^(https:\/\/|\/(?!\/))[^\s"'<>]*$/i.test(value);
}

function revalidateStore() {
  revalidatePath('/', 'layout');
}

// ---------- Checkout público ----------

/**
 * Checkout: guarda el pedido con el medio de pago elegido. Con Yape/Plin,
 * transferencia o contra entrega queda «Por confirmar» y lleva a la página de
 * pago (datos para pagar y subir el comprobante). Con «Coordinar por
 * WhatsApp» queda «Esperando WhatsApp» y la confirmación abre WhatsApp.
 */
export async function placeOrderAction(prevState, formData) {
  // Campo trampa para bots: una persona nunca lo ve ni lo llena.
  if (text(formData, 'website')) return { error: 'No se pudo enviar el pedido.' };

  const form = {
    name: text(formData, 'name', 120),
    phone: text(formData, 'phone', 20),
    doc: text(formData, 'doc', 20),
    ship: text(formData, 'ship', 20),
    department: text(formData, 'department', 60),
    province: text(formData, 'province', 80),
    district: text(formData, 'district', 80),
    address: text(formData, 'address', 200),
    reference: text(formData, 'reference', 200),
    agency: text(formData, 'agency', 250),
    terms: formData.get('terms') === 'on',
  };
  // Las formas de entrega y los medios de pago se leen de nuevo de Tienda
  // (nunca se confía en lo que manda el navegador).
  const config = await getStoreConfig().catch(() => null);
  if (!config) return { error: 'No se pudo enviar el pedido. Intenta de nuevo.' };
  // Con cuenta obligatoria (Tienda → Cuentas de clientes), solo compra quien ingresó.
  const customer = await getCurrentCustomer();
  if (config.accounts?.required !== false && !customer) {
    return { error: 'Tu sesión terminó. Vuelve a ingresar a tu cuenta para terminar tu compra.' };
  }
  const shippingOptions = activeShippingOptions(config.shipping.options);
  // Lo mismo que revisa el formulario, más que el destino exista en el ubigeo.
  const check = checkOrderForm(form, { options: shippingOptions, ubigeo: UBIGEO });
  if (!check.ok) return { error: check.message };
  const shipping = findShippingOption(shippingOptions, form.ship);

  let items = [];
  try {
    const parsed = JSON.parse(String(formData.get('cart') || '[]'));
    if (Array.isArray(parsed)) items = parsed;
  } catch (error) {
    items = [];
  }
  if (items.length === 0) return { error: 'Tu carrito está vacío.' };

  const payment = findPaymentOption(config.payment, shipping.type, text(formData, 'pay', 40));
  if (!payment) return { error: 'Elige cómo quieres pagar.' };

  let order;
  try {
    order = await createWebOrder({
      paymentMethod: payment.method,
      customerName: cleanName(form.name),
      phone: normalizePhone(form.phone),
      shipping,
      freeFrom: config.shipping.freeFrom,
      // Sin stock: va en reserva, o no se puede pedir si las reservas están apagadas.
      reserve: config.reserve,
      customerId: customer?.id || null,
      email: customer?.email || null,
      department: form.department,
      province: form.province,
      district: cleanText(form.district, 80),
      address: cleanText(form.address),
      reference: cleanText(form.reference),
      agency: cleanText(form.agency, 250),
      doc: normalizeDoc(form.doc),
      items,
    });
  } catch (error) {
    return { error: error.message };
  }

  revalidatePath('/admin');
  revalidatePath('/admin/pedidos-web');
  // `t` (clave del pedido) evita que otro vea los datos cambiando el código;
  // `abrir` hace que la confirmación abra WhatsApp una sola vez.
  if (payment.method === 'whatsapp') {
    redirect(`/checkout/confirmacion?pedido=${order.code}&t=${order.token}&abrir=1`);
  }
  redirect(`/checkout/pago?pedido=${order.code}&t=${order.token}`);
}

/**
 * Guarda el comprobante que el cliente subió a Vercel Blob desde la página de
 * pago (/api/voucher solo deja subir con el código y la clave del pedido).
 */
export async function saveVoucherAction(code, token, url) {
  try {
    const order = await getWebOrderByToken(String(code || ''), String(token || ''));
    if (!order) return { error: 'No encontramos tu pedido.' };
    if (!isVoucherUrl(url, order.code)) return { error: 'El comprobante no es válido. Vuelve a subirlo.' };
    await setWebOrderVoucher(order.id, String(url));
  } catch (error) {
    return { error: 'No se pudo guardar tu comprobante. Intenta de nuevo o envíalo por WhatsApp.' };
  }
  revalidatePath('/admin');
  revalidatePath('/admin/pedidos-web');
  return { error: null };
}

// ---------- Libro de reclamaciones (público) ----------

export async function submitComplaintAction(prevState, formData) {
  if (text(formData, 'website')) return { error: 'No se pudo enviar.' };

  const kind = text(formData, 'kind', 20);
  const itemType = text(formData, 'itemType', 20) === 'servicio' ? 'servicio' : 'producto';
  const data = {
    kind,
    itemType,
    name: text(formData, 'name', 120),
    doc: text(formData, 'doc', 20),
    address: text(formData, 'address', 250),
    phone: text(formData, 'phone', 30),
    email: text(formData, 'email', 120),
    guardian: text(formData, 'guardian', 120),
    amount: Number(formData.get('amount')) || null,
    itemDesc: text(formData, 'itemDesc', 500),
    orderCode: text(formData, 'orderCode', 30),
    detail: text(formData, 'detail', 3000),
    request: text(formData, 'request', 2000),
  };

  const errors = [
    nameError(data.name),
    docError(data.doc, { required: true }),
    data.phone ? phoneError(data.phone) : null,
    emailError(data.email, { required: true }),
    data.guardian ? nameError(data.guardian, { label: 'nombre del apoderado' }) : null,
  ].filter(Boolean);
  data.phone = onlyDigits(data.phone);
  data.doc = onlyDigits(data.doc);
  if (!['reclamo', 'queja'].includes(kind)) errors.push('Indica si es reclamo o queja.');
  if (data.address.length < 5) errors.push('Escribe tu domicilio completo.');
  if (data.detail.length < 10) errors.push('Describe el detalle de tu reclamo o queja.');
  if (formData.get('accept') !== 'on') errors.push('Confirma que la información es verdadera.');
  if (errors.length) return { error: errors.join(' '), fields: Object.fromEntries(formData) };

  try {
    const number = await createComplaint(data);
    revalidatePath('/admin/reclamos');
    return { error: null, number, kind };
  } catch (error) {
    return { error: 'No se pudo registrar. Intenta de nuevo.', fields: Object.fromEntries(formData) };
  }
}

// ---------- Pedidos web (admin y vendedora) ----------

export async function updateWebOrderAction(id, prevState, formData) {
  const status = text(formData, 'status', 20);
  let warning = null;
  try {
    const user = await requireUser('admin', 'vendedora');
    // Al marcarlo como pagado se registra solo como venta. Como la tienda vende
    // sin stock, puede faltar mercadería: en ese caso el estado se guarda igual
    // y la venta se registra después con "Registrar como venta".
    if (await shouldAutoRegisterWebOrder(id, status)) {
      try {
        await registerWebOrderAsSales(id, { soldByName: `Tienda web · ${user.name || 'Admin'}` });
      } catch (saleError) {
        warning = `Estado guardado, pero la venta no se registró: ${saleError.message} Cuando ingreses el stock (Compras o Encargos), usa "Registrar como venta".`;
      }
    }
    await updateWebOrder(id, {
      status,
      tracking: text(formData, 'tracking', 500),
      adminNote: text(formData, 'adminNote', 500),
    });
  } catch (error) {
    return { error: error.message };
  }
  revalidatePath('/admin/pedidos-web');
  revalidatePath('/admin');
  revalidatePath('/admin/ventas');
  revalidatePath('/admin/catalogo');
  revalidateStore();
  return { error: null, success: true, warning };
}

export async function registerWebOrderSaleAction(id) {
  const result = await safely(async () => {
    const user = await requireUser('admin', 'vendedora');
    await registerWebOrderAsSales(id, { soldByName: `Tienda web · ${user.name || 'Admin'}` });
  });
  revalidatePath('/admin/pedidos-web');
  revalidatePath('/admin');
  revalidatePath('/admin/ventas');
  revalidatePath('/admin/catalogo');
  revalidateStore();
  return result;
}

export async function deleteWebOrderAction(id) {
  const result = await safely(async () => {
    await requireUser('admin');
    await deleteWebOrder(id);
  });
  revalidatePath('/admin/pedidos-web');
  revalidatePath('/admin');
  return result;
}

// ---------- Ajustes de la tienda (solo admin) ----------

/** Campos de cada forma de entrega en el formulario de Tienda → Envíos. */
const SHIP_FIELDS = [
  'id',
  'type',
  'active',
  'title',
  'name',
  'detail',
  'price',
  'daysMin',
  'daysMax',
  'department',
  'province',
  'districts',
  'courier',
  'agenciesUrl',
  'askDoc',
  'pickup',
];

function parseRows(formData, prefix, fields) {
  const count = Number(formData.get(`${prefix}__count`)) || 0;
  const rows = [];
  for (let i = 0; i < Math.min(count, 20); i += 1) {
    const row = {};
    for (const field of fields) row[field] = String(formData.get(`${prefix}_${i}_${field}`) ?? '').trim();
    if (Object.values(row).some((v) => v && v !== 'on')) rows.push(row);
  }
  return rows;
}

export async function saveStoreConfigAction(prevState, formData) {
  try {
    await requireUser('admin');
    const current = await getStoreConfig();

    // Formas de entrega (lib/shipping.mjs): las filas sin nombre ni título se ignoran.
    const shippingRows = parseRows(formData, 'ship', SHIP_FIELDS).filter((r) => r.name || r.title);
    const options = normalizeShippingOptions(
      shippingRows.map((r, i) => ({
        ...r,
        id: r.id || `envio-${i + 1}`,
        active: r.active === 'on',
        askDoc: r.askDoc === 'on',
        daysMin: r.daysMin === '' ? 0 : r.daysMin,
        daysMax: r.daysMax === '' ? r.daysMin || 0 : r.daysMax,
      })),
    );
    const shipError = shippingProblem(options);
    if (shipError) throw new Error(shipError);
    for (const r of shippingRows) {
      if (r.agenciesUrl && !/^https:\/\//i.test(r.agenciesUrl)) {
        throw new Error('La página de agencias debe empezar con https://');
      }
    }

    const banks = parseRows(formData, 'bank', ['bank', 'account', 'cci', 'holder']).map((b) => ({
      bank: b.bank.slice(0, 40),
      account: b.account.slice(0, 40),
      cci: b.cci.slice(0, 40),
      holder: b.holder.slice(0, 80),
    }));

    const yapeQr = text(formData, 'yapeQr', 500);
    if (!isSafeUrl(yapeQr)) throw new Error('La URL del QR debe empezar con https:// o /');

    const config = {
      ...current,
      announce: {
        enabled: formData.get('announceEnabled') === 'on',
        text: text(formData, 'announceText', 160),
      },
      payment: {
        yapeEnabled: formData.get('yapeEnabled') === 'on',
        yapeNumber: text(formData, 'yapeNumber', 20),
        yapeName: text(formData, 'yapeName', 80),
        yapeQr,
        transferEnabled: formData.get('transferEnabled') === 'on',
        banks,
        cashOnDeliveryEnabled: formData.get('cashOnDeliveryEnabled') === 'on',
        whatsappEnabled: formData.get('whatsappEnabled') === 'on',
      },
      shipping: {
        options,
        freeFrom: Math.max(0, Number(formData.get('freeFrom')) || 0),
      },
      accounts: {
        required: formData.get('accountsRequired') === 'on',
      },
      reserve: normalizeReserve({
        enabled: formData.get('reserveEnabled') === 'on',
        daysMin: formData.get('reserveDaysMin'),
        daysMax: formData.get('reserveDaysMax'),
      }),
      business: {
        razonSocial: text(formData, 'razonSocial', 120),
        ruc: text(formData, 'ruc', 11).replace(/\D/g, ''),
        address: text(formData, 'businessAddress', 160),
        email: text(formData, 'businessEmail', 120),
        hours: text(formData, 'hours', 120),
      },
      marketing: {
        metaPixelId: text(formData, 'metaPixelId', 40).replace(/\D/g, ''),
      },
    };
    // Quien elige cualquier forma de entrega activa debe tener al menos un medio de pago.
    const unpaid = activeShippingOptions(options).find((o) => paymentOptions(config.payment, o.type).length === 0);
    if (unpaid) {
      throw new Error(
        `Con lo marcado en Pagos, quien elige «${unpaid.name}» no tendría cómo pagar. Activa otro medio de pago.`,
      );
    }
    await saveStoreConfig(config);
  } catch (error) {
    return { error: error.message };
  }
  revalidateStore();
  return { error: null, success: true };
}

// ---------- FAQs y opiniones (solo admin) ----------

export async function createFaqAction(prevState, formData) {
  try {
    await requireUser('admin');
    const question = text(formData, 'question', 200);
    const answer = text(formData, 'answer', 1500);
    if (!question || !answer) throw new Error('Completa la pregunta y la respuesta.');
    await createFaq({ question, answer });
  } catch (error) {
    return { error: error.message };
  }
  revalidatePath('/admin/tienda');
  revalidateStore();
  return { error: null, success: true };
}

export async function updateFaqAction(id, prevState, formData) {
  try {
    await requireUser('admin');
    const question = text(formData, 'question', 200);
    const answer = text(formData, 'answer', 1500);
    if (!question || !answer) throw new Error('Completa la pregunta y la respuesta.');
    await updateFaq(id, { question, answer, active: formData.get('active') === 'on' });
  } catch (error) {
    return { error: error.message };
  }
  revalidatePath('/admin/tienda');
  revalidateStore();
  return { error: null, success: true };
}

export async function deleteFaqAction(id) {
  const result = await safely(async () => {
    await requireUser('admin');
    await deleteFaq(id);
  });
  revalidatePath('/admin/tienda');
  revalidateStore();
  return result;
}

function parseTestimonial(formData) {
  const name = text(formData, 'name', 80);
  const reviewText = text(formData, 'text', 600);
  const rating = Math.max(1, Math.min(5, Math.round(Number(formData.get('rating')) || 5)));
  if (!name || !reviewText) throw new Error('Completa el nombre y la opinión.');
  return { name, city: text(formData, 'city', 60), text: reviewText, rating };
}

export async function createTestimonialAction(prevState, formData) {
  try {
    await requireUser('admin');
    await createTestimonial(parseTestimonial(formData));
  } catch (error) {
    return { error: error.message };
  }
  revalidatePath('/admin/tienda');
  revalidateStore();
  return { error: null, success: true };
}

export async function updateTestimonialAction(id, prevState, formData) {
  try {
    await requireUser('admin');
    await updateTestimonial(id, {
      ...parseTestimonial(formData),
      active: formData.get('active') === 'on',
    });
  } catch (error) {
    return { error: error.message };
  }
  revalidatePath('/admin/tienda');
  revalidateStore();
  return { error: null, success: true };
}

export async function deleteTestimonialAction(id) {
  const result = await safely(async () => {
    await requireUser('admin');
    await deleteTestimonial(id);
  });
  revalidatePath('/admin/tienda');
  revalidateStore();
  return result;
}

// ---------- Reclamos (solo admin) ----------

export async function updateComplaintAction(id, prevState, formData) {
  try {
    await requireUser('admin');
    const status = text(formData, 'status', 20) === 'respondido' ? 'respondido' : 'nuevo';
    await updateComplaint(id, { status, response: text(formData, 'response', 3000) });
  } catch (error) {
    return { error: error.message };
  }
  revalidatePath('/admin/reclamos');
  return { error: null, success: true };
}

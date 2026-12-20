import crypto from 'crypto';
import { getPool, ensureSchema, recordSaleBreakdown, getDecantOffers, takeDecantMl } from './db';
import { decantName } from './decants.mjs';
import { DEFAULT_STORE_CONFIG, mergeStoreConfig, ORDER_STATUSES, PAYMENT_METHODS } from './store-config';
import { WHATSAPP_ORDER_STATUS, WHATSAPP_PAYMENT } from './checkout-whatsapp.mjs';
import { shippingCost } from './shipping.mjs';
import { reservedUnits, stockProblem } from './reserve.mjs';
import { VOUCHER_STATUS, orderStatusFor } from './checkout-payment.mjs';
import { attachShipmentsToWebOrders } from './shalom-db';

const STORE_CONFIG_KEY = 'store_config';

// ---------- Configuración de la tienda ----------

export async function getStoreConfig() {
  try {
    await ensureSchema();
    const { rows } = await getPool().query('SELECT value FROM settings WHERE key = $1', [
      STORE_CONFIG_KEY,
    ]);
    if (!rows[0]) return mergeStoreConfig(DEFAULT_STORE_CONFIG);
    return mergeStoreConfig(JSON.parse(rows[0].value));
  } catch (error) {
    // Sin base de datos (p. ej. durante el build) se usan los valores por defecto.
    return mergeStoreConfig(DEFAULT_STORE_CONFIG);
  }
}

export async function saveStoreConfig(config) {
  await ensureSchema();
  const merged = mergeStoreConfig(config);
  await getPool().query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [STORE_CONFIG_KEY, JSON.stringify(merged)],
  );
  return merged;
}

// ---------- Preguntas frecuentes ----------

const DEFAULT_FAQS = [
  {
    question: '¿Los perfumes son originales?',
    answer:
      'Sí. Todos nuestros perfumes son 100% originales, sellados y traídos de distribuidores autorizados de marcas árabes como Lattafa, Armaf, Rasasi y Afnan.',
  },
  {
    question: '¿Cuánto demora la entrega?',
    answer:
      'En Pucallpa entregamos el mismo día o al día siguiente, gratis. A provincias enviamos por Shalom u Olva y llega en 2 a 5 días hábiles.',
  },
  {
    question: '¿Cómo pago?',
    answer:
      'Puedes pagar con Yape o Plin al finalizar tu compra. En Pucallpa también aceptamos pago contra entrega.',
  },
  {
    question: '¿Cuánto dura el aroma?',
    answer:
      'Los perfumes árabes son conocidos por su gran duración: la mayoría dura entre 8 y 12 horas en piel, y más en ropa. Escríbenos y te recomendamos según lo que buscas.',
  },
];

export async function listFaqs({ onlyActive = false } = {}) {
  try {
    await ensureSchema();
    const { rows } = await getPool().query(
      `SELECT id, question, answer, sort, active FROM faqs
       ${onlyActive ? 'WHERE active = true' : ''} ORDER BY sort, id`,
    );
    return rows;
  } catch (error) {
    return [];
  }
}

/** FAQs para la tienda: si todavía no cargaste ninguna, muestra las de ejemplo. */
export async function listPublicFaqs() {
  let total = 0;
  try {
    await ensureSchema();
    const { rows } = await getPool().query('SELECT count(*)::int AS n FROM faqs');
    total = rows[0].n;
  } catch (error) {
    return DEFAULT_FAQS.map((f, i) => ({ id: `d${i}`, ...f }));
  }
  if (total === 0) return DEFAULT_FAQS.map((f, i) => ({ id: `d${i}`, ...f }));
  return listFaqs({ onlyActive: true });
}

export async function createFaq({ question, answer }) {
  await ensureSchema();
  await getPool().query(
    `INSERT INTO faqs (question, answer, sort)
     VALUES ($1, $2, COALESCE((SELECT max(sort) + 1 FROM faqs), 0))`,
    [question, answer],
  );
}

export async function updateFaq(id, { question, answer, active }) {
  await ensureSchema();
  await getPool().query('UPDATE faqs SET question = $1, answer = $2, active = $3 WHERE id = $4', [
    question,
    answer,
    active,
    id,
  ]);
}

export async function deleteFaq(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM faqs WHERE id = $1', [id]);
}

// ---------- Opiniones de clientes ----------

export async function listTestimonials({ onlyActive = false } = {}) {
  try {
    await ensureSchema();
    const { rows } = await getPool().query(
      `SELECT id, name, city, text, rating, sort, active FROM testimonials
       ${onlyActive ? 'WHERE active = true' : ''} ORDER BY sort, id`,
    );
    return rows;
  } catch (error) {
    return [];
  }
}

export async function createTestimonial({ name, city, text, rating }) {
  await ensureSchema();
  await getPool().query(
    `INSERT INTO testimonials (name, city, text, rating, sort)
     VALUES ($1, $2, $3, $4, COALESCE((SELECT max(sort) + 1 FROM testimonials), 0))`,
    [name, city || null, text, rating],
  );
}

export async function updateTestimonial(id, { name, city, text, rating, active }) {
  await ensureSchema();
  await getPool().query(
    'UPDATE testimonials SET name = $1, city = $2, text = $3, rating = $4, active = $5 WHERE id = $6',
    [name, city || null, text, rating, active, id],
  );
}

export async function deleteTestimonial(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM testimonials WHERE id = $1', [id]);
}

// ---------- Pedidos web ----------

const ORDER_COLUMNS = `id, code, token, status, customer_name, doc, phone, email, department, province,
  district, address, reference, shipping_name, ship_type, ship_courier, shipping_cost, subtotal, total, payment_method,
  customer_id,
  operation_number, voucher_url, customer_notes, tracking, admin_note, sale_ids, created_at, updated_at`;

async function attachItems(orders) {
  if (orders.length === 0) return orders;
  const { rows } = await getPool().query(
    `SELECT i.id, i.order_id, i.perfume_id, i.name, i.quantity, i.unit_price, i.line_total,
            i.reserved_qty, p.image_url
     FROM web_order_items i LEFT JOIN perfumes p ON p.id = i.perfume_id
     WHERE i.order_id = ANY($1::int[]) ORDER BY i.id`,
    [orders.map((o) => o.id)],
  );
  const byOrder = new Map(orders.map((o) => [o.id, []]));
  for (const row of rows) byOrder.get(row.order_id)?.push(row);
  return attachShipmentsToWebOrders(orders.map((o) => ({ ...o, items: byOrder.get(o.id) || [] })));
}

/** Stock del almacén de cada perfume: { [id]: unidades } (para avisar qué va en reserva). */
export async function getPerfumeStockMap() {
  await ensureSchema();
  const { rows } = await getPool().query('SELECT id, stock FROM perfumes');
  return Object.fromEntries(rows.map((r) => [r.id, Math.max(0, Number(r.stock) || 0)]));
}

/**
 * Crea un pedido desde el checkout. La web no cobra con tarjeta: el pedido
 * queda «Por confirmar» (paga y sube su comprobante) o «Esperando WhatsApp».
 * Los precios y el envío se calculan aquí (nunca se confía en lo que manda el
 * navegador). `input`: customerName, phone, `shipping` (la forma de entrega
 * elegida, ya buscada en Tienda → Envíos), `freeFrom` (envío gratis desde),
 * y según el tipo de entrega: district, address y reference (domicilio) o
 * department, province, district, agency y doc (agencia); ya revisados. Más
 * los items del carrito. La agencia se guarda en `reference` (sin `address`).
 * `paymentMethod`: 'whatsapp' (queda «Esperando WhatsApp») o 'yape',
 * 'transfer', 'contraentrega' (queda «Por confirmar» hasta validar el pago).
 */
export async function createWebOrder(input) {
  await ensureSchema();
  const paymentMethod = PAYMENT_METHODS[input.paymentMethod] ? input.paymentMethod : WHATSAPP_PAYMENT;
  const shipping = input.shipping;
  if (!shipping?.name) throw new Error('Elige dónde recibes tu pedido.');
  const none = { department: null, province: null, district: null, address: null, reference: null, doc: null };
  const destination =
    shipping.type === 'agencia'
      ? {
          ...none,
          department: input.department || null,
          province: input.province || null,
          district: input.district || null,
          reference: input.agency || null,
          doc: shipping.askDoc ? input.doc || null : null,
        }
      : shipping.type === 'domicilio'
        ? {
            ...none,
            department: shipping.department || null,
            province: shipping.province || null,
            district: input.district || null,
            address: input.address || null,
            reference: input.reference || null,
          }
        : none;

  // Agrupa por perfume y tamaño (frasco, o decant de N ml): podría venir dos veces.
  const qtyByKey = new Map();
  for (const item of input.items.slice(0, 30)) {
    const id = Number(item.id);
    const qty = Math.max(0, Math.min(20, Math.floor(Number(item.qty) || 0)));
    const ml = Number(item.ml) > 0 ? Number(item.ml) : null;
    if (!id || !qty) continue;
    const key = `${id}:${ml ?? ''}`;
    const prev = qtyByKey.get(key);
    qtyByKey.set(key, { id, ml, qty: (prev?.qty || 0) + qty });
  }
  if (qtyByKey.size === 0) throw new Error('Tu carrito está vacío.');
  const hasDecants = [...qtyByKey.values()].some((l) => l.ml);
  // Precio de cada decant calculado aquí, nunca el que manda el navegador.
  const decantOffers = hasDecants ? await getDecantOffers() : new Map();

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    // Lo que no hay en el almacén va en reserva (se pide al proveedor y llega
    // después); si las reservas están apagadas en Tienda → Ajustes, no se puede
    // pedir. El stock se descuenta recién al registrar el pedido como venta.
    const { rows: perfumes } = await client.query(
      'SELECT id, name, price, stock FROM perfumes WHERE id = ANY($1::int[])',
      [[...new Set([...qtyByKey.values()].map((l) => l.id))]],
    );
    const lines = [];
    const problems = [];
    for (const { id, ml, qty } of qtyByKey.values()) {
      const perfume = perfumes.find((p) => p.id === id);
      const decantPrice = ml ? decantOffers.get(id)?.find((s) => s.ml === ml)?.price : null;
      if (!perfume || (ml ? !decantPrice : Number(perfume.price) <= 0)) {
        problems.push('Uno de los perfumes de tu carrito ya no está disponible.');
        continue;
      }
      // Los decants salen de los ml abiertos: no dependen del stock de frascos.
      if (!ml) {
        const problem = stockProblem(perfume.name, perfume.stock, qty, input.reserve);
        if (problem) {
          problems.push(problem);
          continue;
        }
      }
      const unitPrice = ml ? Number(decantPrice) : Number(perfume.price);
      lines.push({
        perfumeId: id,
        decantMl: ml,
        name: ml ? decantName(perfume.name, ml) : perfume.name,
        quantity: qty,
        unitPrice,
        lineTotal: Math.round(unitPrice * qty * 100) / 100,
        reservedQty: ml ? 0 : reservedUnits(perfume.stock, qty),
      });
    }
    if (problems.length) throw new Error(problems.join(' '));

    const subtotal = Math.round(lines.reduce((sum, l) => sum + l.lineTotal, 0) * 100) / 100;
    // El envío según Tienda → Envíos (gratis si la compra llega a «envío gratis desde»).
    const shippingPrice = shippingCost(shipping, subtotal, input.freeFrom);
    const total = Math.round((subtotal + shippingPrice) * 100) / 100;
    const token = crypto.randomBytes(16).toString('hex');

    const { rows: seq } = await client.query("SELECT nextval('web_order_code_seq') AS n");
    const code = `ALV-${String(seq[0].n).padStart(5, '0')}`;

    const status = orderStatusFor(paymentMethod);
    const { rows } = await client.query(
      `INSERT INTO web_orders (code, token, status, customer_name, phone, department, province,
         district, shipping_name, shipping_cost, subtotal, total, payment_method, doc, address, reference,
         ship_type, ship_courier, customer_id, email, ready_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,
               CASE WHEN $21::boolean THEN NULL ELSE now() END)
       RETURNING ${ORDER_COLUMNS}`,
      [
        code,
        token,
        status,
        input.customerName,
        input.phone,
        destination.department,
        destination.province,
        destination.district,
        shipping.name,
        shippingPrice,
        subtotal,
        total,
        paymentMethod,
        destination.doc,
        destination.address,
        destination.reference,
        shipping.type,
        shipping.type === 'agencia' ? shipping.courier || null : null,
        input.customerId || null,
        input.email || null,
        // Sin comprobante todavía: no cuenta para el aviso del panel.
        status === VOUCHER_STATUS,
      ],
    );
    const order = rows[0];
    for (const l of lines) {
      await client.query(
        `INSERT INTO web_order_items (order_id, perfume_id, name, quantity, unit_price, line_total, decant_ml, reserved_qty)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [order.id, l.perfumeId, l.name, l.quantity, l.unitPrice, l.lineTotal, l.decantMl, l.reservedQty],
      );
    }
    await client.query('COMMIT');
    return { ...order, items: lines };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function getWebOrderByToken(code, token) {
  await ensureSchema();
  if (!code || !token) return null;
  const { rows } = await getPool().query(
    `SELECT ${ORDER_COLUMNS} FROM web_orders WHERE code = $1`,
    [code],
  );
  const order = rows[0];
  if (!order) return null;
  const a = Buffer.from(String(order.token));
  const b = Buffer.from(String(token));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return (await attachItems([order]))[0];
}

/** Guarda (o cambia) el comprobante de pago que subió el cliente. */
/**
 * Guarda el comprobante. Si el pedido esperaba el comprobante, recién ahí
 * cuenta: pasa a «Por confirmar» y avisa en el panel.
 */
export async function setWebOrderVoucher(id, url) {
  await ensureSchema();
  await getPool().query(
    `UPDATE web_orders
     SET voucher_url = $1,
         status = CASE WHEN status = $3 THEN 'pendiente' ELSE status END,
         ready_at = COALESCE(ready_at, now()),
         updated_at = now()
     WHERE id = $2`,
    [url, id, VOUCHER_STATUS],
  );
}

/** Seguimiento público: código + últimos 9 dígitos del celular. */
export async function findWebOrderForTracking(code, phone) {
  await ensureSchema();
  const digits = String(phone || '').replace(/\D/g, '');
  if (!code || digits.length < 6) return null;
  const { rows } = await getPool().query(
    `SELECT ${ORDER_COLUMNS} FROM web_orders WHERE code = $1`,
    [String(code).trim().toUpperCase()],
  );
  const order = rows[0];
  if (!order) return null;
  const saved = String(order.phone).replace(/\D/g, '');
  if (saved.slice(-9) !== digits.slice(-9)) return null;
  return (await attachItems([order]))[0];
}

export async function listWebOrders({ status } = {}) {
  await ensureSchema();
  const params = [];
  let where = '';
  if (status && ORDER_STATUSES[status]) {
    params.push(status);
    where = 'WHERE status = $1';
  }
  const { rows } = await getPool().query(
    `SELECT ${ORDER_COLUMNS} FROM web_orders ${where} ORDER BY created_at DESC LIMIT 300`,
    params,
  );
  return attachItems(rows);
}

/**
 * Para el aviso en el panel: el último pedido que «cuenta» y cuántos llegaron
 * después de `since`. Un pedido con Yape/Plin o transferencia cuenta recién al
 * subir su comprobante (`ready_at`). `latest.id` es la marca de ese momento
 * (milisegundos), que el panel guarda para preguntar por los siguientes.
 */
export async function getNewWebOrders(since = 0) {
  await ensureSchema();
  const sinceMs = Number(since) || 0;
  const mark = 'floor(extract(epoch from ready_at) * 1000)::bigint';
  const { rows } = await getPool().query(
    `SELECT (SELECT COUNT(*)::int FROM web_orders WHERE ready_at IS NOT NULL AND ${mark} > $1) AS new_count,
            w.mark, w.code, w.total, w.customer_name
     FROM (SELECT 1) one
     LEFT JOIN LATERAL (
       SELECT ${mark} AS mark, code, total, customer_name FROM web_orders
       WHERE ready_at IS NOT NULL ORDER BY ready_at DESC LIMIT 1
     ) w ON true`,
    [sinceMs],
  );
  const row = rows[0];
  return {
    // Una pestaña abierta antes de este cambio manda un id de pedido (número chico): no se avisa de más.
    newCount: sinceMs > 0 && sinceMs < 1e12 ? 0 : row.new_count,
    latest: row.mark
      ? { id: Number(row.mark), code: row.code, total: Number(row.total), customerName: row.customer_name }
      : null,
  };
}

export async function countWebOrdersByStatus() {
  try {
    await ensureSchema();
    const { rows } = await getPool().query(
      'SELECT status, count(*)::int AS n FROM web_orders GROUP BY status',
    );
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  } catch (error) {
    return {};
  }
}

// Estados en los que el pedido ya se considera pagado y debe contar como venta.
// Contra entrega solo se cobra al entregar.
const PAID_STATUSES = ['pagado', 'preparando', 'enviado', 'entregado'];

/** ¿Pasar este pedido a `nextStatus` debe registrarlo como venta automáticamente? */
export async function shouldAutoRegisterWebOrder(id, nextStatus) {
  await ensureSchema();
  const { rows } = await getPool().query(
    'SELECT sale_ids, payment_method FROM web_orders WHERE id = $1',
    [id],
  );
  const order = rows[0];
  if (!order || order.sale_ids?.length) return false;
  if (!PAID_STATUSES.includes(nextStatus)) return false;
  return order.payment_method !== 'contraentrega' || nextStatus === 'entregado';
}

export async function updateWebOrder(id, { status, tracking, adminNote }) {
  await ensureSchema();
  if (!ORDER_STATUSES[status]) throw new Error('Estado no válido.');
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE web_orders SET status = $1, tracking = $2, admin_note = $3, updated_at = now(),
         ready_at = CASE WHEN $1::text = '${VOUCHER_STATUS}' THEN ready_at ELSE COALESCE(ready_at, now()) END
       WHERE id = $4 RETURNING ${ORDER_COLUMNS}`,
      [status, tracking || null, adminNote || null, id],
    );
    const order = rows[0];
    if (!order) throw new Error('El pedido no existe.');
    // Si el pedido ya se registró como venta, la marca de "entregado" se sincroniza.
    if (order.sale_ids?.length) {
      await client.query('UPDATE sales SET delivered = $1 WHERE id = ANY($2::int[])', [
        status === 'entregado',
        order.sale_ids,
      ]);
    }
    await client.query('COMMIT');
    return order;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Convierte un pedido web en ventas (una por perfume): descuenta stock y entra
 * al Resumen, igual que una venta registrada a mano. Solo se puede hacer una vez.
 */
export async function registerWebOrderAsSales(id, { soldByName } = {}) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT ${ORDER_COLUMNS} FROM web_orders WHERE id = $1 FOR UPDATE`, [id]);
    const order = rows[0];
    if (!order) throw new Error('El pedido no existe.');
    if (order.sale_ids?.length) throw new Error('Este pedido ya se registró como venta.');
    if (order.status === 'cancelado') throw new Error('No se puede registrar un pedido cancelado.');

    const { rows: items } = await client.query(
      'SELECT perfume_id, name, quantity, unit_price, decant_ml FROM web_order_items WHERE order_id = $1',
      [id],
    );
    const saleIds = [];
    for (const item of items) {
      if (!item.perfume_id) throw new Error(`El perfume "${item.name}" ya no existe en el catálogo.`);
      // Un decant sale de los ml abiertos del perfume; un frasco, del stock.
      const decantMl = item.decant_ml == null ? null : Number(item.decant_ml);
      let decantUnitCost = null;
      if (decantMl) {
        decantUnitCost = await takeDecantMl(client, {
          perfumeId: item.perfume_id,
          quantity: item.quantity,
          decantMl,
        });
      } else {
        const { rows: stockRows } = await client.query(
          'SELECT stock FROM perfumes WHERE id = $1 FOR UPDATE',
          [item.perfume_id],
        );
        if (!stockRows[0] || stockRows[0].stock < item.quantity) {
          throw new Error(
            `No hay stock suficiente de ${item.name} (disponible: ${stockRows[0]?.stock ?? 0}).`,
          );
        }
      }
      const { rows: saleRows } = await client.query(
        `INSERT INTO sales (perfume_id, quantity, unit_price, payment_type, customer_name, sold_by_role, sold_by_name,
           delivered, commission_amount, decant_ml, decant_unit_cost)
         VALUES ($1, $2, $3, 'contado', $4, 'admin', $5, $6, NULL, $7, $8) RETURNING id`,
        [
          item.perfume_id,
          item.quantity,
          item.unit_price,
          `${order.customer_name} (web ${order.code})`,
          soldByName || 'Tienda web',
          order.status === 'entregado',
          decantMl,
          decantUnitCost,
        ],
      );
      saleIds.push(saleRows[0].id);
      if (!decantMl) {
        await client.query('UPDATE perfumes SET stock = stock - $1 WHERE id = $2', [
          item.quantity,
          item.perfume_id,
        ]);
      }
      // Desglose de la venta (el envío lo pagó el cliente: no cuenta como costo).
      await recordSaleBreakdown(client, saleRows[0].id);
    }
    const nextStatus = ['pendiente', WHATSAPP_ORDER_STATUS, VOUCHER_STATUS].includes(order.status)
      ? 'pagado'
      : order.status;
    await client.query(
      'UPDATE web_orders SET sale_ids = $1, status = $2, updated_at = now() WHERE id = $3',
      [saleIds, nextStatus, id],
    );
    await client.query('COMMIT');
    return saleIds;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteWebOrder(id) {
  await ensureSchema();
  const { rows } = await getPool().query('SELECT sale_ids FROM web_orders WHERE id = $1', [id]);
  if (rows[0]?.sale_ids?.length) {
    throw new Error(
      'Este pedido ya se registró como venta. Márcalo como cancelado o elimina primero las ventas.',
    );
  }
  await getPool().query('DELETE FROM web_orders WHERE id = $1', [id]);
}

// ---------- Libro de reclamaciones ----------

export async function createComplaint(data) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `INSERT INTO complaints (kind, name, doc, address, phone, email, guardian, item_type, amount,
       item_desc, order_code, detail, request)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id, created_at`,
    [
      data.kind,
      data.name,
      data.doc,
      data.address,
      data.phone || null,
      data.email,
      data.guardian || null,
      data.itemType,
      data.amount || null,
      data.itemDesc || null,
      data.orderCode || null,
      data.detail,
      data.request || null,
    ],
  );
  const { id, created_at: createdAt } = rows[0];
  const number = `${String(id).padStart(6, '0')}-${new Date(createdAt).getFullYear()}`;
  await getPool().query('UPDATE complaints SET number = $1 WHERE id = $2', [number, id]);
  return number;
}

export async function listComplaints() {
  await ensureSchema();
  const { rows } = await getPool().query('SELECT * FROM complaints ORDER BY created_at DESC');
  return rows;
}

export async function updateComplaint(id, { status, response }) {
  await ensureSchema();
  await getPool().query('UPDATE complaints SET status = $1, response = $2 WHERE id = $3', [
    status,
    response || null,
    id,
  ]);
}

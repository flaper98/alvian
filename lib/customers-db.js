// Cuentas de clientes de la tienda en la base (tabla `customers`, ver lib/db.js).
import { ensureSchema, getPool } from './db';

const COLUMNS = 'id, name, email, phone, doc, active, created_at, last_login_at';

/** Crea la cuenta. Si el correo ya existe, avisa con un error claro. */
export async function createCustomer({ name, email, phone, doc, passwordHash }) {
  await ensureSchema();
  try {
    const { rows } = await getPool().query(
      `INSERT INTO customers (name, email, phone, doc, password_hash, last_login_at)
       VALUES ($1, $2, $3, $4, $5, now()) RETURNING ${COLUMNS}, password_hash`,
      [name, email, phone, doc || null, passwordHash],
    );
    return rows[0];
  } catch (error) {
    if (error?.code === '23505') {
      throw new Error('Ya existe una cuenta con ese correo. Ingresa con tu contraseña.');
    }
    throw error;
  }
}

/** Con la contraseña guardada (para revisar el ingreso). */
export async function findCustomerByEmail(email) {
  await ensureSchema();
  const { rows } = await getPool().query(`SELECT ${COLUMNS}, password_hash FROM customers WHERE email = $1`, [
    email,
  ]);
  return rows[0] || null;
}

/** Con la contraseña guardada (la sesión revisa que no haya cambiado). */
export async function getCustomerById(id) {
  await ensureSchema();
  const { rows } = await getPool().query(`SELECT ${COLUMNS}, password_hash FROM customers WHERE id = $1`, [id]);
  return rows[0] || null;
}

export async function touchCustomerLogin(id) {
  await ensureSchema();
  await getPool().query('UPDATE customers SET last_login_at = now() WHERE id = $1', [id]);
}

export async function updateCustomerProfile(id, { name, phone, doc }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `UPDATE customers SET name = $1, phone = $2, doc = $3 WHERE id = $4 RETURNING ${COLUMNS}`,
    [name, phone, doc || null, id],
  );
  return rows[0] || null;
}

export async function setCustomerPassword(id, passwordHash) {
  await ensureSchema();
  const { rows } = await getPool().query('UPDATE customers SET password_hash = $1 WHERE id = $2 RETURNING id', [
    passwordHash,
    id,
  ]);
  return rows[0] || null;
}

export async function setCustomerActive(id, active) {
  await ensureSchema();
  const { rows } = await getPool().query('UPDATE customers SET active = $1 WHERE id = $2 RETURNING id, active', [
    active,
    id,
  ]);
  return rows[0] || null;
}

/** Para el panel: todas las cuentas (las más nuevas primero) con cuántos pedidos y cuánto compraron. */
export async function listCustomers({ search = '' } = {}) {
  await ensureSchema();
  const term = String(search || '').trim();
  const { rows } = await getPool().query(
    `SELECT c.id, c.name, c.email, c.phone, c.doc, c.active, c.created_at, c.last_login_at,
            COUNT(o.id)::int AS orders,
            COALESCE(SUM(o.total) FILTER (WHERE o.status IN ('pagado', 'preparando', 'enviado', 'entregado')), 0) AS paid_total
     FROM customers c
     LEFT JOIN web_orders o ON o.customer_id = c.id
     WHERE $1 = '' OR c.name ILIKE '%' || $1 || '%' OR c.email ILIKE '%' || $1 || '%' OR c.phone LIKE '%' || $1 || '%'
     GROUP BY c.id
     ORDER BY c.created_at DESC
     LIMIT 500`,
    [term],
  );
  return rows;
}

/** Los pedidos de un cliente (para «Mi cuenta»), los más nuevos primero. */
export async function listCustomerOrders(customerId) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT o.id, o.code, o.token, o.status, o.total, o.payment_method, o.shipping_name, o.voucher_url, o.created_at,
            (SELECT COALESCE(SUM(i.quantity), 0)::int FROM web_order_items i WHERE i.order_id = o.id) AS units,
            (SELECT string_agg(i.name || CASE WHEN i.reserved_qty > 0 THEN ' (reserva)' ELSE '' END, ', ' ORDER BY i.id)
               FROM web_order_items i WHERE i.order_id = o.id) AS names
     FROM web_orders o
     WHERE o.customer_id = $1
     ORDER BY o.created_at DESC
     LIMIT 100`,
    [customerId],
  );
  return rows;
}

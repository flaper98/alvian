// Sesión de los clientes de la tienda (aparte de la del panel). Es una cookie
// firmada con SESSION_SECRET que guarda el id del cliente y una «huella» de su
// contraseña: si la cambia (o le das una temporal desde el panel), las
// sesiones abiertas dejan de servir.
import crypto from 'crypto';
import { cookies } from 'next/headers';
import { getCustomerById } from './customers-db';

export const CUSTOMER_COOKIE = 'alvian_cliente';
const MAX_AGE = 60 * 60 * 24 * 30; // 30 días

export const customerCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/',
  maxAge: MAX_AGE,
};

function sign(payload) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('Falta configurar la variable de entorno SESSION_SECRET.');
  return crypto.createHmac('sha256', `cliente:${secret}`).update(payload).digest('hex');
}

function passwordMark(passwordHash) {
  return crypto.createHash('sha256').update(String(passwordHash || '')).digest('hex').slice(0, 16);
}

/** El valor de la cookie para este cliente (`customer` trae id y password_hash). */
export function customerCookieValue(customer) {
  const payload = Buffer.from(
    JSON.stringify({ c: customer.id, p: passwordMark(customer.password_hash), e: Date.now() + MAX_AGE * 1000 }),
  ).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function parse(value) {
  if (!value) return null;
  const dot = value.lastIndexOf('.');
  if (dot < 1) return null;
  const payload = value.slice(0, dot);
  const a = Buffer.from(value.slice(dot + 1));
  const b = Buffer.from(sign(payload));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!Number.isInteger(data?.c) || !data.p || !(Number(data.e) > Date.now())) return null;
    return data;
  } catch (error) {
    return null;
  }
}

/** Guarda la sesión del cliente (en una acción del servidor). */
export async function startCustomerSession(customer) {
  (await cookies()).set(CUSTOMER_COOKIE, customerCookieValue(customer), customerCookieOptions);
}

export async function endCustomerSession() {
  (await cookies()).delete(CUSTOMER_COOKIE);
}

/**
 * El cliente que tiene la sesión abierta { id, name, email, phone, doc, ... },
 * o null (sin sesión, cuenta desactivada o contraseña cambiada).
 */
export async function getCurrentCustomer() {
  try {
    const data = parse((await cookies()).get(CUSTOMER_COOKIE)?.value);
    if (!data) return null;
    const customer = await getCustomerById(data.c);
    if (!customer || !customer.active || passwordMark(customer.password_hash) !== data.p) return null;
    const { password_hash: _hash, ...safe } = customer;
    return safe;
  } catch (error) {
    return null;
  }
}

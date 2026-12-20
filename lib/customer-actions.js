'use server';

// Acciones de las cuentas de clientes: crear cuenta, ingresar, salir, cambiar
// datos y contraseña (en /cuenta y antes de comprar), y desde el panel dar una
// contraseña temporal o desactivar una cuenta (/admin/clientes).
import crypto from 'crypto';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import {
  COOKIE_NAME,
  getActiveSessionUser,
  hashPassword,
  verifyPassword,
} from './auth';
import {
  LOGIN_LOCK_MINUTES,
  LOGIN_MAX_FAILURES,
  clearLoginFailures,
  countRecentLoginFailures,
  recordLoginFailure,
} from './db';
import {
  createCustomer,
  findCustomerByEmail,
  getCustomerById,
  setCustomerActive,
  setCustomerPassword,
  touchCustomerLogin,
  updateCustomerProfile,
} from './customers-db';
import { checkCustomerForm, normalizeEmail, passwordProblem, safeNext, temporaryPassword } from './customers.mjs';
import { endCustomerSession, getCurrentCustomer, startCustomerSession } from './customer-session';

const field = (formData, key, max = 200) => String(formData.get(key) ?? '').slice(0, max);

/** Lo escrito, para volver a mostrarlo si hay un error (nunca la contraseña). */
function keep(formData) {
  return {
    name: field(formData, 'name', 120),
    email: field(formData, 'email', 120),
    phone: field(formData, 'phone', 20),
    doc: field(formData, 'doc', 20),
    terms: formData.get('terms') === 'on',
  };
}

export async function registerCustomerAction(prevState, formData) {
  // Campo trampa para bots: una persona nunca lo ve ni lo llena.
  if (field(formData, 'website')) return { error: 'No se pudo crear la cuenta.' };
  const form = {
    ...keep(formData),
    password: field(formData, 'password'),
    password2: field(formData, 'password2'),
    terms: formData.get('terms') === 'on',
  };
  const check = checkCustomerForm(form);
  if (!check.ok) return { error: check.message, invalid: check.invalid, fields: keep(formData) };
  try {
    const customer = await createCustomer({ ...check.data, passwordHash: hashPassword(form.password) });
    await startCustomerSession(customer);
  } catch (error) {
    const known = /Ya existe una cuenta/.test(error.message);
    return {
      error: known ? error.message : 'No se pudo crear tu cuenta. Intenta de nuevo.',
      invalid: known ? { email: true } : {},
      fields: keep(formData),
    };
  }
  revalidatePath('/cuenta');
  redirect(safeNext(field(formData, 'next')));
}

export async function loginCustomerAction(prevState, formData) {
  const email = normalizeEmail(field(formData, 'email', 120));
  const password = field(formData, 'password');
  const fields = { email: field(formData, 'email', 120) };
  if (!email || !password) return { error: 'Escribe tu correo y tu contraseña.', fields };

  // Contra quien prueba contraseñas: tras varios intentos fallidos con ese
  // correo o desde esa conexión, se bloquea un rato.
  const ip = ((await headers()).get('x-forwarded-for') || '').split(',')[0].trim() || 'desconocida';
  const keys = [`c:${email.slice(0, 80)}`, `cip:${ip.slice(0, 60)}`];
  const locked = `Demasiados intentos fallidos. Espera ${LOGIN_LOCK_MINUTES} minutos y vuelve a probar.`;
  try {
    if ((await countRecentLoginFailures(keys)) >= LOGIN_MAX_FAILURES) return { error: locked, fields };
  } catch (error) {
    // Si la base no responde, igual se revisa la contraseña (con la pausa de abajo).
  }

  let customer = null;
  try {
    customer = await findCustomerByEmail(email);
  } catch (error) {
    return { error: 'No pudimos revisar tu cuenta. Intenta de nuevo.', fields };
  }
  if (!customer || !verifyPassword(password, customer.password_hash)) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await recordLoginFailure(keys).catch(() => {});
    return { error: 'Correo o contraseña incorrectos.', fields };
  }
  if (!customer.active) {
    return { error: 'Tu cuenta está desactivada. Escríbenos por WhatsApp y te ayudamos.', fields };
  }
  await clearLoginFailures(keys).catch(() => {});
  try {
    await startCustomerSession(customer);
    await touchCustomerLogin(customer.id).catch(() => {});
  } catch (error) {
    return { error: 'No se pudo iniciar tu sesión. Intenta de nuevo.', fields };
  }
  revalidatePath('/cuenta');
  redirect(safeNext(field(formData, 'next')));
}

export async function logoutCustomerAction() {
  await endCustomerSession();
  revalidatePath('/cuenta');
  redirect('/');
}

export async function updateCustomerProfileAction(prevState, formData) {
  const current = await getCurrentCustomer();
  if (!current) return { error: 'Tu sesión terminó. Vuelve a ingresar.' };
  const check = checkCustomerForm({ ...keep(formData), email: current.email }, { withPassword: false });
  if (!check.ok) return { error: check.message, invalid: check.invalid };
  try {
    await updateCustomerProfile(current.id, check.data);
  } catch (error) {
    return { error: 'No se pudieron guardar tus datos. Intenta de nuevo.' };
  }
  revalidatePath('/cuenta');
  return { error: null, success: 'Tus datos se guardaron.' };
}

export async function changeCustomerPasswordAction(prevState, formData) {
  const current = await getCurrentCustomer();
  if (!current) return { error: 'Tu sesión terminó. Vuelve a ingresar.' };
  const now = field(formData, 'current');
  const next = field(formData, 'password');
  const again = field(formData, 'password2');
  const full = await getCustomerById(current.id);
  if (!full || !verifyPassword(now, full.password_hash)) {
    return { error: 'Tu contraseña actual no es correcta.', invalid: { current: true } };
  }
  const problem = passwordProblem(next);
  if (problem) return { error: problem, invalid: { password: true } };
  if (next !== again) return { error: 'Las contraseñas nuevas no coinciden.', invalid: { password2: true } };
  try {
    const passwordHash = hashPassword(next);
    await setCustomerPassword(current.id, passwordHash);
    // La sesión se renueva con la contraseña nueva (las otras se cierran).
    await startCustomerSession({ id: current.id, password_hash: passwordHash });
  } catch (error) {
    return { error: 'No se pudo cambiar tu contraseña. Intenta de nuevo.' };
  }
  return { error: null, success: 'Listo: tu contraseña se cambió.' };
}

// ---------- Panel (solo admin) ----------

async function requireAdmin() {
  const cookieStore = await cookies();
  const user = await getActiveSessionUser(cookieStore.get(COOKIE_NAME)?.value);
  if (!user || user.role !== 'admin') throw new Error('No autorizado.');
}

/** Da una contraseña temporal (para mandarla por WhatsApp a quien la olvidó). */
export async function resetCustomerPasswordAction(id) {
  try {
    await requireAdmin();
    const password = temporaryPassword(() => crypto.randomInt(0, 1_000_000) / 1_000_000);
    const done = await setCustomerPassword(Number(id), hashPassword(password));
    if (!done) return { error: 'La cuenta no existe.' };
    return { error: null, password };
  } catch (error) {
    return { error: error.message || 'No se pudo cambiar la contraseña.' };
  }
}

export async function setCustomerActiveAction(id, active) {
  try {
    await requireAdmin();
    await setCustomerActive(Number(id), Boolean(active));
  } catch (error) {
    return { error: error.message || 'No se pudo cambiar la cuenta.' };
  }
  revalidatePath('/admin/clientes');
  return { error: null };
}

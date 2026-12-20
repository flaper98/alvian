// Cuentas de clientes de la tienda: el cliente crea su cuenta (nombre, correo,
// celular, DNI y contraseña) antes de comprar, y luego ve sus pedidos en
// /cuenta. Lógica pura: la usan los formularios, el servidor y las pruebas
// (tests/customers.test.mjs).

import { cleanName, isValidDoc, isValidName, isValidPhone, normalizeDoc, normalizePhone } from './checkout-whatsapp.mjs';

export const PASSWORD_MIN = 8;

/** Correo en minúsculas y sin espacios (se guarda y se busca así). */
export function normalizeEmail(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .slice(0, 120);
}

export function isValidEmail(value) {
  return /^[^\s@<>"',;:]+@[^\s@<>"',;:]+\.[a-z]{2,}$/i.test(normalizeEmail(value));
}

/** Al menos 8 caracteres, con alguna letra y algún número. */
export function passwordProblem(value) {
  const password = String(value ?? '');
  if (password.length < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`;
  if (password.length > 200) return 'La contraseña es demasiado larga.';
  if (!/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(password) || !/\d/.test(password)) {
    return 'La contraseña debe tener letras y números.';
  }
  return '';
}

/**
 * Revisa los datos de la cuenta. Con `withPassword` (al crearla) también la
 * contraseña, su repetición y los términos. Devuelve { ok, invalid, message,
 * data } con los datos ya limpios en `data`.
 */
export function checkCustomerForm(form, { withPassword = true } = {}) {
  const data = {
    name: cleanName(form?.name),
    email: normalizeEmail(form?.email),
    phone: normalizePhone(form?.phone),
    doc: normalizeDoc(form?.doc),
  };
  const invalid = {};
  const missing = [];
  const problems = [];
  const need = (field, label) => {
    if (data[field] || (field === 'password' && form?.password)) return;
    missing.push(label);
    invalid[field] = true;
  };
  const bad = (field, text) => {
    if (invalid[field]) return;
    invalid[field] = true;
    problems.push(text);
  };

  need('name', 'tu nombre');
  need('email', 'tu correo');
  need('phone', 'tu celular');
  need('doc', 'tu DNI');
  if (withPassword) need('password', 'una contraseña');

  if (data.name && !isValidName(data.name)) bad('name', 'Escribe tu nombre solo con letras.');
  if (data.name && isValidName(data.name) && !/\S+\s+\S+/.test(data.name)) {
    bad('name', 'Escribe tu nombre y apellido.');
  }
  if (data.email && !isValidEmail(data.email)) bad('email', 'Revisa tu correo: debe ser como nombre@gmail.com.');
  if (data.phone && !isValidPhone(data.phone)) bad('phone', 'Revisa tu celular: son 9 dígitos y empieza con 9.');
  if (data.doc && !isValidDoc(data.doc)) {
    bad('doc', 'Revisa tu DNI: son 8 dígitos (o de 9 a 12 si es carné de extranjería).');
  }
  if (withPassword) {
    const problem = form?.password ? passwordProblem(form.password) : '';
    if (problem) bad('password', problem);
    if (form?.password && !problem && form.password !== form?.password2) {
      bad('password2', 'Las contraseñas no coinciden.');
    }
    if (!form?.terms) {
      invalid.terms = true;
      problems.push('Acepta los términos y condiciones para crear tu cuenta.');
    }
  }
  if (missing.length) problems.unshift(`Falta completar ${missing.join(', ')}.`);
  return { ok: problems.length === 0, invalid, message: problems.join(' '), data };
}

/** Solo rutas de esta misma tienda ("/checkout"), para volver después de ingresar. */
export function safeNext(value, fallback = '/cuenta') {
  const next = String(value ?? '');
  return /^\/(?![/\\])[^\s]*$/.test(next) && next.length < 200 ? next : fallback;
}

/** Clave temporal para dar por WhatsApp: fácil de dictar (sin 0/O ni 1/l). */
export function temporaryPassword(random = Math.random) {
  const letters = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  let out = '';
  for (let i = 0; i < 5; i += 1) out += letters[Math.floor(random() * letters.length)];
  for (let i = 0; i < 3; i += 1) out += digits[Math.floor(random() * digits.length)];
  return out;
}

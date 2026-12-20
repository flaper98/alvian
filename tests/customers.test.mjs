import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkCustomerForm,
  isValidEmail,
  normalizeEmail,
  passwordProblem,
  safeNext,
  temporaryPassword,
} from '../lib/customers.mjs';

const OK = {
  name: '  Ana   Ruiz ',
  email: ' Ana.Ruiz@Gmail.COM ',
  phone: '+51 912 345 678',
  doc: '4567 8912',
  password: 'perfume2026',
  password2: 'perfume2026',
  terms: true,
};

test('crear cuenta: datos completos se limpian', () => {
  const r = checkCustomerForm(OK);
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.data, { name: 'Ana Ruiz', email: 'ana.ruiz@gmail.com', phone: '912345678', doc: '45678912' });
});

test('crear cuenta: avisa lo que falta y lo que está mal', () => {
  const empty = checkCustomerForm({});
  assert.equal(empty.ok, false);
  assert.equal(
    empty.message,
    'Falta completar tu nombre, tu correo, tu celular, tu DNI, una contraseña. Acepta los términos y condiciones para crear tu cuenta.',
  );
  const wrong = checkCustomerForm({ ...OK, name: 'Ana', email: 'ana@', phone: '12345', doc: '123', password2: 'otra' });
  assert.deepEqual(Object.keys(wrong.invalid).sort(), ['doc', 'email', 'name', 'password2', 'phone']);
  assert.match(wrong.message, /nombre y apellido/);
});

test('contraseña: 8 caracteres o más, con letras y números', () => {
  assert.equal(passwordProblem('perfume2026'), '');
  assert.match(passwordProblem('abc12'), /al menos 8/);
  assert.match(passwordProblem('solamenteletras'), /letras y números/);
  assert.match(passwordProblem('12345678'), /letras y números/);
  const r = checkCustomerForm({ ...OK, password: 'corta1', password2: 'corta1' });
  assert.deepEqual(r.invalid, { password: true });
});

test('editar datos: sin contraseña ni términos', () => {
  const r = checkCustomerForm({ name: 'Ana Ruiz', email: 'ana@gmail.com', phone: '912345678', doc: '45678912' }, { withPassword: false });
  assert.equal(r.ok, true, r.message);
});

test('correo: minúsculas, sin espacios y con dominio', () => {
  assert.equal(normalizeEmail('  JUAN@Hotmail.com '), 'juan@hotmail.com');
  assert.ok(isValidEmail('juan.perez+tienda@gmail.com'));
  assert.ok(!isValidEmail('juan@gmail'));
  assert.ok(!isValidEmail('juan gmail.com'));
});

test('volver después de ingresar: solo a páginas de la tienda', () => {
  assert.equal(safeNext('/checkout'), '/checkout');
  assert.equal(safeNext('https://malo.com'), '/cuenta');
  assert.equal(safeNext('//malo.com'), '/cuenta');
  assert.equal(safeNext('/\\malo.com'), '/cuenta');
  assert.equal(safeNext(''), '/cuenta');
  assert.equal(safeNext(undefined, '/'), '/');
});

test('contraseña temporal: 5 letras y 3 números fáciles de dictar', () => {
  const password = temporaryPassword(() => 0.5);
  assert.match(password, /^[a-z]{5}[2-9]{3}$/);
  assert.equal(passwordProblem(password), '');
  assert.match(temporaryPassword(), /^[abcdefghjkmnpqrstuvwxyz]{5}[2-9]{3}$/);
});

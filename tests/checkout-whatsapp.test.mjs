import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DELIVERY,
  buildOrderMessage,
  checkOrderForm,
  deliveryOfOrder,
  departmentsOf,
  districtsOf,
  formatPhone,
  isValidDestination,
  isValidPhone,
  orderMessageFromOrder,
  provincesOf,
} from '../lib/checkout-whatsapp.mjs';

const UBIGEO = JSON.parse(readFileSync(new URL('../lib/ubigeo-peru.json', import.meta.url), 'utf8'));

test('ubigeo: 25 departamentos, sin Coronel Portillo (Pucallpa es delivery)', () => {
  assert.equal(departmentsOf(UBIGEO).length, 25);
  assert.ok(provincesOf(UBIGEO, 'Ucayali').includes('Padre Abad'));
  assert.ok(!provincesOf(UBIGEO, 'Ucayali').includes('Coronel Portillo'));
  assert.ok(districtsOf(UBIGEO, 'Loreto', 'Maynas').includes('Iquitos'));
  assert.ok(districtsOf(UBIGEO, 'Callao', 'Callao').includes('Ventanilla'));
  const provinces = departmentsOf(UBIGEO).reduce((n, d) => n + provincesOf(UBIGEO, d).length, 0);
  assert.equal(provinces, 195);
  assert.ok(isValidDestination(UBIGEO, { department: 'Loreto', province: 'Maynas', district: 'Iquitos' }));
  assert.ok(!isValidDestination(UBIGEO, { department: 'Loreto', province: 'Maynas', district: 'Miraflores' }));
});

test('celular: 9 dígitos que empiezan con 9; acepta espacios y +51', () => {
  assert.ok(isValidPhone('987 654 321'));
  assert.ok(isValidPhone('+51 987654321'));
  assert.ok(!isValidPhone('87654321'));
  assert.ok(!isValidPhone('887654321'));
  assert.equal(formatPhone('987654321'), '987 654 321');
});

test('formulario: dice qué falta y marca esos campos', () => {
  const r = checkOrderForm({ ship: 'provincia', name: '', phone: '987654321', department: 'Loreto', province: 'Maynas', district: '', terms: true }, UBIGEO);
  assert.equal(r.ok, false);
  assert.equal(r.message, 'Falta completar tu nombre, el distrito.');
  assert.deepEqual(r.invalid, { name: true, district: true });
});

test('formulario: en Pucallpa no pide destino; los términos son obligatorios', () => {
  const base = { ship: 'pucallpa', name: 'Juan Pérez', phone: '987 654 321' };
  assert.equal(checkOrderForm({ ...base, terms: true }, UBIGEO).ok, true);
  const r = checkOrderForm({ ...base, terms: false }, UBIGEO);
  assert.equal(r.ok, false);
  assert.deepEqual(r.invalid, { terms: true });
});

test('formulario: celular mal escrito y destino inexistente', () => {
  const r = checkOrderForm(
    { ship: 'provincia', name: 'Ana', phone: '12345', department: 'Lima', province: 'Lima', district: 'Iquitos', terms: true },
    UBIGEO,
  );
  assert.equal(r.ok, false);
  assert.deepEqual(r.invalid, { phone: true, district: true });
});

test('mensaje de WhatsApp: delivery en Pucallpa', () => {
  const message = buildOrderMessage({
    code: 'ALV-1042',
    items: [{ quantity: 1, name: 'Mandarin Elixir', lineTotal: 189 }],
    total: 189,
    name: 'Juan Pérez',
    phone: '987654321',
    ship: 'pucallpa',
  });
  assert.equal(
    message,
    [
      'Hola Alvian, quiero hacer este pedido:',
      '',
      '*Pedido ALV-1042*',
      '• 1 x Mandarin Elixir — S/ 189.00',
      '*Total: S/ 189.00*',
      '',
      '*Mis datos*',
      'Nombre: Juan Pérez',
      'Celular: 987 654 321',
      'Entrega: Delivery en Pucallpa',
    ].join('\n'),
  );
});

test('mensaje de WhatsApp: provincia con destino (distrito, provincia, departamento)', () => {
  const order = {
    code: 'ALV-01001',
    items: [
      { quantity: 2, name: 'Yara', line_total: '298.00' },
      { quantity: 1, name: '9PM', line_total: '169.00' },
    ],
    total: '467.00',
    customer_name: 'Ana Ruiz',
    phone: '912345678',
    shipping_name: DELIVERY.provincia.name,
    department: 'Loreto',
    province: 'Maynas',
    district: 'Iquitos',
  };
  assert.equal(deliveryOfOrder(order).id, 'provincia');
  const message = orderMessageFromOrder(order);
  assert.ok(message.includes('• 2 x Yara — S/ 298.00\n• 1 x 9PM — S/ 169.00\n*Total: S/ 467.00*'));
  assert.ok(message.endsWith('Entrega: Envío a provincia\nDestino: Iquitos, Maynas, Loreto'));
});

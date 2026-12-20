import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CHECKOUT_STEP_FIELDS,
  buildOrderMessage,
  checkOrderForm,
  departmentsOf,
  districtsOf,
  firstStepWithErrors,
  formatPhone,
  isValidDestination,
  isValidDoc,
  isValidPhone,
  orderMessageFromOrder,
  provincesOf,
} from '../lib/checkout-whatsapp.mjs';
import { DEFAULT_SHIPPING_OPTIONS, deliveryOfOrder, normalizeShippingOptions } from '../lib/shipping.mjs';

const UBIGEO = JSON.parse(readFileSync(new URL('../lib/ubigeo-peru.json', import.meta.url), 'utf8'));
// Las formas de entrega de por defecto (Tienda → Envíos): Pucallpa a domicilio y otra ciudad por Shalom.
const OPTIONS = normalizeShippingOptions(DEFAULT_SHIPPING_OPTIONS);
const WITH = { options: OPTIONS, ubigeo: UBIGEO };
const step = (n) => ({ ...WITH, fields: CHECKOUT_STEP_FIELDS[n] });
const PUCALLPA = OPTIONS[0];

const PUCALLPA_FORM = {
  ship: 'pucallpa',
  district: 'Yarinacocha',
  address: 'Jr. Los Cedros 245',
  reference: 'Frente al parque',
  name: 'Juan Pérez',
  phone: '987 654 321',
  terms: true,
};

const SHALOM_FORM = {
  ship: 'provincia',
  department: 'Loreto',
  province: 'Maynas',
  district: 'Iquitos',
  agency: 'Shalom Iquitos, Av. Quiñones 1234',
  name: 'Ana Ruiz',
  phone: '912345678',
  doc: '45678912',
  terms: true,
};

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

test('DNI: 8 dígitos, o de 9 a 12 si es carné de extranjería', () => {
  assert.ok(isValidDoc('45678912'));
  assert.ok(isValidDoc('4567 8912'));
  assert.ok(isValidDoc('001234567'));
  assert.ok(!isValidDoc('1234567'));
  assert.ok(!isValidDoc('A1234567'));
});

test('formulario completo: Pucallpa a domicilio y otra ciudad por Shalom', () => {
  assert.equal(checkOrderForm(PUCALLPA_FORM, WITH).ok, true);
  assert.equal(checkOrderForm(SHALOM_FORM, WITH).ok, true);
});

test('formulario: primero pregunta dónde lo recibe', () => {
  const r = checkOrderForm({ ...PUCALLPA_FORM, ship: '' }, step(0));
  assert.equal(r.ok, false);
  assert.equal(r.message, 'Falta completar dónde recibes tu pedido.');
  assert.deepEqual(r.invalid, { ship: true });
  // Un valor raro no cuenta como elegido.
  assert.equal(checkOrderForm({ ...PUCALLPA_FORM, ship: 'constructor' }, WITH).invalid.ship, true);
});

test('Pucallpa: pide distrito (de los 3), dirección y referencia; no pide DNI', () => {
  const r = checkOrderForm({ ...PUCALLPA_FORM, district: '', address: '', reference: ' ' }, WITH);
  assert.equal(r.message, 'Falta completar tu distrito, tu dirección, una referencia.');
  assert.deepEqual(r.invalid, { district: true, address: true, reference: true });
  const far = checkOrderForm({ ...PUCALLPA_FORM, district: 'Iquitos' }, WITH);
  assert.deepEqual(far.invalid, { district: true });
  const short = checkOrderForm({ ...PUCALLPA_FORM, address: 'Jr' }, WITH);
  assert.deepEqual(short.invalid, { address: true });
  assert.equal(checkOrderForm({ ...PUCALLPA_FORM, doc: '' }, WITH).ok, true);
});

test('otra ciudad: pide destino, la agencia Shalom y el DNI', () => {
  const r = checkOrderForm({ ...SHALOM_FORM, district: '', agency: '', doc: '' }, WITH);
  assert.equal(r.message, 'Falta completar el distrito, la dirección de la agencia Shalom, tu DNI.');
  assert.deepEqual(r.invalid, { district: true, agency: true, doc: true });
  const wrong = checkOrderForm({ ...SHALOM_FORM, district: 'Miraflores', doc: '123' }, WITH);
  assert.deepEqual(wrong.invalid, { district: true, doc: true });
  // Lo que escribió para Pucallpa no molesta si cambió a otra ciudad.
  assert.equal(checkOrderForm({ ...SHALOM_FORM, address: 'x' }, WITH).ok, true);
});

test('formulario: celular mal escrito, nombre vacío y términos', () => {
  const r = checkOrderForm({ ...PUCALLPA_FORM, name: '', phone: '12345', terms: false }, WITH);
  assert.equal(r.ok, false);
  assert.deepEqual(r.invalid, { name: true, phone: true, terms: true });
  assert.equal(
    r.message,
    'Falta completar tu nombre. Revisa tu celular: son 9 dígitos y empieza con 9. Acepta los términos y condiciones para continuar.',
  );
});

test('por pasos: cada paso revisa solo lo suyo y se sabe a cuál volver', () => {
  const empty = { ship: 'pucallpa', terms: false };
  assert.deepEqual(checkOrderForm(empty, step(0)).invalid, { district: true });
  assert.deepEqual(checkOrderForm(empty, step(1)).invalid, { address: true, reference: true });
  assert.deepEqual(checkOrderForm(empty, step(2)).invalid, { name: true, phone: true });
  assert.deepEqual(checkOrderForm(empty, step(3)).invalid, { terms: true });
  assert.equal(checkOrderForm(PUCALLPA_FORM, step(1)).ok, true);
  assert.equal(firstStepWithErrors({ phone: true, terms: true }), 2);
  assert.equal(firstStepWithErrors({ agency: true }), 1);
  assert.equal(firstStepWithErrors({}), -1);
});

test('mensaje de WhatsApp: delivery en Pucallpa con dirección y referencia', () => {
  const message = buildOrderMessage({
    code: 'ALV-1042',
    items: [{ quantity: 1, name: 'Mandarin Elixir', lineTotal: 189 }],
    total: 189,
    ...PUCALLPA_FORM,
    delivery: PUCALLPA,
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
      'Dirección: Jr. Los Cedros 245, Yarinacocha',
      'Referencia: Frente al parque',
    ].join('\n'),
  );
});

test('mensaje de WhatsApp: un pedido viejo de Pucallpa (sin dirección) no inventa líneas', () => {
  const message = buildOrderMessage({ code: 'ALV-1', items: [], total: 0, name: 'Juan', phone: '987654321', delivery: PUCALLPA });
  assert.ok(message.endsWith('Celular: 987 654 321\nEntrega: Delivery en Pucallpa'));
});

test('mensaje de WhatsApp: otra ciudad, con DNI, destino y agencia Shalom (guardada en reference)', () => {
  const order = {
    code: 'ALV-01001',
    items: [
      { quantity: 2, name: 'Yara', line_total: '298.00' },
      { quantity: 1, name: '9PM', line_total: '169.00' },
    ],
    total: '467.00',
    customer_name: 'Ana Ruiz',
    phone: '912345678',
    doc: '45678912',
    // Un pedido de antes: sin tipo guardado, «Envío a provincia» era por Shalom.
    shipping_name: 'Envío a provincia',
    department: 'Loreto',
    province: 'Maynas',
    district: 'Iquitos',
    address: null,
    reference: 'Shalom Iquitos, Av. Quiñones 1234',
  };
  assert.deepEqual(deliveryOfOrder(order), { type: 'agencia', name: 'Envío a provincia', courier: 'Shalom' });
  const message = orderMessageFromOrder(order);
  assert.ok(message.includes('• 2 x Yara — S/ 298.00\n• 1 x 9PM — S/ 169.00\n*Total: S/ 467.00*'));
  assert.ok(
    message.endsWith(
      [
        'Celular: 912 345 678',
        'DNI: 45678912',
        'Entrega: Envío a provincia',
        'Destino: Iquitos, Maynas, Loreto',
        'Agencia Shalom: Shalom Iquitos, Av. Quiñones 1234',
      ].join('\n'),
    ),
  );
});

test('formas de entrega del panel: otra empresa, sin DNI, distritos propios y recojo', () => {
  const options = normalizeShippingOptions([
    { ...DEFAULT_SHIPPING_OPTIONS[0], districts: 'Callería, Manantay' },
    { ...DEFAULT_SHIPPING_OPTIONS[1], courier: 'Olva', askDoc: false },
    { ...DEFAULT_SHIPPING_OPTIONS[2], active: true },
  ]);
  const withOpts = { options, ubigeo: UBIGEO };
  // Yarinacocha ya no está en la lista de distritos.
  const far = checkOrderForm(PUCALLPA_FORM, withOpts);
  assert.deepEqual(far.invalid, { district: true });
  assert.equal(far.message, 'Elige tu distrito de Pucallpa.');
  // Por Olva sin DNI: no lo pide; el aviso nombra la empresa.
  assert.equal(checkOrderForm({ ...SHALOM_FORM, doc: '' }, withOpts).ok, true);
  assert.equal(
    checkOrderForm({ ...SHALOM_FORM, agency: '' }, withOpts).message,
    'Falta completar la dirección de la agencia Olva.',
  );
  // Recojo: solo nombre, celular y términos.
  const pickup = { ship: 'recojo', name: 'Juan Pérez', phone: '987654321', terms: true };
  assert.equal(checkOrderForm(pickup, withOpts).ok, true);
  // Una opción apagada no se puede elegir.
  assert.equal(checkOrderForm(pickup, WITH).invalid.ship, true);
});

test('domicilio sin lista de distritos: el cliente lo escribe', () => {
  const options = normalizeShippingOptions([{ ...DEFAULT_SHIPPING_OPTIONS[0], districts: [] }]);
  const r = checkOrderForm({ ...PUCALLPA_FORM, district: '' }, { options, fields: CHECKOUT_STEP_FIELDS[0] });
  assert.deepEqual(r.invalid, { district: true });
  assert.equal(checkOrderForm({ ...PUCALLPA_FORM, district: 'San Fernando' }, { options }).ok, true);
});

test('mensaje de WhatsApp: con envío cobrado, agencia de otra empresa y recojo', () => {
  const order = {
    code: 'ALV-01002',
    items: [{ quantity: 1, name: 'Yara', line_total: '149.00' }],
    shipping_cost: '20.00',
    total: '169.00',
    customer_name: 'Ana Ruiz',
    phone: '912345678',
    doc: null,
    shipping_name: 'Envío a provincia por Olva',
    ship_type: 'agencia',
    ship_courier: 'Olva',
    department: 'Loreto',
    province: 'Maynas',
    district: 'Iquitos',
    address: null,
    reference: 'Olva Iquitos, Jr. Próspero 300',
  };
  const message = orderMessageFromOrder(order);
  assert.ok(message.includes('• 1 x Yara — S/ 149.00\nEnvío: S/ 20.00\n*Total: S/ 169.00*'));
  assert.ok(message.endsWith('Destino: Iquitos, Maynas, Loreto\nAgencia Olva: Olva Iquitos, Jr. Próspero 300'));
  const pickup = orderMessageFromOrder({
    ...order,
    shipping_cost: 0,
    total: '149.00',
    shipping_name: 'Recojo en tienda',
    ship_type: 'recojo',
    ship_courier: null,
    department: null,
    province: null,
    district: null,
    reference: null,
  });
  assert.ok(!pickup.includes('Envío:'));
  assert.ok(pickup.endsWith('Celular: 912 345 678\nEntrega: Recojo en tienda'));
});

test('mensaje de WhatsApp: marca los perfumes en reserva', () => {
  const order = {
    code: 'ALV-00099',
    items: [
      { quantity: 1, name: 'Asad', line_total: '159.00', reserved_qty: 1 },
      { quantity: 3, name: 'Yara', line_total: '447.00', reserved_qty: 1 },
      { quantity: 1, name: '9PM', line_total: '169.00', reserved_qty: 0 },
    ],
    shipping_cost: '0',
    total: '775.00',
    customer_name: 'Ana Ruiz',
    phone: '912345678',
    shipping_name: 'Delivery en Pucallpa',
    ship_type: 'domicilio',
    district: 'Callería',
    address: 'Jr. Los Cedros 245',
  };
  const message = orderMessageFromOrder(order);
  assert.ok(
    message.includes('• 1 x Asad (reserva) — S/ 159.00\n• 3 x Yara (1 en reserva) — S/ 447.00\n• 1 x 9PM — S/ 169.00'),
  );
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SHIPPING_OPTIONS,
  activeShippingOptions,
  agencyLabel,
  arrivalText,
  daysText,
  deliveryOfOrder,
  findShippingOption,
  normalizeShippingOptions,
  parseDistricts,
  shippingCost,
  shippingProblem,
} from '../lib/shipping.mjs';

// Lo que había guardado en Tienda antes de este cambio (opciones sin tipo).
const LEGACY = [
  { id: 'pucallpa', name: 'Delivery en Pucallpa', detail: 'Mismo día o al día siguiente', price: 0, local: true },
  { id: 'provincia', name: 'Envío a provincia (Shalom / Olva)', detail: '2 a 3 días hábiles', price: 20, local: true },
  { id: 'recojo', name: 'Recojo coordinado en Pucallpa', detail: 'Coordinamos el punto por WhatsApp', price: 0, local: true },
];

test('opciones de antes: Pucallpa a domicilio, provincia por Shalom (con su precio) y el recojo apagado', () => {
  const [pucallpa, provincia, recojo] = normalizeShippingOptions(LEGACY);
  assert.equal(pucallpa.type, 'domicilio');
  assert.equal(pucallpa.title, 'Pucallpa');
  assert.deepEqual(pucallpa.districts, ['Callería', 'Yarinacocha', 'Manantay']);
  assert.equal(pucallpa.department, 'Ucayali');
  assert.equal(pucallpa.active, true);
  assert.equal(provincia.type, 'agencia');
  assert.equal(provincia.courier, 'Shalom');
  assert.equal(provincia.name, 'Envío a provincia');
  assert.equal(provincia.price, 20);
  assert.equal(provincia.askDoc, true);
  assert.equal(provincia.local, false);
  assert.equal(recojo.type, 'recojo');
  assert.equal(recojo.active, false);
  assert.deepEqual(
    activeShippingOptions(normalizeShippingOptions(LEGACY)).map((o) => o.id),
    ['pucallpa', 'provincia'],
  );
});

test('normaliza lo que llega del panel: ids, precios, días y enlaces', () => {
  const [a, b] = normalizeShippingOptions([
    { id: 'Lima Centro!', type: 'domicilio', title: 'Lima', name: '', price: '-5', daysMin: '3', daysMax: '1', districts: 'Lince, lince, Breña' },
    { id: 'lima-centro', type: 'raro', name: 'Otro', agenciesUrl: 'javascript:alert(1)', askDoc: 'on' },
  ]);
  assert.equal(a.id, 'limacentro');
  assert.equal(a.name, 'Lima');
  assert.equal(a.price, 0);
  assert.deepEqual([a.daysMin, a.daysMax], [3, 3]);
  assert.deepEqual(a.districts, ['Lince', 'Breña']);
  assert.equal(b.type, 'domicilio');
  assert.equal(b.agenciesUrl, '');
  assert.equal(b.askDoc, false);
  // Sin lista guardada: las de por defecto.
  assert.equal(normalizeShippingOptions(null).length, DEFAULT_SHIPPING_OPTIONS.length);
  assert.deepEqual(parseDistricts('Callería;\nYarinacocha, '), ['Callería', 'Yarinacocha']);
});

test('ids repetidos se separan y uno raro no se encuentra', () => {
  const list = normalizeShippingOptions([
    { ...DEFAULT_SHIPPING_OPTIONS[0] },
    { ...DEFAULT_SHIPPING_OPTIONS[0], title: 'Otra' },
  ]);
  assert.deepEqual(list.map((o) => o.id), ['pucallpa', 'pucallpa-2']);
  assert.equal(findShippingOption(list, 'pucallpa-2').title, 'Otra');
  assert.equal(findShippingOption(list, 'constructor'), null);
  assert.equal(findShippingOption(list, ''), null);
});

test('precio del envío: gratis desde cierto monto', () => {
  const option = { price: 20 };
  assert.equal(shippingCost(option, 100, 0), 20);
  assert.equal(shippingCost(option, 199, 200), 20);
  assert.equal(shippingCost(option, 200, 200), 0);
  assert.equal(shippingCost({ price: 0 }, 50, 0), 0);
  assert.equal(shippingCost(null, 50, 0), 0);
});

test('días de entrega en palabras', () => {
  assert.equal(daysText({ daysMin: 0, daysMax: 0 }), 'el mismo día');
  assert.equal(daysText({ daysMin: 0, daysMax: 1 }), 'el mismo día o al día siguiente');
  assert.equal(daysText({ daysMin: 1, daysMax: 1 }), 'en 1 día hábil');
  assert.equal(daysText({ daysMin: 3, daysMax: 3 }), 'en 3 días hábiles');
  assert.equal(arrivalText({ daysMin: 2, daysMax: 5 }), 'Llega en 2 a 5 días hábiles.');
  assert.equal(agencyLabel('Shalom'), 'Agencia Shalom');
  assert.equal(agencyLabel(''), 'Agencia');
});

test('antes de guardar: al menos una activa y domicilio con departamento y provincia', () => {
  const options = normalizeShippingOptions(DEFAULT_SHIPPING_OPTIONS);
  assert.equal(shippingProblem(options), '');
  assert.equal(shippingProblem(options.map((o) => ({ ...o, active: false }))), 'Deja activa al menos una forma de entrega.');
  assert.equal(
    shippingProblem([{ ...options[0], province: '' }]),
    'Escribe el departamento y la provincia de «Delivery en Pucallpa».',
  );
});

test('entrega de un pedido guardado: con tipo, o adivinada en los de antes', () => {
  assert.deepEqual(deliveryOfOrder({ shipping_name: 'Recojo', ship_type: 'recojo', ship_courier: null }), {
    type: 'recojo',
    name: 'Recojo',
    courier: '',
  });
  assert.equal(deliveryOfOrder({ shipping_name: 'Envío a provincia' }).courier, 'Shalom');
  assert.equal(deliveryOfOrder({ shipping_name: 'Delivery en Pucallpa' }).type, 'domicilio');
  assert.equal(deliveryOfOrder({ shipping_name: 'X', ship_type: 'constructor' }).type, 'domicilio');
});

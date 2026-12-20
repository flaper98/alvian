import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RESERVE,
  MAX_CART_QTY,
  cartLimit,
  normalizeReserve,
  orderItemReserveText,
  reserveDaysText,
  reserveNote,
  reservedUnits,
  stockOf,
  stockProblem,
  stockStatus,
} from '../lib/reserve.mjs';

test('normalizeReserve: valores por defecto y días ordenados', () => {
  assert.deepEqual(normalizeReserve(undefined), DEFAULT_RESERVE);
  assert.deepEqual(normalizeReserve({ enabled: false }), { ...DEFAULT_RESERVE, enabled: false });
  assert.deepEqual(normalizeReserve({ daysMin: '10', daysMax: '5' }), { enabled: true, daysMin: 10, daysMax: 10 });
  assert.deepEqual(normalizeReserve({ daysMin: -3, daysMax: 500 }), { enabled: true, daysMin: 0, daysMax: 90 });
  assert.deepEqual(normalizeReserve({ daysMin: '', daysMax: 'abc' }), DEFAULT_RESERVE);
});

test('reserveDaysText', () => {
  assert.equal(reserveDaysText({ daysMin: 7, daysMax: 15 }), '7 a 15 días');
  assert.equal(reserveDaysText({ daysMin: 10, daysMax: 10 }), '10 días');
  assert.equal(reserveDaysText({ daysMin: 1, daysMax: 1 }), '1 día');
});

test('stockStatus: disponible, reserva o agotado', () => {
  assert.equal(stockStatus(3, DEFAULT_RESERVE), 'disponible');
  assert.equal(stockStatus(0, DEFAULT_RESERVE), 'reserva');
  assert.equal(stockStatus(-2, DEFAULT_RESERVE), 'reserva');
  assert.equal(stockStatus(0, { enabled: false }), 'agotado');
  assert.equal(stockStatus(1, { enabled: false }), 'disponible');
  assert.equal(stockOf({ stock: '4' }), 4);
  assert.equal(stockOf({ stock: -1 }), 0);
});

test('reservedUnits: lo que falta en el almacén', () => {
  assert.equal(reservedUnits(5, 2), 0);
  assert.equal(reservedUnits(0, 2), 2);
  assert.equal(reservedUnits(1, 3), 2);
  assert.equal(reservedUnits(-4, 1), 1);
});

test('cartLimit: con reservas hasta 10; sin reservas, lo que hay', () => {
  assert.equal(cartLimit(0, DEFAULT_RESERVE), MAX_CART_QTY);
  assert.equal(cartLimit(2, DEFAULT_RESERVE), MAX_CART_QTY);
  assert.equal(cartLimit(2, { enabled: false }), 2);
  assert.equal(cartLimit(0, { enabled: false }), 0);
  assert.equal(cartLimit(40, { enabled: false }), MAX_CART_QTY);
});

test('stockProblem: solo cuando las reservas están apagadas', () => {
  assert.equal(stockProblem('Asad', 0, 1, DEFAULT_RESERVE), null);
  assert.equal(stockProblem('Asad', 0, 1, { enabled: false }), 'Asad está agotado.');
  assert.equal(stockProblem('Asad', 1, 2, { enabled: false }), 'Solo queda 1 unidad de Asad.');
  assert.equal(stockProblem('Asad', 3, 5, { enabled: false }), 'Solo quedan 3 unidades de Asad.');
  assert.equal(stockProblem('Asad', 3, 3, { enabled: false }), null);
});

test('reserveNote y orderItemReserveText', () => {
  assert.equal(reserveNote(undefined, 2, '7 a 15 días'), null);
  assert.equal(reserveNote(5, 2, '7 a 15 días'), null);
  assert.equal(reserveNote(0, 2, '7 a 15 días'), 'Reserva · llega en 7 a 15 días');
  assert.equal(reserveNote(1, 3, '7 a 15 días'), '2 en reserva · llega en 7 a 15 días');
  assert.equal(reserveNote(0, 1, ''), 'Reserva');
  assert.equal(orderItemReserveText({ quantity: 2, reserved_qty: 0 }), null);
  assert.equal(orderItemReserveText({ quantity: 2, reserved_qty: 2 }), 'Reserva');
  assert.equal(orderItemReserveText({ quantity: 3, reservedQty: 1 }), '1 en reserva');
});

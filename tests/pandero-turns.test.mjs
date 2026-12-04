import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canUndoDelivery,
  checkPaidAhead,
  currentNumber,
  isEarlyDelivery,
  maxPaidAhead,
  openNumbers,
  paidThrough,
} from '../lib/pandero-turns.mjs';

// PANDERO 2: #1–#3 cerrados; esta semana es el #4; al #7 ya se le entregó adelantado.
const entry = (position, extra = {}) => ({ id: position * 10, position, fulfilled: false, round_recorded: false, ...extra });
const group = [
  entry(1, { fulfilled: true, round_recorded: true }),
  entry(2, { fulfilled: true, round_recorded: true }),
  entry(3, { fulfilled: true, round_recorded: true }),
  entry(5),
  entry(4),
  entry(6),
  entry(7, { fulfilled: true }),
  entry(8),
];

test('la semana en curso es el primer número sin cerrar, aunque el de después ya se entregó', () => {
  assert.deepEqual(openNumbers(group).map((e) => e.position), [4, 5, 6, 7, 8]);
  assert.equal(currentNumber(group).position, 4);
  assert.equal(currentNumber(group.map((e) => ({ ...e, round_recorded: true }))), null);
});

test('entrega adelantada: un número que todavía no llega', () => {
  assert.equal(isEarlyDelivery(entry(4), group), false); // el de esta semana
  assert.equal(isEarlyDelivery(entry(6), group), true);
  assert.equal(isEarlyDelivery(group[6], group), false); // el #7 ya se entregó
});

test('cuotas adelantadas: hasta qué número cubren y cuántas se pueden pagar', () => {
  assert.equal(maxPaidAhead(group), 5);
  assert.equal(paidThrough(group, 0), null);
  assert.equal(paidThrough(group, 1).position, 4); // solo esta semana
  assert.equal(paidThrough(group, 3).position, 6); // esta semana y las 2 siguientes
  assert.equal(paidThrough(group, 9).position, 8); // nunca más allá del último
  assert.equal(checkPaidAhead('3', 5), 3);
  assert.equal(checkPaidAhead(0, 5), 0);
  assert.throws(() => checkPaidAhead(6, 5), /quedan 5 semanas/);
  assert.throws(() => checkPaidAhead(2, 1), /queda 1 semana/);
  assert.throws(() => checkPaidAhead(-1, 5), /cuántas cuotas/);
  assert.throws(() => checkPaidAhead(1.5, 5), /cuántas cuotas/);
});

test('deshacer: la adelantada siempre; la cerrada, solo la última', () => {
  assert.equal(canUndoDelivery(group[6], group), true); // #7 adelantado
  assert.equal(canUndoDelivery(group[2], group), true); // #3, último cerrado
  assert.equal(canUndoDelivery(group[1], group), false); // #2: después se cerró el #3
  assert.equal(canUndoDelivery(entry(5), group), false); // todavía no se entregó
});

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

test('panderos: del más antiguo al más nuevo, y al abrir se ve el último en curso', async () => {
  const { panderoOrder, defaultPanderoId } = await import('../lib/pandero-turns.mjs');
  const open = [{ round_recorded: false }];
  const done = [{ round_recorded: true }];
  const groups = [
    { id: 8, name: 'PANDERO 3', start_date: new Date('2026-12-05T00:00:00Z'), entries: open },
    { id: 6, name: 'PRIMA SERGIO', start_date: new Date('2026-11-21T00:00:00Z'), entries: open },
    { id: 5, name: 'PANDERO 2', start_date: new Date('2026-11-17T00:00:00Z'), entries: open },
    { id: 1, name: 'Semanal', start_date: new Date('2026-09-19T00:00:00Z'), entries: done },
  ];
  const ordered = panderoOrder(groups);
  assert.deepEqual(ordered.map((g) => g.id), [1, 5, 6, 8]);
  assert.equal(defaultPanderoId(ordered), 8);
  assert.equal(defaultPanderoId(ordered, '5'), 5);
  assert.equal(defaultPanderoId(ordered, 99), 8, 'si el pedido ya no existe, el último en curso');
  // Si el más nuevo ya terminó, se abre el último que sigue en curso.
  const finishedNewest = panderoOrder([...groups, { id: 9, start_date: new Date('2026-12-20T00:00:00Z'), entries: done }]);
  assert.equal(defaultPanderoId(finishedNewest), 8);
  assert.equal(defaultPanderoId([]), null);
});

test('cuotas de cada número: cerrado, esta semana y los que vienen', async () => {
  const { numberPayments } = await import('../lib/pandero-turns.mjs');
  const entries = [
    { id: 1, position: 1, customer_name: 'ANA', round_recorded: true, paid_ahead: 0,
      round_payments: [{ payer_entry_id: 1, amount: '20' }, { payer_entry_id: 3, amount: '20' }, { payer_entry_id: null, payer_name: 'EX', amount: '20' }] },
    { id: 2, position: 2, customer_name: 'BETO', round_recorded: false, paid_ahead: 1 },
    { id: 3, position: 3, customer_name: 'CARLA', round_recorded: false, paid_ahead: 3 },
    { id: 4, position: 4, customer_name: 'DANI', round_recorded: false, paid_ahead: 0 },
  ];
  const closed = numberPayments(entries, 1);
  assert.equal(closed.kind, 'closed');
  assert.deepEqual(closed.paid.map((e) => e.id), [1, 3]);
  assert.deepEqual(closed.missing.map((e) => e.id), [2, 4]);
  assert.deepEqual(closed.removed, ['EX']);
  assert.equal(closed.collected, 60);

  const current = numberPayments(entries, 2);
  assert.equal(current.kind, 'current');
  assert.deepEqual(current.paid.map((e) => e.id), [2, 3]);
  assert.deepEqual(current.missing.map((e) => e.id), [1, 4]);

  // Número 3 (1 después de esta semana): solo CARLA adelantó hasta ahí.
  const next = numberPayments(entries, 3);
  assert.equal(next.kind, 'upcoming');
  assert.equal(next.offset, 1);
  assert.deepEqual(next.paid.map((e) => e.id), [3]);
  // Número 4: CARLA pagó 3 cuotas (números 2, 3 y 4).
  assert.deepEqual(numberPayments(entries, 4).paid.map((e) => e.id), [3]);
  assert.equal(numberPayments(entries, 99), null);
});

test('un número que se quitó después de cobrar sus cuotas sigue en «anterior / siguiente»', async () => {
  const { numberPayments, weekNumbers } = await import('../lib/pandero-turns.mjs');
  // PANDERO 3: se quitó el número 2 (no era de nadie) con sus cuotas ya cobradas.
  const entries = [
    { id: 33, position: 1, customer_name: 'LESLY', round_recorded: true, paid_ahead: 0, round_payments: [] },
    { id: 35, position: 3, customer_name: 'GIANTIERRE', round_recorded: false, paid_ahead: 0 },
    { id: 37, position: 5, customer_name: 'VIANCA', round_recorded: false, paid_ahead: 3 },
  ];
  const removedRounds = [
    {
      position: 2,
      customer_name: null,
      turn_date: '2026-12-12',
      round_payments: [33, 35, 37].map((id) => ({ payer_entry_id: id, amount: '20.00' })),
    },
  ];
  const numbers = weekNumbers(entries, removedRounds);
  assert.deepEqual(numbers.map((e) => e.position), [1, 2, 3, 5]);
  assert.equal(numbers[1].removed, true);
  assert.equal(numbers[1].id, 'quitado-2');

  const week2 = numberPayments(entries, 'quitado-2', removedRounds);
  assert.equal(week2.kind, 'closed');
  assert.equal(week2.paid.length, 3);
  assert.equal(week2.missing.length, 0);
  assert.equal(week2.collected, 60);
  // El número 3 ya no muestra esas cuotas: solo VIANCA pagó adelantado.
  const week3 = numberPayments(entries, 35, removedRounds);
  assert.equal(week3.kind, 'current');
  assert.deepEqual(week3.paid.map((e) => e.customer_name), ['VIANCA']);
  // Sin números quitados, todo sigue igual.
  assert.deepEqual(weekNumbers(entries).map((e) => e.position), [1, 3, 5]);
  assert.equal(numberPayments(entries, 'quitado-2'), null);
});

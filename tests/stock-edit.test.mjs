import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupAdjustments, parseStockInput, stockChange } from '../lib/stock-edit.mjs';

test('stock escrito: entero de 0 o más', () => {
  assert.equal(parseStockInput('4'), 4);
  assert.equal(parseStockInput(' 0 '), 0);
  assert.throws(() => parseStockInput(''), /entero/);
  assert.throws(() => parseStockInput('-1'), /entero/);
  assert.throws(() => parseStockInput('2.5'), /entero/);
});

test('si no tocas el stock, una venta de mientras no se borra', () => {
  // Abriste con 4, se vendió 1 (ahora 3) y guardaste otro cambio: queda 3.
  assert.equal(stockChange({ shown: 4, typed: '4', current: 3 }), null);
});

test('corregir el stock: se cambia y se anota de cuánto a cuánto', () => {
  assert.deepEqual(stockChange({ shown: 5, typed: '4', current: 5 }), { from: 5, to: 4 });
  assert.deepEqual(stockChange({ shown: 0, typed: '2', current: 0 }), { from: 0, to: 2 });
});

test('si el stock se movió mientras corregías, no se guarda', () => {
  assert.throws(
    () => stockChange({ shown: 4, typed: '6', current: 3, name: 'Eclaire Banoffi' }),
    /Eclaire Banoffi cambió de 4 a 3/,
  );
  // Si ya está en lo que escribiste, no hay nada que cambiar.
  assert.equal(stockChange({ shown: 4, typed: '3', current: 3 }), null);
});

test('formulario sin el stock mostrado: no se toca', () => {
  assert.equal(stockChange({ shown: undefined, typed: '9', current: 3 }), null);
  assert.equal(stockChange({ shown: '', typed: '9', current: 3 }), null);
});

test('últimos cambios por perfume', () => {
  const rows = [
    { id: 4, perfume_id: 20 },
    { id: 3, perfume_id: 16 },
    { id: 2, perfume_id: 20 },
    { id: 1, perfume_id: 20 },
  ];
  assert.deepEqual(groupAdjustments(rows, 2), {
    20: [{ id: 4, perfume_id: 20 }, { id: 2, perfume_id: 20 }],
    16: [{ id: 3, perfume_id: 16 }],
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { WAREHOUSE_NAME, inventoryByPlace, inventorySheet, normalizeBoutiqueConfig } from '../lib/boutique.mjs';

const config = normalizeBoutiqueConfig({ sedes: ['Amazonas', 'Miraflores'] });

test('inventario: cuánto hay en el almacén, en cada sede y en total', () => {
  const perfumes = [
    { id: 20, stock: 4 }, // Eclaire Banoffi: 4 en el almacén, 1 en cada sede
    { id: 21, stock: 0 }, // Asad: solo en Amazonas
    { id: 3, stock: 1 }, // 9 PM: solo en el almacén
    { id: 5, stock: 0 }, // sin stock en ningún lado
  ];
  const units = [
    { perfumeId: 20, sede: 1, units: 1 },
    { perfumeId: 20, sede: 2, units: 1 },
    { perfumeId: 21, sede: 1, units: 1 },
    { perfumeId: 5, sede: 2, units: 0 }, // lo dejó y se vendió: ya no está
  ];
  const inv = inventoryByPlace(perfumes, units, config);
  assert.deepEqual(
    inv.places.map((p) => [p.name, p.units, p.perfumes]),
    [
      [WAREHOUSE_NAME, 5, 2],
      ['Amazonas', 2, 2],
      ['Miraflores', 1, 1],
    ],
  );
  assert.deepEqual([inv.total.units, inv.total.perfumes], [8, 3]);
  const byId = new Map(inv.items.map((item) => [item.id, item]));
  assert.deepEqual(byId.get(20), { id: 20, warehouse: 4, sedes: [1, 1], boutique: 2, total: 6 });
  assert.deepEqual(byId.get(21), { id: 21, warehouse: 0, sedes: [1, 0], boutique: 1, total: 1 });
  assert.deepEqual(byId.get(5), { id: 5, warehouse: 0, sedes: [0, 0], boutique: 0, total: 0 });
});

test('inventario: lo que quedó en una sede que ya no está en la lista igual se cuenta', () => {
  const inv = inventoryByPlace([{ id: 1, stock: 2 }], [{ perfumeId: 1, sede: 3, units: 2 }], config);
  assert.deepEqual(
    inv.places.map((p) => p.name),
    [WAREHOUSE_NAME, 'Amazonas', 'Miraflores', 'Sede 3'],
  );
  assert.deepEqual(inv.items[0].sedes, [0, 0, 2]);
  assert.equal(inv.total.units, 4);
});

test('Excel del inventario: encabezado con los lugares, un renglón por perfume y la suma al final', () => {
  const rows = [
    { code: 'ALV004', name: 'Eclaire Banoffi', warehouse: 4, sedes: [1, 1], total: 6 },
    { code: null, name: '9 PM', warehouse: 1, sedes: [0, 0], total: 1 },
  ];
  const sheet = inventorySheet(rows, [WAREHOUSE_NAME, 'Amazonas', 'Miraflores']);
  assert.deepEqual(
    sheet.data[0].map((cell) => cell.value),
    ['CODIGO', 'PERFUME', 'ALVIAN FRAGANCIAS', 'AMAZONAS', 'MIRAFLORES', 'TOTAL'],
  );
  assert.deepEqual(
    sheet.data[1].map((cell) => cell.value),
    ['ALV004', 'Eclaire Banoffi', 4, 1, 1, 6],
  );
  assert.deepEqual(
    sheet.data[2].map((cell) => cell.value),
    ['', '9 PM', 1, 0, 0, 1],
  );
  assert.deepEqual(
    sheet.data[3].map((cell) => cell.value),
    ['', 'TOTAL', 5, 1, 1, 7],
  );
  assert.equal(sheet.columns.length, 6);
});

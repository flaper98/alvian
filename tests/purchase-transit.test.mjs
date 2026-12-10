import test from 'node:test';
import assert from 'node:assert/strict';
import { groupInTransit, purchaseStockDelta, unitsInWarehouse } from '../lib/purchase-transit.mjs';

test('una compra en camino o que no llegó no pone nada en el almacén', () => {
  assert.equal(unitsInWarehouse({ quantity: 3 }), 3);
  assert.equal(unitsInWarehouse({ quantity: 3, inTransit: true }), 0);
  assert.equal(unitsInWarehouse({ quantity: 3, notReceived: true }), 0);
});

test('al editar, el almacén cambia solo por la diferencia', () => {
  // Cambiar la cantidad de una compra que ya llegó.
  assert.equal(purchaseStockDelta({ quantity: 2 }, { quantity: 5 }), 3);
  // Cambiar la cantidad de una en camino: el almacén no se toca.
  assert.equal(purchaseStockDelta({ quantity: 2, inTransit: true }, { quantity: 5, inTransit: true }), 0);
  // Marcarla «En camino» saca sus unidades; desmarcarla (llegó) las suma.
  assert.equal(purchaseStockDelta({ quantity: 4 }, { quantity: 4, inTransit: true }), -4);
  assert.equal(purchaseStockDelta({ quantity: 4, inTransit: true }, { quantity: 4 }), 4);
  // Llegó y además se corrige la cantidad en el mismo paso.
  assert.equal(purchaseStockDelta({ quantity: 4, inTransit: true }, { quantity: 3 }), 3);
  // Una que no llegó no cambia nada.
  assert.equal(purchaseStockDelta({ quantity: 2, notReceived: true }, { quantity: 2, notReceived: true }), 0);
});

test('los pedidos en camino se agrupan por pedido, el más antiguo primero', () => {
  const rows = [
    { id: 9, in_transit: true, batch_id: 'b2', supplier_name: 'Maguel', perfume_name: 'Yara', quantity: 2, total_cost: '150.00', created_at: '2026-12-08T15:00:00Z' },
    { id: 8, in_transit: true, batch_id: 'b2', supplier_name: 'Maguel', perfume_name: 'Asad', quantity: 1, total_cost: '80.50', created_at: '2026-12-08T15:00:00Z' },
    { id: 7, in_transit: true, batch_id: null, supplier_name: null, perfume_name: 'Khamrah', quantity: 3, total_cost: '300', created_at: '2026-12-01T10:00:00Z' },
    { id: 6, in_transit: false, batch_id: 'b1', perfume_name: 'Ya llegó', quantity: 1, total_cost: '10', created_at: '2026-11-01T10:00:00Z' },
    { id: 5, in_transit: true, not_received: true, perfume_name: 'Perdido', quantity: 1, total_cost: '10', created_at: '2026-11-01T10:00:00Z' },
  ];
  const groups = groupInTransit(rows);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].ids, [7]);
  assert.equal(groups[0].supplier, null);
  assert.deepEqual(groups[1].ids, [9, 8]);
  assert.equal(groups[1].supplier, 'Maguel');
  assert.equal(groups[1].units, 3);
  assert.equal(groups[1].total, 230.5);
  assert.deepEqual(groups[1].items.map((i) => i.name), ['Yara', 'Asad']);
});

// Compras «En camino»: pagadas pero todavía no llegan. No suman al almacén
// hasta marcar «Ya llegó».

/** Unidades que una compra pone en el almacén: ninguna si está en camino o si no llegó. */
export function unitsInWarehouse({ quantity, inTransit = false, notReceived = false }) {
  return notReceived || inTransit ? 0 : Number(quantity) || 0;
}

/**
 * Cuánto cambia el almacén al editar una compra (cantidad o «En camino»).
 * `before` y `after`: { quantity, inTransit, notReceived }.
 */
export function purchaseStockDelta(before, after) {
  return unitsInWarehouse(after) - unitsInWarehouse(before);
}

/**
 * Las compras en camino agrupadas por pedido (las de un mismo proveedor y
 * día comparten batch_id), de la más antigua a la más nueva: la que más
 * espera, primero. `purchases`: filas de listPurchases().
 */
export function groupInTransit(purchases) {
  const groups = new Map();
  for (const p of purchases) {
    if (!p.in_transit || p.not_received) continue;
    const key = p.batch_id || `p${p.id}`;
    const group = groups.get(key) || {
      key,
      ids: [],
      supplier: p.supplier_name || null,
      date: p.created_at,
      items: [],
      units: 0,
      total: 0,
    };
    group.ids.push(p.id);
    group.items.push({ id: p.id, name: p.perfume_name, quantity: Number(p.quantity) });
    group.units += Number(p.quantity);
    group.total = Math.round((group.total + Number(p.total_cost)) * 100) / 100;
    if (new Date(p.created_at) < new Date(group.date)) group.date = p.created_at;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => new Date(a.date) - new Date(b.date));
}

/** Para el evento de compra de Google: solo montos y productos, sin datos del cliente. */
export function purchaseEventData(order) {
  return {
    code: order.code,
    subtotal: Number(order.subtotal) || 0,
    shipping: Number(order.shipping_cost) || 0,
    items: (order.items || []).map((item) => ({
      item_id: String(item.perfume_id || item.name),
      item_name: item.name,
      price: Number(item.unit_price) || 0,
      quantity: Number(item.quantity) || 1,
    })),
  };
}

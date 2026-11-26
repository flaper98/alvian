import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regularPrice } from '../lib/regular-price.mjs';

test('precio regular: online + 25% terminado en 9 si no está en la boutique', () => {
  assert.equal(regularPrice({ price: '169.00' }), 219);
  assert.equal(regularPrice({ price: '159.00' }), 199);
  assert.equal(regularPrice({ price: '349.00' }), 439);
  // El «antes» de una oferta ya no se usa: manda el +25%.
  assert.equal(regularPrice({ price: '169.00', compare_price: '199.00' }), 219);
});

test('precio regular: en la boutique se respeta su precio, sin aumentar', () => {
  assert.equal(regularPrice({ price: '169.00', boutique_price: '211.00' }), 211);
  assert.equal(regularPrice({ price: '125.00', boutique_price: '159.00' }), 159);
});

test('precio regular: sin precio online no hay precio regular', () => {
  assert.equal(regularPrice({ price: '0' }), null);
  assert.equal(regularPrice({}), null);
});

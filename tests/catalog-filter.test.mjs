import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brandList, filterCatalog, filtersToSearch, parseFilters, toSlug, DEFAULT_FILTERS } from '../lib/catalog-filter.mjs';

const perfumes = [
  { id: 1, name: 'Asad', brand: 'Lattafa', category: 'hombre', price: '159.00', featured: false },
  { id: 2, name: 'Yara Moi', brand: 'Lattafa', category: 'mujer', price: '159.00', featured: true },
  { id: 3, name: 'Hawas Ice', brand: 'Rasasi', category: 'hombre', price: '189.00', featured: true },
  { id: 4, name: 'Odyssey Limoni', brand: 'Armaf', category: 'unisex', price: '169.00', featured: false },
  { id: 5, name: 'Éclaire', brand: 'Lattafa', category: 'mujer', price: '169.00', featured: false },
];
const brands = brandList(perfumes);
const ids = (list) => list.map((p) => p.id);

test('catálogo: marcas ordenadas por cantidad de perfumes', () => {
  assert.deepEqual(brands.map((b) => `${b.label}:${b.count}`), ['Lattafa:3', 'Armaf:1', 'Rasasi:1']);
  assert.equal(toSlug('Maison Alhambra'), 'maison-alhambra');
});

test('catálogo: «Más vendidos» pone primero los destacados', () => {
  assert.deepEqual(ids(filterCatalog(perfumes, DEFAULT_FILTERS)), [2, 3, 1, 4, 5]);
});

test('catálogo: género, marca y búsqueda se combinan', () => {
  assert.deepEqual(ids(filterCatalog(perfumes, { ...DEFAULT_FILTERS, genero: 'ella' })), [2, 5]);
  assert.deepEqual(ids(filterCatalog(perfumes, { ...DEFAULT_FILTERS, genero: 'el', marca: 'lattafa' })), [1]);
  // Busca por nombre o marca, sin importar tildes ni mayúsculas.
  assert.deepEqual(ids(filterCatalog(perfumes, { ...DEFAULT_FILTERS, q: 'eclaire' })), [5]);
  assert.deepEqual(ids(filterCatalog(perfumes, { ...DEFAULT_FILTERS, q: 'RASASI' })), [3]);
  assert.deepEqual(ids(filterCatalog(perfumes, { ...DEFAULT_FILTERS, genero: 'unisex', marca: 'rasasi' })), []);
});

test('catálogo: orden por precio, con empates en el orden original', () => {
  assert.deepEqual(ids(filterCatalog(perfumes, { ...DEFAULT_FILTERS, orden: 'precio-asc' })), [1, 2, 4, 5, 3]);
  assert.deepEqual(ids(filterCatalog(perfumes, { ...DEFAULT_FILTERS, orden: 'precio-desc' })), [3, 4, 5, 1, 2]);
});

test('catálogo: los filtros van y vuelven de la dirección', () => {
  const filters = { genero: 'ella', marca: 'lattafa', q: 'yara', orden: 'precio-asc' };
  const search = filtersToSearch(filters);
  assert.equal(search, '?genero=ella&marca=lattafa&q=yara&orden=precio-asc');
  assert.deepEqual(parseFilters(search, brands), filters);
  assert.equal(filtersToSearch(DEFAULT_FILTERS), '');
  // Valores inválidos o de marcas que no existen vuelven a los de por defecto.
  assert.deepEqual(parseFilters('?genero=x&marca=dior&orden=raro', brands), DEFAULT_FILTERS);
  // Enlaces antiguos con ?categoria=mujer.
  assert.equal(parseFilters('?categoria=mujer', brands).genero, 'ella');
});

test('filterCatalog: en «Más vendidos» los agotados van al final', async () => {
  const { filterCatalog, DEFAULT_FILTERS } = await import('../lib/catalog-filter.mjs');
  const list = [
    { id: 1, name: 'A', price: '100', featured: true, stock: 0 },
    { id: 2, name: 'B', price: '100', featured: false, stock: 3 },
    { id: 3, name: 'C', price: '100', featured: true, stock: 2 },
    { id: 4, name: 'D', price: '100', featured: false },
  ];
  assert.deepEqual(filterCatalog(list, DEFAULT_FILTERS).map((p) => p.id), [3, 2, 4, 1]);
  assert.deepEqual(filterCatalog(list, { ...DEFAULT_FILTERS, orden: 'precio-asc' }).map((p) => p.id), [1, 2, 3, 4]);
});

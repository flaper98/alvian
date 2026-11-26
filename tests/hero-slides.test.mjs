import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHeroSlides, notesAsChips, themeTones, HERO_THEMES } from '../lib/hero-slides.mjs';

const helpers = {
  brandOf: (p) => p.brand || null,
  slugOf: (name) => name.toLowerCase().replace(/\s+/g, '-'),
  refOf: (p) => (Number(p.compare_price) > Number(p.price) ? { kind: 'antes', value: Number(p.compare_price) } : null),
};

const perfumes = [
  { id: 3, name: '9 PM', brand: 'Afnan', category: 'hombre', price: '169.00', compare_price: '199.00', image_url: 'https://x/9pm.jpg', notes: '• Manzana • Canela' },
  { id: 14, name: 'Yara Candy', brand: null, category: 'mujer', price: '159.00', compare_price: null, image_url: 'https://x/yara.jpg', notes: 'Grosellas negras • Mandarina verde. • Caramelo • Gardenia' },
  { id: 20, name: 'Sin foto', category: 'hombre', price: '100.00', image_url: '' },
];

test('carrusel: precio online, tachado y % salen del catálogo', () => {
  const slides = buildHeroSlides(perfumes, helpers, [{ perfumeId: 3, theme: 'noche', title: '9PM', giant: '9pm', chips: ['Dulce'] }]);
  assert.equal(slides.length, 1);
  const [s] = slides;
  assert.equal(s.price, 169);
  assert.deepEqual(s.ref, { kind: 'antes', value: 199, off: 15 });
  assert.equal(s.eyebrow, 'Afnan · Para él');
  assert.deepEqual(s.words, ['9PM']);
  assert.equal(s.giant, '9PM');
  assert.equal(s.href, '/perfume/9-pm');
  assert.equal(s.image, 'https://x/9pm.jpg');
  assert.equal(s.theme.bg, HERO_THEMES.noche.bg);
  assert.equal(s.zoom, 1);
  assert.equal(s.base, 0.88);
  const [big] = buildHeroSlides(perfumes, helpers, [{ perfumeId: 3, zoom: 5, base: 0.75 }]);
  assert.equal(big.zoom, 1.6); // con tope, para que la foto no se salga del foco
  assert.equal(big.base, 0.75);
});

test('carrusel: sin título ni etiquetas usa el nombre y las notas', () => {
  const [s] = buildHeroSlides(perfumes, helpers, [{ perfumeId: 14, theme: 'rosa' }]);
  assert.deepEqual(s.words, ['Yara', 'Candy']);
  assert.equal(s.giant, 'YARA');
  assert.deepEqual(s.chips, ['Grosellas negras', 'Mandarina verde', 'Caramelo']);
  assert.equal(s.ref, null);
  assert.equal(s.eyebrow, 'Para ella');
});

test('carrusel: se salta perfumes borrados, sin foto o sin precio', () => {
  const slides = buildHeroSlides(perfumes, helpers, [{ perfumeId: 99 }, { perfumeId: 20 }, { perfumeId: 3 }]);
  assert.deepEqual(slides.map((s) => s.id), [3]);
  assert.equal(slides[0].theme.bg, HERO_THEMES.esmeralda.bg); // tema por defecto
});

test('carrusel: notas a etiquetas y tonos de tema claro u oscuro', () => {
  assert.deepEqual(notesAsChips('• Manzana • Limón italiano • Bergamota • Anís'), ['Manzana', 'Limón italiano', 'Bergamota']);
  assert.deepEqual(notesAsChips(null), []);
  assert.equal(themeTones(HERO_THEMES.noche).line, 'rgba(255, 255, 255, 0.28)');
  assert.equal(themeTones(HERO_THEMES.rosa).line, 'rgba(58, 18, 34, 0.25)');
});

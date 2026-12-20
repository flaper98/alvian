// Filtros del catálogo de la portada: género, marca, búsqueda y orden.
// Todo se refleja en la dirección (?genero=ella&marca=lattafa&q=yara&orden=precio-asc)
// para poder compartir un filtro y que el botón «atrás» funcione.

export const GENDERS = [
  { id: 'todos', label: 'Todos', category: null },
  { id: 'el', label: 'Para él', category: 'hombre' },
  { id: 'ella', label: 'Para ella', category: 'mujer' },
  { id: 'unisex', label: 'Unisex', category: 'unisex' },
];

export const SORTS = [
  { id: 'top', label: 'Más vendidos' },
  { id: 'precio-asc', label: 'Menor precio' },
  { id: 'precio-desc', label: 'Mayor precio' },
];

export const DEFAULT_FILTERS = { genero: 'todos', marca: '', q: '', orden: 'top' };

/** Perfumes que se muestran de una vez; el resto, con «Ver más perfumes». */
export const PAGE_SIZE = 16;

// Enlaces antiguos: /?categoria=mujer#catalogo.
const LEGACY_CATEGORY = { hombre: 'el', mujer: 'ella', unisex: 'unisex' };

/** «Lattafa Perfumes» → «lattafa-perfumes» (sin tildes). */
export function toSlug(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Texto para buscar: minúsculas y sin tildes. */
export function searchable(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/** Marcas del catálogo, de la que tiene más perfumes a la que tiene menos. */
export function brandList(perfumes) {
  const byslug = new Map();
  for (const p of perfumes || []) {
    const label = String(p.brand || '').trim();
    if (!label) continue;
    const slug = toSlug(label);
    const found = byslug.get(slug);
    if (found) found.count += 1;
    else byslug.set(slug, { slug, label, count: 1 });
  }
  return [...byslug.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es'));
}

/** Lee los filtros de la dirección; lo que no es válido vuelve a su valor por defecto. */
export function parseFilters(search, brands = []) {
  const params = new URLSearchParams(search || '');
  const genero = params.get('genero') || LEGACY_CATEGORY[params.get('categoria')] || 'todos';
  const marca = toSlug(params.get('marca'));
  const orden = params.get('orden');
  return {
    genero: GENDERS.some((g) => g.id === genero) ? genero : 'todos',
    marca: brands.some((b) => b.slug === marca) ? marca : '',
    q: String(params.get('q') || '').slice(0, 60),
    orden: SORTS.some((s) => s.id === orden) ? orden : 'top',
  };
}

/** Los filtros como «?genero=ella&marca=lattafa» (vacío si son los de por defecto). */
export function filtersToSearch(filters) {
  const params = new URLSearchParams();
  if (filters.genero && filters.genero !== 'todos') params.set('genero', filters.genero);
  if (filters.marca) params.set('marca', filters.marca);
  if (String(filters.q || '').trim()) params.set('q', String(filters.q).trim());
  if (filters.orden && filters.orden !== 'top') params.set('orden', filters.orden);
  const text = params.toString();
  return text ? `?${text}` : '';
}

/**
 * Aplica los filtros. «Más vendidos» pone primero lo que hay en el almacén
 * (los agotados van al final), luego los destacados (los que antes salían en
 * «Los más pedidos») y respeta el orden en que llegan los demás.
 */
export function filterCatalog(perfumes, filters) {
  const category = GENDERS.find((g) => g.id === filters.genero)?.category || null;
  const term = searchable(filters.q);
  const list = (perfumes || [])
    .map((p, index) => ({ p, index }))
    .filter(({ p }) => !category || p.category === category)
    .filter(({ p }) => !filters.marca || toSlug(p.brand) === filters.marca)
    .filter(({ p }) => !term || searchable(`${p.name} ${p.brand || ''}`).includes(term));
  const price = (x) => Number(x.p.price) || 0;
  // Sin dato de stock se cuenta como disponible.
  const out = (x) => Number(x.p.stock !== undefined && x.p.stock !== null && Number(x.p.stock) <= 0);
  if (filters.orden === 'precio-asc') list.sort((a, b) => price(a) - price(b) || a.index - b.index);
  else if (filters.orden === 'precio-desc') list.sort((a, b) => price(b) - price(a) || a.index - b.index);
  else {
    list.sort(
      (a, b) =>
        out(a) - out(b) || Number(Boolean(b.p.featured)) - Number(Boolean(a.p.featured)) || a.index - b.index,
    );
  }
  return list.map(({ p }) => p);
}

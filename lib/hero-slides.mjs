// Carrusel de la portada («spotlight» por fragancia).
// Aquí solo va lo que se elige a mano: qué perfumes salen, en qué orden, su
// color, frase, etiquetas de aroma y palabra gigante. El nombre, el precio
// online, el precio de referencia, la foto y el enlace salen del catálogo, así
// que si cambias el precio de un perfume en el panel, el carrusel se actualiza.

/** Segundos que se queda cada slide antes de pasar al siguiente. */
export const HERO_AUTOPLAY_SECONDS = 6.5;

/**
 * Colores de cada slide. `circle` es el foco claro detrás del perfume: las
 * fotos del catálogo tienen fondo blanco y ese blanco se funde con el foco
 * (y con el fondo del slide), así no se ve el recuadro de la foto.
 * `rgb` es el color del texto en «r, g, b» para las líneas y transparencias.
 */
export const HERO_THEMES = {
  // Plateado como la tapa y las letras del 9PM (nada de dorado/amarillo).
  noche: { bg: '#16130f', ink: '#f6efe2', sub: '#cbbfa8', accent: '#d6d9de', accentInk: '#16130f', circle: '#f7f1e6', dark: true },
  rosa: { bg: '#f6dde3', ink: '#3a1222', sub: '#6b3549', accent: '#a3305a', accentInk: '#ffffff', circle: '#fff8fa', dark: false, rgb: '58, 18, 34' },
  hielo: { bg: '#0e3349', ink: '#eef7fb', sub: '#b4d3e2', accent: '#8fd3ef', accentInk: '#0e3349', circle: '#f2f9fc', dark: true },
  mandarina: { bg: '#ffe7cf', ink: '#3a1a05', sub: '#6e3d17', accent: '#a8470a', accentInk: '#ffffff', circle: '#fffaf4', dark: false, rgb: '58, 26, 5' },
  esmeralda: { bg: '#0e2b21', ink: '#f6efe2', sub: '#c3cfc8', accent: '#e6b54a', accentInk: '#0e2b21', circle: '#f4f8f5', dark: true },
};

/**
 * Los slides, en orden. `perfumeId` es el número del perfume en el catálogo
 * (no cambia aunque le cambies el nombre). `title` es opcional: si no va, se
 * usa el nombre del catálogo. `zoom` agranda la foto si el perfume sale chico
 * en ella, y `base` es la altura (0 a 1) donde se apoya el perfume en la foto,
 * para poner su sombra justo debajo. Ambos son opcionales.
 */
export const HERO_SLIDES = [
  {
    perfumeId: 3, // 9 PM
    theme: 'noche',
    title: '9PM',
    giant: '9PM',
    tagline: 'Intensidad que te acompaña en cada momento.',
    chips: ['Dulce', 'Especiado', 'Nocturno'],
    base: 0.86,
  },
  {
    perfumeId: 14, // Yara Candy
    theme: 'rosa',
    giant: 'YARA',
    tagline: 'Dulce, suave y femenina. Un regalo que sí van a usar.',
    chips: ['Dulce', 'Frutal', 'Floral'],
    base: 0.83,
  },
  {
    perfumeId: 8, // Hawas Ice
    theme: 'hielo',
    giant: 'ICE',
    tagline: 'Frescura helada para el calor de todos los días.',
    chips: ['Fresco', 'Frutal', 'Acuático'],
    base: 0.9,
  },
  {
    perfumeId: 12, // Mandarin Sky
    theme: 'mandarina',
    giant: 'SKY',
    tagline: 'Mandarina jugosa con un fondo dulce y cálido.',
    chips: ['Cítrico', 'Dulce', 'Ambarado'],
    zoom: 1.3,
    base: 0.75,
  },
];

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

const AUDIENCE = { hombre: 'Para él', mujer: 'Para ella', unisex: 'Unisex' };

/** Líneas, transparencias y bordes de cada tema (claros u oscuros). */
export function themeTones(theme) {
  const rgb = theme.dark ? '255, 255, 255' : theme.rgb || '0, 0, 0';
  const a = (dark, light) => `rgba(${rgb}, ${theme.dark ? dark : light})`;
  return {
    ...theme,
    line: a(0.28, 0.25),
    ctrl: a(0.6, 0.6),
    activeBg: a(0.1, 0.07),
    // Las etiquetas flotan sobre el foco claro: en temas oscuros llevan el color
    // del fondo casi opaco para que su texto claro se lea encima del foco.
    chipBg: theme.dark ? `${theme.bg}d9` : 'rgba(255, 255, 255, 0.72)',
    giant: a(0.05, 0.06),
    track: a(0.16, 0.14),
  };
}

/** Las 3 primeras notas del perfume, por si un slide no trae etiquetas. */
export function notesAsChips(notes, max = 3) {
  return String(notes || '')
    .split(/[•·,]/)
    .map((n) => n.trim().replace(/\.$/, ''))
    .filter(Boolean)
    .slice(0, max);
}

/**
 * Arma los slides con los datos del catálogo. Se salta los perfumes que ya no
 * están, no tienen foto o no tienen precio. `helpers` trae funciones de la
 * tienda: brandOf (marca), slugOf (enlace) y refOf (precio de referencia).
 */
export function buildHeroSlides(perfumes, helpers, slides = HERO_SLIDES, themes = HERO_THEMES) {
  const byId = new Map((perfumes || []).map((p) => [Number(p.id), p]));
  const out = [];
  for (const slide of slides) {
    const perfume = byId.get(Number(slide.perfumeId));
    const price = Number(perfume?.price);
    if (!perfume || !perfume.image_url || !(price > 0)) continue;
    const name = String(slide.title || perfume.name).trim();
    const brand = helpers.brandOf(perfume);
    const ref = helpers.refOf(perfume);
    const chips = slide.chips?.length ? slide.chips.slice(0, 3) : notesAsChips(perfume.notes);
    out.push({
      id: Number(perfume.id),
      name,
      brand: brand || 'Alvian',
      eyebrow: [brand, AUDIENCE[perfume.category]].filter(Boolean).join(' · '),
      words: name.split(/\s+/),
      giant: String(slide.giant || name.split(/\s+/)[0]).toUpperCase(),
      tagline: slide.tagline || '',
      chips,
      price,
      ref: ref ? { kind: ref.kind, value: Number(ref.value), off: Math.round((1 - price / Number(ref.value)) * 100) } : null,
      href: `/perfume/${helpers.slugOf(perfume.name)}`,
      image: perfume.image_url,
      zoom: clamp(Number(slide.zoom) || 1, 0.6, 1.6),
      base: clamp(Number(slide.base) || 0.88, 0.5, 1),
      alt: `Perfume ${perfume.name}${brand ? ` de ${brand}` : ''}`,
      theme: themeTones(themes[slide.theme] || themes.esmeralda),
    });
  }
  return out;
}

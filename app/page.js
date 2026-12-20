import Link from 'next/link';
import { listPerfumes, listHeroBanners } from '@/lib/db';
import { getStoreConfig, listPublicFaqs } from '@/lib/store-db';
import { buildWhatsAppLink } from '@/lib/whatsapp';
import { slugify } from '@/lib/slug';
import { perfumeBrand } from '@/lib/brands';
import { isInStore, jsonLdHtml, offerShippingAndReturns } from '@/lib/seo';
import { buildHeroSlides, HERO_AUTOPLAY_SECONDS } from '@/lib/hero-slides.mjs';
import { brandList } from '@/lib/catalog-filter.mjs';
import { SCHEMA_AVAILABILITY, normalizeReserve, stockStatus } from '@/lib/reserve.mjs';
import BrandMarquee from './BrandMarquee';
import HeroCarousel from './HeroCarousel';
import HeroSpotlight from './HeroSpotlight';
import { referencePrice } from './_store/product';
import PerfumeCatalog from './PerfumeCatalog';
import SiteFooter from './SiteFooter';
import WhatsAppFloatingButton from './WhatsAppFloatingButton';
import WhatsAppIcon from './WhatsAppIcon';
import SiteHeader from './_store/SiteHeader';
import { IconArrow } from './_store/icons';
import { TrustBadges, WhyAlvianRow, HowToBuySteps, FaqSection } from './_store/sections';

// La portada se sirve desde caché y se regenera como máximo cada hora (o al
// instante cuando el admin cambia algo, vía revalidatePath). Así carga rápido
// aunque la base de datos esté "dormida".
export const revalidate = 3600;

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://alvianfragancias.com';
const CATEGORY_LABELS = { hombre: 'Perfumes para hombre', mujer: 'Perfumes para mujer', unisex: 'Perfumes unisex' };

// Si la base de datos falla: durante el build se usa la portada vacía (para que
// el deploy no se caiga), pero al regenerarse en producción se lanza el error
// para que Vercel siga mostrando la última portada buena y no guarde una vacía.
async function safe(promise, fallback) {
  try {
    return await promise;
  } catch (error) {
    if (process.env.NEXT_PHASE !== 'phase-production-build') throw error;
    return fallback;
  }
}

export default async function HomePage() {
  const [allPerfumes, heroBanners, faqs, storeConfig] = await Promise.all([
    safe(listPerfumes(), []),
    safe(listHeroBanners({ onlyActive: true }), []),
    listPublicFaqs(),
    safe(getStoreConfig(), null),
  ]);

  // Solo se muestran los perfumes con precio y con foto (ver isInStore): uno
  // recién creado puede no tener precio todavía, y los agregados desde
  // Proveedores llegan sin imagen.
  const perfumes = allPerfumes
    .filter(isInStore)
    .sort((a, b) => {
      // Primero los que tienen stock, luego por nombre.
      const stockDiff = Number(b.stock > 0) - Number(a.stock > 0);
      return stockDiff || a.name.localeCompare(b.name, 'es');
    });

  // Carrusel de la portada: perfumes elegidos en lib/hero-slides.mjs, con el
  // precio online y la foto del catálogo. Si ninguno está disponible, se usan
  // los banners de imagen del panel.
  const heroSlides = buildHeroSlides(perfumes, {
    brandOf: perfumeBrand,
    slugOf: slugify,
    refOf: referencePrice,
  });

  // Catálogo: solo lo que la tarjeta y los filtros necesitan, con la marca ya
  // resuelta. «Top ventas» = los destacados (antes «Los más pedidos»).
  const catalog = perfumes.map((p) => ({
    id: p.id,
    name: p.name,
    brand: perfumeBrand(p),
    category: p.category,
    price: p.price,
    boutique_price: p.boutique_price,
    image_url: p.image_url,
    video_url: p.video_url,
    featured: p.featured,
    created_at: p.created_at,
    // Sin stock: «Agotado» / «Reservar» en la tarjeta y al final de «Más vendidos».
    stock: p.stock,
  }));
  // Perfumes agotados (Tienda → Ajustes).
  const reserve = normalizeReserve(storeConfig?.reserve);
  const brands = brandList(catalog);
  const fromPrice = perfumes.length
    ? Math.min(...perfumes.map((p) => Number(p.price)))
    : null;

  const whatsappHref = buildWhatsAppLink(
    'Hola, vengo desde su página web. ¿Me puede dar más información sobre sus perfumes, por favor?',
  );

  // Envío (Shalom / delivery) y "sin devoluciones", para Google Shopping.
  const offerExtras = offerShippingAndReturns(storeConfig);
  const productsJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: perfumes.map((perfume, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      item: {
        '@type': 'Product',
        name: perfume.name,
        image: perfume.image_url,
        description:
          perfume.description ||
          `Perfume ${perfume.name} disponible en Alvian Perfumes, Pucallpa, con envíos a todo el Perú.`,
        url: `${SITE_URL}/perfume/${slugify(perfume.name)}`,
        ...(perfumeBrand(perfume) ? { brand: { '@type': 'Brand', name: perfumeBrand(perfume) } } : {}),
        ...(perfume.category ? { category: CATEGORY_LABELS[perfume.category] } : {}),
        offers: {
          '@type': 'Offer',
          priceCurrency: 'PEN',
          price: Number(perfume.price).toFixed(2),
          availability: SCHEMA_AVAILABILITY[stockStatus(perfume.stock, reserve)],
          itemCondition: 'https://schema.org/NewCondition',
          areaServed: ['Pucallpa', 'PE'],
          ...offerExtras,
        },
      },
    })),
  };

  return (
    <>
      {perfumes.length > 0 ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdHtml(productsJsonLd) }}
        />
      ) : null}

      <SiteHeader />

      <header id="inicio" className="sf-hero">
        {heroSlides.length > 0 ? (
          <>
            <h1 className="sr-only">Perfumes árabes originales en Pucallpa - Alvian Perfumes</h1>
            <HeroSpotlight slides={heroSlides} seconds={HERO_AUTOPLAY_SECONDS} />
          </>
        ) : heroBanners.length > 0 ? (
          <>
            {/* Los banners son imágenes: el h1 va oculto a la vista pero legible para Google y lectores de pantalla. */}
            <h1 className="sr-only">Perfumes árabes originales en Pucallpa - Alvian Perfumes</h1>
            <HeroCarousel slides={heroBanners} />
          </>
        ) : (
          <div className="sf-hero-plain">
            <div className="sf-wrap sf-hero-plain-in">
              <p className="sf-eyebrow">Perfumería árabe en Pucallpa</p>
              <h1 className="sf-display">
                Fragancias que <em>se quedan</em> en la memoria.
              </h1>
              <p className="sf-lead">
                Alta perfumería árabe de marcas exclusivas: Lattafa, Armaf, Rasasi y Afnan. Elige tu
                fragancia, paga con Yape o Plin y recíbela en casa.
                {fromPrice ? ` Desde S/ ${fromPrice.toFixed(0)}.` : ''}
              </p>
              <div className="sf-actions">
                <Link href="/#catalogo" className="sf-btn sf-btn-gold sf-btn-lg">
                  Ver perfumes <IconArrow size={18} />
                </Link>
                <a
                  className="sf-btn sf-btn-outline-light sf-btn-lg"
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <WhatsAppIcon width={18} height={18} /> Asesoría gratis
                </a>
              </div>
              <TrustBadges />
            </div>
          </div>
        )}
      </header>

      {/* Franja animada de marcas (se queda por pedido de Flavio). */}
      <BrandMarquee />

      <main className="hm-section hm-catalog" id="catalogo" aria-labelledby="catalogo-titulo">
        <div className="hm-wrap">
          {catalog.length === 0 ? (
            <>
              <h2 id="catalogo-titulo" className="hm-h2 hm-h2-lg">
                Nuestros perfumes
              </h2>
              <p className="sf-empty">Muy pronto nuevos perfumes. ¡Vuelve pronto!</p>
            </>
          ) : (
            <PerfumeCatalog perfumes={catalog} brands={brands} reserve={reserve} titleId="catalogo-titulo" />
          )}
        </div>
      </main>

      <WhyAlvianRow />
      <HowToBuySteps />
      <FaqSection faqs={faqs} />

      <SiteFooter />
      <WhatsAppFloatingButton />
    </>
  );
}

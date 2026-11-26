'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { formatMoney } from '@/lib/store-config';
import { buildWhatsAppLink } from '@/lib/whatsapp';
import { optimizedUrl } from './SiteImage';
import WhatsAppIcon from './WhatsAppIcon';

// Carrusel de la portada: cada slide es un perfume del catálogo armado por
// capas (fondo, palabra gigante, foco, foto, etiquetas y texto). Los datos
// llegan listos desde lib/hero-slides.mjs; aquí solo va el movimiento.

const SWIPE_PX = 50;
const PHOTO_SIZES = '(max-width: 760px) 280px, 440px';

function photoSrcSet(src) {
  return [384, 640, 828].map((w) => `${optimizedUrl(src, w)} ${w}w`).join(', ');
}

const pad = (n) => String(n).padStart(2, '0');

function ArrowIcon({ dir = 'right', size = 20 }) {
  const d = { right: 'M9 6l6 6-6 6', left: 'M15 6l-6 6 6 6', go: 'M5 12h14M13 6l6 6-6 6' }[dir];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

function PriceBlock({ slide }) {
  const { price, ref } = slide;
  return (
    <>
      <div className="hs-price-row hs-rise" style={{ animationDelay: '0.5s' }}>
        <span className="hs-price">{formatMoney(price)}</span>
        {ref?.kind === 'antes' ? (
          <>
            <s className="hs-old">
              <span className="sr-only">Antes </span>
              {formatMoney(ref.value)}
            </s>
            <span className="hs-save">-{ref.off}%</span>
          </>
        ) : null}
        {ref?.kind === 'regular' ? <span className="hs-save">Precio online</span> : null}
      </div>
      {ref?.kind === 'regular' ? (
        <p className="hs-regular hs-rise" style={{ animationDelay: '0.55s' }}>
          Precio regular en tienda física: {formatMoney(ref.value)}
        </p>
      ) : null}
    </>
  );
}

function Slide({ slide, index, count, eager, live, onPointerDown, onPointerUp, onPointerCancel }) {
  const message = `Hola, vengo desde su página web. ¿Me puede dar más información del perfume "${slide.name}", por favor?`;
  return (
    <div
      className="hs-slide"
      role="group"
      aria-roledescription="diapositiva"
      aria-label={`${index + 1} de ${count}: ${slide.name}`}
      aria-live={live ? 'polite' : 'off'}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <div className="hs-giant-par" aria-hidden="true">
        <span className="hs-giant">{slide.giant}</span>
      </div>

      <div className="hs-text">
        {slide.eyebrow ? <p className="hs-eyebrow hs-rise">{slide.eyebrow}</p> : null}
        <h2 className="hs-title">
          {slide.words.map((word, j) => (
            <span className="hs-word" key={j}>
              <span className="hs-reveal" style={{ animationDelay: `${(0.08 + j * 0.12).toFixed(2)}s` }}>
                {word}
              </span>{' '}
            </span>
          ))}
        </h2>
        {slide.tagline ? (
          <p className="hs-tagline hs-rise" style={{ animationDelay: '0.35s' }}>
            {slide.tagline}
          </p>
        ) : null}
        {slide.chips.length ? (
          <ul className="hs-chips-row hs-rise" style={{ animationDelay: '0.45s' }} aria-label="Aroma">
            {slide.chips.map((chip) => (
              <li key={chip}>
                <span className="hs-dot" aria-hidden="true" />
                {chip}
              </li>
            ))}
          </ul>
        ) : null}
        <PriceBlock slide={slide} />
        <div className="hs-actions hs-rise" style={{ animationDelay: '0.62s' }}>
          <Link href={slide.href} className="hs-btn hs-btn-main">
            <span>Comprar ahora</span>
            <ArrowIcon dir="go" size={18} />
          </Link>
          <a className="hs-btn hs-btn-ghost" href={buildWhatsAppLink(message)} target="_blank" rel="noopener noreferrer">
            <WhatsAppIcon width={18} height={18} />
            <span>Consultar por WhatsApp</span>
          </a>
        </div>
      </div>

      <div className="hs-stage" style={{ '--hs-zoom': slide.zoom, '--hs-base': slide.base }}>
        <div className="hs-circle-par" aria-hidden="true">
          <div className="hs-circle" />
        </div>
        <div className="hs-shadow" aria-hidden="true" />
        {slide.chips.map((chip, j) => (
          <span
            className={`hs-chip hs-chip-${j}`}
            key={chip}
            aria-hidden="true"
            style={{ animationDelay: `${(0.55 + j * 0.14).toFixed(2)}s, ${(1.3 + j * 0.6).toFixed(2)}s` }}
          >
            <span className="hs-dot" />
            {chip}
          </span>
        ))}
        {/* La foto del catálogo (fondo blanco) se funde con el foco claro y el fondo del slide. */}
        <div className="hs-bottle-par">
          <div className="hs-float">
            <div className="hs-bottle-in">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="hs-photo"
                src={optimizedUrl(slide.image, 640)}
                srcSet={photoSrcSet(slide.image)}
                sizes={PHOTO_SIZES}
                alt={slide.alt}
                width={360}
                height={360}
                loading={eager ? 'eager' : 'lazy'}
                fetchPriority={eager ? 'high' : 'auto'}
                decoding="async"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function HeroSpotlight({ slides, seconds = 6.5 }) {
  const count = slides.length;
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [shown, setShown] = useState(false); // ya cambió de slide al menos una vez
  const sectionRef = useRef(null);
  const thumbsRef = useRef(null);
  const swipeRef = useRef(null);
  const rafRef = useRef(0);
  const motionRef = useRef({ reduced: false, parallax: false });

  // Menos movimiento: arranca en pausa y sin efecto de mouse. El efecto de
  // mouse solo va en pantallas grandes con mouse.
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const parallax = !reduced && window.matchMedia('(hover: hover) and (pointer: fine) and (min-width: 761px)').matches;
    motionRef.current = { reduced, parallax };
    if (reduced) setPaused(true);
  }, []);

  // Pestaña oculta: el autoplay se detiene y sigue al volver.
  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Precarga la foto del siguiente slide para que no aparezca de golpe.
  useEffect(() => {
    if (count < 2) return;
    const nextSlide = slides[(index + 1) % count];
    const img = new Image();
    img.sizes = PHOTO_SIZES;
    img.srcset = photoSrcSet(nextSlide.image);
    img.src = optimizedUrl(nextSlide.image, 640);
  }, [index, count, slides]);

  // En celular las miniaturas van en una fila con scroll: la activa se mantiene a la vista.
  useEffect(() => {
    const row = thumbsRef.current;
    const thumb = row?.children[index];
    if (!shown || !row || !thumb || row.scrollWidth <= row.clientWidth) return;
    row.scrollTo({ left: thumb.offsetLeft - 16, behavior: motionRef.current.reduced ? 'auto' : 'smooth' });
  }, [index, shown]);

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  function go(n) {
    setShown(true);
    setIndex(((n % count) + count) % count);
  }

  function onMouseMove(event) {
    if (!motionRef.current.parallax) return;
    const el = sectionRef.current;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const mx = Math.max(-1, Math.min(1, ((event.clientX - r.left) / r.width - 0.5) * 2));
    const my = Math.max(-1, Math.min(1, ((event.clientY - r.top) / r.height - 0.5) * 2));
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      el.style.setProperty('--hs-mx', mx.toFixed(3));
      el.style.setProperty('--hs-my', my.toFixed(3));
    });
  }

  function onMouseLeave() {
    cancelAnimationFrame(rafRef.current);
    sectionRef.current?.style.setProperty('--hs-mx', '0');
    sectionRef.current?.style.setProperty('--hs-my', '0');
  }

  // Deslizar con el dedo (no con el mouse, para no estorbar al seleccionar texto).
  function onPointerDown(event) {
    swipeRef.current = event.pointerType === 'mouse' ? null : event.clientX;
  }
  function onPointerUp(event) {
    if (swipeRef.current == null) return;
    const dx = event.clientX - swipeRef.current;
    swipeRef.current = null;
    if (dx > SWIPE_PX) go(index - 1);
    else if (dx < -SWIPE_PX) go(index + 1);
  }
  function onPointerCancel() {
    swipeRef.current = null;
  }

  if (!count) return null;
  const slide = slides[index];
  const t = slide.theme;
  const running = !paused && !hidden && count > 1;
  const vars = {
    '--hs-bg': t.bg,
    '--hs-ink': t.ink,
    '--hs-sub': t.sub,
    '--hs-accent': t.accent,
    '--hs-accent-ink': t.accentInk,
    '--hs-circle': t.circle,
    '--hs-line': t.line,
    '--hs-ctrl': t.ctrl,
    '--hs-active-bg': t.activeBg,
    '--hs-chip-bg': t.chipBg,
    '--hs-giant-ink': t.giant,
    '--hs-track': t.track,
    '--hs-seconds': `${seconds}s`,
    '--hs-count': count,
  };

  return (
    <section
      ref={sectionRef}
      className="hs"
      aria-roledescription="carrusel"
      aria-label="Fragancias destacadas"
      style={vars}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
    >
      <div className="hs-inner">
        <Slide
          key={index}
          slide={slide}
          index={index}
          count={count}
          eager={index === 0}
          live={shown && !running}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        />

        {count > 1 ? (
          <div className="hs-controls">
            <div className="hs-thumbs" role="group" aria-label="Elegir fragancia" ref={thumbsRef}>
              {slides.map((s, k) => (
                <button
                  type="button"
                  className="hs-thumb"
                  key={s.id}
                  onClick={() => go(k)}
                  aria-current={k === index ? 'true' : undefined}
                  aria-label={`Ver ${s.name}, ${k + 1} de ${count}`}
                  style={{ '--hs-swatch': s.theme.bg, '--hs-zoom': s.zoom }}
                >
                  <span className="hs-swatch" aria-hidden="true">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={optimizedUrl(s.image, 96)} alt="" width={34} height={34} loading="lazy" decoding="async" />
                  </span>
                  <span className="hs-thumb-text">
                    <span className="hs-thumb-name">{s.name}</span>
                    <span className="hs-thumb-brand">{s.brand}</span>
                  </span>
                  <span className="hs-track" aria-hidden="true">
                    {k === index ? (
                      <span
                        key={index}
                        className="hs-bar"
                        style={{ animationPlayState: running ? 'running' : 'paused' }}
                        onAnimationEnd={(event) => {
                          if (event.animationName === 'hs-progress') go(index + 1);
                        }}
                      />
                    ) : null}
                  </span>
                </button>
              ))}
            </div>
            <div className="hs-ctrl-group">
              <span className="hs-counter" aria-hidden="true">
                {pad(index + 1)} / {pad(count)}
              </span>
              <button type="button" className="hs-round" onClick={() => go(index - 1)} aria-label="Anterior">
                <ArrowIcon dir="left" />
              </button>
              <button
                type="button"
                className="hs-round"
                onClick={() => setPaused((p) => !p)}
                aria-label={paused ? 'Reanudar carrusel' : 'Pausar carrusel'}
              >
                {paused ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M8 5.5v13l11-6.5z" />
                  </svg>
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="6" y="5" width="4" height="14" rx="1" />
                    <rect x="14" y="5" width="4" height="14" rx="1" />
                  </svg>
                )}
              </button>
              <button type="button" className="hs-round" onClick={() => go(index + 1)} aria-label="Siguiente">
                <ArrowIcon dir="right" />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import PerfumeCard from './PerfumeCard';
import {
  DEFAULT_FILTERS,
  GENDERS,
  PAGE_SIZE,
  SORTS,
  filterCatalog,
  filtersToSearch,
  parseFilters,
} from '@/lib/catalog-filter.mjs';

const GENDER_CATEGORY = { hombre: 'el', mujer: 'ella', unisex: 'unisex' };

/** Evento que disparaban las tarjetas de categoría de la portada (se mantiene por compatibilidad). */
export const CATEGORY_EVENT = 'alvian:categoria';

function IconSearch() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-4-4" />
    </svg>
  );
}

/**
 * Catálogo de la portada: título con contador, barra de filtros fija bajo el
 * menú (género, marca, búsqueda y orden), grilla y «Ver más perfumes».
 * `perfumes` llegan ya con su marca y en el orden de la tienda; `brands` es
 * la lista de marcas del catálogo (lib/catalog-filter.mjs → brandList).
 */
export default function PerfumeCatalog({ perfumes, brands = [], reserve, titleId = 'catalogo-titulo' }) {
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [shown, setShown] = useState(PAGE_SIZE);

  // Cambia los filtros y la dirección. Mientras se escribe en el buscador no se
  // llena el historial (replace); los chips y el orden sí dejan un paso atrás.
  const apply = useCallback((next, { replace = false } = {}) => {
    setFilters(next);
    setShown(PAGE_SIZE);
    const url = `${window.location.pathname}${filtersToSearch(next)}${window.location.hash}`;
    // Next.js integra pushState/replaceState con su router (no recarga la página).
    if (replace) window.history.replaceState(null, '', url);
    else window.history.pushState(null, '', url);
  }, []);

  // La dirección manda: al abrir un enlace con filtros y al usar «atrás» / «adelante».
  useEffect(() => {
    const sync = () => {
      setFilters(parseFilters(window.location.search, brands));
      setShown(PAGE_SIZE);
    };
    sync();
    window.addEventListener('popstate', sync);
    const onPick = (event) => {
      const genero = GENDER_CATEGORY[event.detail];
      if (genero) apply({ ...DEFAULT_FILTERS, genero });
    };
    window.addEventListener(CATEGORY_EVENT, onPick);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener(CATEGORY_EVENT, onPick);
    };
  }, [apply, brands]);

  const results = useMemo(() => filterCatalog(perfumes, filters), [perfumes, filters]);
  const visible = results.slice(0, shown);
  const count = `${results.length} ${results.length === 1 ? 'perfume' : 'perfumes'}`;

  return (
    <>
      <div className="hm-cat-head">
        <h2 id={titleId} className="hm-h2 hm-h2-lg">
          Nuestros perfumes
        </h2>
        <p className="hm-count" aria-live="polite">
          {count}
        </p>
      </div>

      <div className="hm-filters">
        <div className="hm-chips" role="group" aria-label="Filtrar perfumes">
          {GENDERS.map((g) => (
            <button
              key={g.id}
              type="button"
              className="hm-chip"
              aria-pressed={filters.genero === g.id}
              onClick={() => apply({ ...filters, genero: g.id })}
            >
              {g.label}
            </button>
          ))}
          {brands.length ? <span className="hm-chips-sep" aria-hidden="true" /> : null}
          {brands.map((b) => (
            <button
              key={b.slug}
              type="button"
              className="hm-chip"
              aria-pressed={filters.marca === b.slug}
              onClick={() => apply({ ...filters, marca: filters.marca === b.slug ? '' : b.slug })}
            >
              {b.label}
            </button>
          ))}
        </div>
        <div className="hm-tools">
          <label className="hm-search">
            <IconSearch />
            <input
              type="search"
              aria-label="Buscar perfume"
              placeholder="Buscar perfume o marca"
              value={filters.q}
              maxLength={60}
              onChange={(event) => apply({ ...filters, q: event.target.value }, { replace: true })}
            />
          </label>
          <label className="hm-sort">
            <span className="hm-sort-label">Orden:</span>
            <select value={filters.orden} onChange={(event) => apply({ ...filters, orden: event.target.value })}>
              {SORTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {results.length ? (
        <>
          <ul className="hm-grid">
            {visible.map((perfume) => (
              <li key={perfume.id}>
                <PerfumeCard perfume={perfume} reserve={reserve} />
              </li>
            ))}
          </ul>
          {results.length > shown ? (
            <div className="hm-more">
              <button type="button" className="hm-btn-outline" onClick={() => setShown((n) => n + PAGE_SIZE)}>
                Ver más perfumes ({results.length - shown})
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <div className="hm-empty">
          <p className="hm-empty-title">No encontramos perfumes con ese filtro</p>
          <p>Prueba con otra marca o escríbenos y te ayudamos a elegir.</p>
          <button type="button" className="hm-btn-outline" onClick={() => apply(DEFAULT_FILTERS)}>
            Ver todos los perfumes
          </button>
        </div>
      )}
    </>
  );
}

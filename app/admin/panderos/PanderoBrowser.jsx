'use client';

import { useMemo, useState } from 'react';
import { currentNumber, defaultPanderoId, panderoOrder } from '@/lib/pandero-turns.mjs';
import PanderoGroupCard from './PanderoGroupCard';

/** En qué va cada pandero, para la pestaña: «n° 3» o «terminado». */
function status(group) {
  const current = currentNumber(group.entries);
  if (current) return `n° ${current.position}`;
  return group.entries.length ? 'terminado' : 'sin participantes';
}

/**
 * Un pandero a la vez: «Anterior» y «Siguiente» (del más antiguo al más
 * nuevo) y pestañas para saltar a cualquiera. El elegido queda en la
 * dirección (?pandero=id), así al recargar se vuelve al mismo.
 */
export default function PanderoBrowser({ groups, initialId, perfumes, today, pendingByPerfume }) {
  const ordered = useMemo(() => panderoOrder(groups), [groups]);
  const [selectedId, setSelectedId] = useState(() => defaultPanderoId(ordered, initialId));
  // Al crear un pandero nuevo, se abre ese.
  const [knownIds, setKnownIds] = useState(() => groups.map((g) => g.id));
  const added = ordered.find((g) => !knownIds.includes(g.id));
  if (added) {
    setKnownIds(ordered.map((g) => g.id));
    setSelectedId(added.id);
  }
  // Si el elegido se eliminó, se muestra el que toca por defecto.
  const id = ordered.some((g) => g.id === selectedId) ? selectedId : defaultPanderoId(ordered);
  const index = ordered.findIndex((g) => g.id === id);
  const group = ordered[index];
  const prev = ordered[index - 1];
  const next = ordered[index + 1];

  function show(target) {
    setSelectedId(target.id);
    const url = new URL(window.location.href);
    url.searchParams.set('pandero', String(target.id));
    window.history.replaceState(null, '', url);
  }

  if (!group) return null;

  return (
    <div className="pandero-browser">
      {ordered.length > 1 ? (
        <nav className="pandero-switch" aria-label="Elegir pandero">
          <button type="button" className="btn-secondary" onClick={() => show(prev)} disabled={!prev}>
            ‹ {prev ? prev.name : 'Anterior'}
          </button>
          <span className="pandero-switch-count">
            Pandero {index + 1} de {ordered.length}
          </span>
          <button type="button" className="btn-secondary" onClick={() => show(next)} disabled={!next}>
            {next ? next.name : 'Siguiente'} ›
          </button>
          <div className="filter-chips pandero-switch-tabs">
            {ordered.map((g) => (
              <button
                key={g.id}
                type="button"
                className={`filter-chip${g.id === id ? ' active' : ''}`}
                aria-pressed={g.id === id}
                onClick={() => show(g)}
              >
                {g.name} <span className="filter-chip-count">{status(g)}</span>
              </button>
            ))}
          </div>
        </nav>
      ) : null}
      <PanderoGroupCard
        key={group.id}
        group={group}
        perfumes={perfumes}
        today={today}
        pendingByPerfume={pendingByPerfume}
      />
    </div>
  );
}

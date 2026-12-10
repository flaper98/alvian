'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { useActionState } from 'react';
import Link from 'next/link';
import { deletePerfumeAction, editPerfumeAction } from '@/lib/actions';
import { SubmitButton, ImageField, VideoField, StoreFields } from './AddPerfumeForm';
import BulkDescriptionModal from './BulkDescriptionModal';
import PerfumeFormModal from './PerfumeFormModal';
import PurchaseCost from '../PurchaseCost';
import { WAREHOUSE_NAME, compactDay, inventorySheet, limaDay } from '@/lib/boutique.mjs';

/** Los últimos cambios de stock hechos a mano en este perfume. */
function StockHistory({ adjustments }) {
  if (!adjustments?.length) return null;
  return (
    <span className="hint stock-history">
      Cambios a mano:
      {adjustments.map((a) => (
        <span key={a.id} className="stock-history-item">
          {dateTimeFmt.format(new Date(a.created_at))} · {a.user_name || 'Sin nombre'} · {a.old_stock} → {a.new_stock}
          {a.note ? ` · ${a.note}` : ''}
        </span>
      ))}
    </span>
  );
}

function EditPerfumeForm({ perfume, cost, place, sedeNames, adjustments, transit = 0, onCancel, onSaved }) {
  const boundAction = editPerfumeAction.bind(null, perfume.id);
  const [state, formAction] = useActionState(boundAction, { error: null });
  // El stock que se mostraba al abrir: al guardar se compara con el de ahora,
  // así una venta de mientras no se borra.
  const [shownStock] = useState(String(perfume.stock));
  const [stock, setStock] = useState(shownStock);
  const stockChanged = stock.trim() !== '' && Number(stock) !== Number(shownStock);

  useEffect(() => {
    if (state?.success) onSaved();
  }, [state, onSaved]);

  return (
    <form action={formAction} className="perfume-form">
      <h2>Editar perfume</h2>
      <label>
        Nombre
        <input name="name" type="text" defaultValue={perfume.name} required />
      </label>
      <label>
        Precio de venta (S/)
        <input name="price" type="number" step="0.01" min="0" defaultValue={perfume.price} />
      </label>
      <div className="purchase-cost-box">
        <span>Precio de compra (promedio con flete)</span>
        <PurchaseCost cost={cost} />
      </div>
      <label>
        Stock en el almacén ({WAREHOUSE_NAME})
        <input type="hidden" name="stockShown" value={shownStock} />
        <input
          name="stock"
          type="number"
          min="0"
          step="1"
          value={stock}
          onChange={(event) => setStock(event.target.value)}
          required
        />
        <span className="hint">
          Úsalo solo para corregir errores de conteo. Si un perfume se rompió, se perdió o lo
          regalaste, regístralo en Gastos y retiros → Pérdidas para que reste de tu ganancia.
        </span>
        {place?.boutique > 0 ? (
          <span className="hint">
            Además hay en la boutique:{' '}
            {sedeNames
              .map((name, i) => (place.sedes[i] > 0 ? `${name} ${place.sedes[i]}` : null))
              .filter(Boolean)
              .join(' · ')}
            . Eso no se cambia aquí: se mueve en Ventas → Boutique.
          </span>
        ) : null}
        {transit > 0 ? (
          <span className="hint">
            Además vienen {transit} en camino (ya pagados). No los sumes aquí: entran solos cuando marques «Ya llegó» en
            Compras.
          </span>
        ) : null}
        <StockHistory adjustments={adjustments} />
      </label>
      {stockChanged ? (
        <label>
          ¿Por qué cambias el stock? (opcional)
          <input name="stockNote" type="text" maxLength={200} placeholder="Ej.: conté y hay 4" />
          <span className="hint">
            Queda anotado: {shownStock} → {stock}, con tu nombre y la hora.
          </span>
        </label>
      ) : null}
      <label>
        Categoría
        <select name="category" defaultValue={perfume.category || ''}>
          <option value="">Sin especificar</option>
          <option value="hombre">Hombre</option>
          <option value="mujer">Mujer</option>
          <option value="unisex">Unisex</option>
        </select>
      </label>
      <ImageField defaultValue={perfume.image_url} />
      <VideoField defaultValue={perfume.video_url} />
      <label>
        Detalle
        <textarea name="description" rows={3} defaultValue={perfume.description || ''} />
      </label>
      <StoreFields perfume={perfume} />
      {state?.error ? <p className="form-error">{state.error}</p> : null}
      <div className="form-actions">
        <SubmitButton label="Guardar cambios" pendingLabel="Guardando..." />
        <button type="button" className="btn-secondary" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function EditPerfumeModal({ perfume, cost, place, sedeNames, adjustments, transit, onClose }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="modal-close" aria-label="Cerrar" onClick={onClose}>
          ×
        </button>
        <EditPerfumeForm
          perfume={perfume}
          cost={cost}
          place={place}
          sedeNames={sedeNames}
          adjustments={adjustments}
          transit={transit}
          onCancel={onClose}
          onSaved={onClose}
        />
      </div>
    </div>
  );
}

function PerfumeTableRow({ perfume, cost, place, sedeNames, adjustments, transit = 0 }) {
  const [editing, setEditing] = useState(false);
  const [isPending, startTransition] = useTransition();
  const lowStock = Number(perfume.stock) <= 3;

  function handleDelete() {
    if (!confirm(`¿Eliminar "${perfume.name}"?`)) return;
    startTransition(async () => {
      try {
        const result = await deletePerfumeAction(perfume.id);
        if (result?.error) alert(result.error);
      } catch (err) {
        alert('No se pudo eliminar. Vuelve a iniciar sesión e inténtalo de nuevo.');
      }
    });
  }

  return (
    <>
      <tr className="perfume-table-row">
        <td className="perfume-table-image-cell table-cards-thumb">
          {hasImage(perfume) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={perfume.image_url} alt={perfume.name} className="perfume-table-image" />
          ) : (
            <span className="perfume-table-image perfume-table-noimage">Sin foto</span>
          )}
        </td>
        <td className="table-cards-title">
          <strong>{perfume.name}</strong>{' '}
          {!hasImage(perfume) ? <span className="badge badge-debt">Sin imagen · oculto en la tienda</span> : null}{' '}
          {perfume.category ? (
            <span className="badge badge-gold">{CATEGORY_LABELS[perfume.category]}</span>
          ) : (
            <span className="badge badge-pending">Sin categoría</span>
          )}
          {perfume.description ? (
            <p className="perfume-table-description">{perfume.description}</p>
          ) : null}
        </td>
        <td className="perfume-table-price-cell" data-label="Precio">
          {Number(perfume.price) > 0 ? (
            `S/ ${Number(perfume.price).toFixed(2)}`
          ) : (
            <span className="badge badge-pending">Pendiente</span>
          )}
        </td>
        <td className="perfume-table-price-cell" data-label="Compra">
          <PurchaseCost cost={cost} compact />
        </td>
        <td className={`perfume-table-stock-cell${lowStock ? ' text-critical' : ''}`} data-label="Almacén">
          {place.warehouse}
          {transit > 0 ? <span className="stock-transit">+{transit} en camino</span> : null}
        </td>
        {sedeNames.map((name, i) => (
          <td key={name} className="perfume-table-stock-cell" data-label={name}>
            {place.sedes[i] > 0 ? place.sedes[i] : <span className="stock-none">—</span>}
          </td>
        ))}
        <td className="perfume-table-stock-cell stock-total-cell" data-label="Total">
          {place.total}
        </td>
        <td className="perfume-table-stock-cell" data-label="Registrado">
          {perfume.created_at ? (
            <time dateTime={new Date(perfume.created_at).toISOString()} title={dateTimeFmt.format(new Date(perfume.created_at))}>
              {dateFmt.format(new Date(perfume.created_at))}
            </time>
          ) : (
            '—'
          )}
        </td>
        <td className="perfume-table-actions-cell">
          <button type="button" className="btn-secondary" onClick={() => setEditing(true)}>
            Editar
          </button>
          <button type="button" className="btn-danger" onClick={handleDelete} disabled={isPending}>
            {isPending ? 'Eliminando...' : 'Eliminar'}
          </button>
        </td>
      </tr>
      {editing ? (
        <EditPerfumeModal
          perfume={perfume}
          cost={cost}
          place={place}
          sedeNames={sedeNames}
          adjustments={adjustments}
          transit={transit}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </>
  );
}

const CATEGORY_LABELS = { hombre: 'Hombre', mujer: 'Mujer', unisex: 'Unisex' };

// Fecha de registro en hora de Lima (igual en el servidor y en el navegador).
const dateFmt = new Intl.DateTimeFormat('es-PE', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Lima' });
const dateTimeFmt = new Intl.DateTimeFormat('es-PE', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Lima' });

// Los perfumes agregados desde Proveedores llegan sin foto y no salen en la tienda hasta tenerla.
const hasImage = (perfume) => Boolean(String(perfume.image_url || '').trim());

// Filtros de stock: «Con stock» y «Sin stock» miran todos los lugares; además
// uno por lugar (almacén y cada sede) para ver qué hay en cada uno.
const FILTERS_BEFORE = [
  { value: 'all', label: 'Todos' },
  { value: 'in-stock', label: 'Con stock', test: (p, place) => place.total > 0 },
];
const FILTERS_AFTER = [
  { value: 'out-of-stock', label: 'Sin stock', test: (p, place) => place.total <= 0 },
  { value: 'pending-price', label: 'Pendiente de compra', test: (p) => Number(p.price) === 0 },
  { value: 'no-category', label: 'Sin categoría', test: (p) => !p.category },
  { value: 'no-image', label: 'Sin imagen', test: (p) => !hasImage(p) },
];

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Cuánto hay en cada lugar: el almacén, cada sede y el total. */
function PlacesSummary({ places, total, transitUnits = 0 }) {
  return (
    <div className="kpi-grid catalog-places">
      {places.map((place, i) => (
        <div key={place.name} className="kpi-tile">
          <span className="kpi-label">{i === 0 ? `${place.name} · almacén` : place.name}</span>
          <strong className="kpi-value">{plural(place.units, 'unidad', 'unidades')}</strong>
          <span className="kpi-sub">{plural(place.perfumes, 'perfume distinto', 'perfumes distintos')}</span>
        </div>
      ))}
      <div className="kpi-tile kpi-tile-good">
        <span className="kpi-label">Total</span>
        <strong className="kpi-value">{plural(total.units, 'unidad', 'unidades')}</strong>
        <span className="kpi-sub">
          {places.length > 1
            ? `${plural(places.slice(1).reduce((n, p) => n + p.units, 0), 'unidad', 'unidades')} en la boutique`
            : plural(total.perfumes, 'perfume distinto', 'perfumes distintos')}
        </span>
      </div>
      {transitUnits > 0 ? (
        <Link href="/admin/compras" className="kpi-tile kpi-tile-link">
          <span className="kpi-label">En camino</span>
          <strong className="kpi-value">{plural(transitUnits, 'unidad', 'unidades')}</strong>
          <span className="kpi-sub">Ya pagadas · entran al almacén con «Ya llegó» en Compras</span>
        </Link>
      ) : null}
    </div>
  );
}

const EMPTY_INVENTORY = { places: [{ name: WAREHOUSE_NAME, units: 0, perfumes: 0 }], total: { units: 0, perfumes: 0 }, items: [] };

export default function CatalogDashboard({
  perfumes,
  costs = {},
  inventory = EMPTY_INVENTORY,
  adjustments = {},
  inTransit = {},
  prefillName,
  initialFilter = 'all',
}) {
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState(initialFilter === 'no-image' ? 'recent' : 'name');
  const [filterBy, setFilterBy] = useState(initialFilter);
  const [excelError, setExcelError] = useState(null);
  const [savingExcel, startSavingExcel] = useTransition();

  const sedeNames = useMemo(() => inventory.places.slice(1).map((place) => place.name), [inventory]);
  // Dónde está cada perfume (si faltara, todo su stock está en el almacén).
  const placeOf = useMemo(() => {
    const byId = new Map(inventory.items.map((item) => [item.id, item]));
    return (perfume) => {
      const found = byId.get(perfume.id);
      if (found) return found;
      const stock = Number(perfume.stock) || 0;
      return { id: perfume.id, warehouse: stock, sedes: sedeNames.map(() => 0), boutique: 0, total: stock, code: null };
    };
  }, [inventory, sedeNames]);

  const filters = useMemo(
    () => [
      ...FILTERS_BEFORE,
      { value: 'place-0', label: 'En el almacén', test: (p, place) => place.warehouse > 0 },
      ...sedeNames.map((name, i) => ({ value: `place-${i + 1}`, label: `En ${name}`, test: (p, place) => place.sedes[i] > 0 })),
      ...FILTERS_AFTER,
    ],
    [sedeNames],
  );

  const searched = useMemo(() => {
    return search.trim()
      ? perfumes.filter((perfume) => perfume.name.toLowerCase().includes(search.trim().toLowerCase()))
      : perfumes;
  }, [perfumes, search]);

  const filterCounts = useMemo(
    () =>
      Object.fromEntries(
        filters.map((filter) => [
          filter.value,
          filter.test ? searched.filter((p) => filter.test(p, placeOf(p))).length : searched.length,
        ]),
      ),
    [searched, filters, placeOf],
  );

  const rows = useMemo(() => {
    const active = filters.find((filter) => filter.value === filterBy);
    const filtered = active?.test ? searched.filter((perfume) => active.test(perfume, placeOf(perfume))) : searched;

    return [...filtered].sort((a, b) => {
      if (sortBy === 'stock') return placeOf(b).total - placeOf(a).total || placeOf(b).warehouse - placeOf(a).warehouse;
      if (sortBy === 'price') return Number(b.price) - Number(a.price);
      if (sortBy === 'recent') return new Date(b.created_at) - new Date(a.created_at);
      if (sortBy === 'oldest') return new Date(a.created_at) - new Date(b.created_at);
      return a.name.localeCompare(b.name);
    });
  }, [searched, filters, filterBy, sortBy, placeOf]);

  // Excel con lo que se ve en la lista (respeta la búsqueda y el filtro).
  function downloadExcel() {
    setExcelError(null);
    startSavingExcel(async () => {
      try {
        // La librería se carga solo al descargar: no pesa en el resto del panel.
        const { default: writeExcelFile } = await import('write-excel-file/browser');
        const sheetRows = rows.map((perfume) => ({ ...placeOf(perfume), name: perfume.name }));
        const { data, columns } = inventorySheet(sheetRows, inventory.places.map((place) => place.name));
        await writeExcelFile(data, { sheet: 'Inventario', columns }).toFile(
          `Inventario_Alvian_${compactDay(limaDay(new Date()))}.xlsx`,
        );
      } catch (err) {
        setExcelError(`No se pudo crear el Excel: ${err.message}`);
      }
    });
  }

  return (
    <div className="admin-dashboard">
      <div className="admin-header">
        <h2>Perfumes registrados ({perfumes.length})</h2>
        <div className="admin-header-actions">
          <BulkDescriptionModal />
          <PerfumeFormModal prefillName={prefillName} />
        </div>
      </div>

      <PlacesSummary
        places={inventory.places}
        total={inventory.total}
        transitUnits={Object.values(inTransit).reduce((n, units) => n + units, 0)}
      />

      {perfumes.length === 0 ? (
        <p>Todavía no hay perfumes. Agrega el primero arriba.</p>
      ) : (
        <>
          <div className="list-toolbar">
            <input
              type="search"
              placeholder="Buscar perfume..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <select value={sortBy} onChange={(event) => setSortBy(event.target.value)}>
              <option value="name">Ordenar: nombre (A-Z)</option>
              <option value="stock">Ordenar: mayor stock primero</option>
              <option value="price">Ordenar: mayor precio primero</option>
              <option value="recent">Ordenar: registrados más recientes</option>
              <option value="oldest">Ordenar: registrados más antiguos</option>
            </select>
            <span className="list-count">
              {rows.length} de {perfumes.length} perfume{perfumes.length === 1 ? '' : 's'}
            </span>
            <button type="button" className="btn-secondary" onClick={downloadExcel} disabled={!rows.length || savingExcel}>
              {savingExcel ? 'Creando…' : 'Descargar Excel'}
            </button>
          </div>
          {excelError ? <p className="form-error">{excelError}</p> : null}

          <div className="filter-chips">
            {filters.map((filter) => (
              <button
                key={filter.value}
                type="button"
                className={`filter-chip${filterBy === filter.value ? ' active' : ''}`}
                onClick={() => setFilterBy(filter.value)}
              >
                {filter.label} <span className="filter-chip-count">{filterCounts[filter.value]}</span>
              </button>
            ))}
          </div>

          {rows.length === 0 ? (
            <p className="hint">
              {search.trim()
                ? <>Ningún perfume coincide con &quot;{search}&quot;.</>
                : 'Ningún perfume coincide con este filtro.'}
            </p>
          ) : (
            <div className="perfume-table-wrap">
              <table className="perfume-table table-cards">
                <thead>
                  <tr>
                    <th scope="col">Imagen</th>
                    <th scope="col">Nombre</th>
                    <th scope="col">Precio</th>
                    <th scope="col">Compra</th>
                    <th scope="col" title={`Tu almacén: ${WAREHOUSE_NAME}`}>
                      Almacén
                    </th>
                    {sedeNames.map((name) => (
                      <th key={name} scope="col" title={`Sede de la boutique: ${name}`}>
                        {name}
                      </th>
                    ))}
                    <th scope="col">Total</th>
                    <th scope="col">Registrado</th>
                    <th scope="col">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((perfume) => (
                    <PerfumeTableRow
                      key={perfume.id}
                      perfume={perfume}
                      cost={costs[perfume.id]}
                      place={placeOf(perfume)}
                      sedeNames={sedeNames}
                      adjustments={adjustments[perfume.id]}
                      transit={inTransit[perfume.id] || 0}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

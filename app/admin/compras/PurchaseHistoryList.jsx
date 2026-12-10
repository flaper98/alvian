'use client';

import { useMemo, useState, useTransition } from 'react';
import { deletePurchaseAction, markPurchasesArrivedAction, setPurchaseNotReceivedAction } from '@/lib/actions';
import { groupInTransit } from '@/lib/purchase-transit.mjs';
import { PaidWithBadge } from '../PaidWithField';
import EditPurchaseModal from './EditPurchaseModal';

const soles = (value) =>
  `S/ ${Number(value).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Mes en hora de Lima ('2026-09') para filtrar por período.
const monthOf = (date) => new Date(new Date(date).getTime() - 5 * 3600 * 1000).toISOString().slice(0, 7);
function currentMonths() {
  const now = new Date(Date.now() - 5 * 3600 * 1000);
  const thisMonth = now.toISOString().slice(0, 7);
  now.setUTCDate(1);
  now.setUTCMonth(now.getUTCMonth() - 1);
  return { thisMonth, lastMonth: now.toISOString().slice(0, 7) };
}

const PERIODS = [
  { key: 'mes', label: 'Este mes' },
  { key: 'mes-pasado', label: 'Mes pasado' },
  { key: 'todo', label: 'Todo' },
];
// "capital" = pagado de tu bolsillo; lo demás salió de la caja (lo que entró por ventas): reinversión.
const ORIGINS = [
  { key: 'all', label: 'Todas' },
  { key: 'reinversion', label: 'Reinversión' },
  { key: 'capital', label: 'De tu bolsillo' },
  { key: 'en-camino', label: 'En camino' },
  { key: 'no-llego', label: 'No llegó' },
];
const isCapital = (purchase) => purchase.paid_with === 'capital';

/**
 * Totales de las compras filtradas: cuánto, de tu bolsillo y reinvertido, y en
 * qué perfumes. Las que no llegaron (estafa) no son mercadería: van aparte.
 */
function PurchaseSummary({ rows: allRows }) {
  const sum = (list) => list.reduce((total, p) => total + Number(p.total_cost), 0);
  const lostRows = allRows.filter((p) => p.not_received);
  const rows = allRows.filter((p) => !p.not_received);
  const transitRows = rows.filter((p) => p.in_transit);
  const transitUnits = transitRows.reduce((total, p) => total + Number(p.quantity), 0);
  const units = rows.reduce((total, p) => total + Number(p.quantity), 0);
  const capital = sum(rows.filter(isCapital));
  const reinvestedRows = rows.filter((p) => !isCapital(p));
  const reinvested = sum(reinvestedRows);
  const total = capital + reinvested;
  const pct = (part) => (total > 0 ? Math.round((part / total) * 100) : 0);

  const byPerfume = new Map();
  for (const p of reinvestedRows) {
    const item = byPerfume.get(p.perfume_name) || { name: p.perfume_name, units: 0, total: 0 };
    item.units += Number(p.quantity);
    item.total += Number(p.total_cost);
    byPerfume.set(p.perfume_name, item);
  }
  const reinvestDetail = [...byPerfume.values()].sort((a, b) => b.total - a.total);

  return (
    <div className="purchase-summary">
      <div className="kpi-grid">
        <div className="kpi-tile">
          <span className="kpi-label">Mercadería comprada</span>
          <strong className="kpi-value">{soles(total)}</strong>
          <span className="kpi-sub">
            {rows.length} compra{rows.length === 1 ? '' : 's'} · {units} unidad{units === 1 ? '' : 'es'}
          </span>
        </div>
        <div className="kpi-tile kpi-tile-good">
          <span className="kpi-label">Reinvertido</span>
          <strong className="kpi-value">{soles(reinvested)}</strong>
          <span className="kpi-sub">{pct(reinvested)}% · pagado con la caja (lo que entró por tus ventas)</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-label">De tu bolsillo</span>
          <strong className="kpi-value">{soles(capital)}</strong>
          <span className="kpi-sub">{pct(capital)}% · dinero tuyo</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-label">Costo promedio por unidad</span>
          <strong className="kpi-value">{units > 0 ? soles(total / units) : '—'}</strong>
          <span className="kpi-sub">Con flete incluido</span>
        </div>
        {transitRows.length ? (
          <div className="kpi-tile">
            <span className="kpi-label">En camino</span>
            <strong className="kpi-value">{soles(sum(transitRows))}</strong>
            <span className="kpi-sub">
              {transitUnits} unidad{transitUnits === 1 ? '' : 'es'} pagada{transitUnits === 1 ? '' : 's'} que todavía no
              llega{transitUnits === 1 ? '' : 'n'} · no suman al almacén
            </span>
          </div>
        ) : null}
        {lostRows.length ? (
          <div className="kpi-tile kpi-tile-bad">
            <span className="kpi-label">No llegó (pérdida)</span>
            <strong className="kpi-value">{soles(sum(lostRows))}</strong>
            <span className="kpi-sub">
              {lostRows.length} compra{lostRows.length === 1 ? '' : 's'} pagada{lostRows.length === 1 ? '' : 's'} que nunca
              llegó · cuenta como pérdida, no como mercadería
            </span>
          </div>
        ) : null}
      </div>
      {reinvestDetail.length ? (
        <details className="purchase-reinvest">
          <summary>
            Detalle de la reinversión: en qué perfumes se reinvirtió ({reinvestDetail.length})
          </summary>
          <div className="pivot-scroll">
            <table className="report-table">
              <thead>
                <tr>
                  <th scope="col">Perfume</th>
                  <th scope="col" className="num">
                    Unidades
                  </th>
                  <th scope="col" className="num">
                    Reinvertido
                  </th>
                  <th scope="col" className="num">
                    % de la reinversión
                  </th>
                </tr>
              </thead>
              <tbody>
                {reinvestDetail.map((item) => (
                  <tr key={item.name}>
                    <th scope="row">{item.name}</th>
                    <td className="num">{item.units}</td>
                    <td className="num">{soles(item.total)}</td>
                    <td className="num">{reinvested > 0 ? Math.round((item.total / reinvested) * 100) : 0}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </div>
  );
}

/** Confirmación para marcar una compra como "No llegó", con la opción de sacarla del stock. */
function NotReceivedModal({ purchase, onClose }) {
  const [removeStock, setRemoveStock] = useState(true);
  const [error, setError] = useState('');
  const [isPending, startTransition] = useTransition();

  function confirm() {
    setError('');
    startTransition(async () => {
      const result = await setPurchaseNotReceivedAction(purchase.id, true, removeStock);
      if (result?.error) setError(result.error);
      else onClose();
    });
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="modal-close" aria-label="Cerrar" onClick={onClose}>
          ×
        </button>
        <div className="perfume-form">
          <h2>¿Esta compra no llegó?</h2>
          <p className="hint">
            {purchase.perfume_name} × {purchase.quantity} · {soles(purchase.total_cost)}. Úsalo si pagaste y nunca te
            llegó (estafa o pedido perdido). El dinero sigue contando como salido (en la caja o en «Tu dinero»), pero
            deja de ser mercadería: no cuenta en el costo de tus perfumes y se suma a tus pérdidas.
          </p>
          {purchase.in_transit ? (
            <p className="hint">Estaba «En camino»: no está en el almacén, así que no se saca nada del stock.</p>
          ) : (
            <>
              <label className="checkbox-field">
                <input type="checkbox" checked={removeStock} onChange={(event) => setRemoveStock(event.target.checked)} />
                Sacar {purchase.quantity} del stock
              </label>
              <p className="hint">Desmárcalo si ya bajaste el stock a mano en el Catálogo.</p>
            </>
          )}
          {error ? <p className="form-error">{error}</p> : null}
          <div className="form-actions">
            <button type="button" className="btn-primary" disabled={isPending} onClick={confirm}>
              {isPending ? 'Guardando…' : 'Sí, no llegó'}
            </button>
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancelar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const shortDate = (date) =>
  new Date(date).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', timeZone: 'America/Lima' });

/** Un pedido en camino: qué trae y el botón para marcar que llegó todo. */
function InTransitGroup({ group }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState('');
  const many = group.items.length > 1;

  function arrived() {
    const what = many ? `todo el pedido (${group.units} unidades)` : `${group.items[0].name} × ${group.units}`;
    if (!confirm(`¿Llegó ${what}? Se suma al almacén.`)) return;
    setError('');
    startTransition(async () => {
      const result = await markPurchasesArrivedAction(group.ids);
      if (result?.error) setError(result.error);
    });
  }

  return (
    <li className="transit-group">
      <div className="transit-group-info">
        <strong>{group.supplier || 'Sin proveedor'}</strong>
        <span className="transit-group-meta">
          Pagado el {shortDate(group.date)} · {soles(group.total)}
        </span>
        <span className="transit-group-items">
          {group.items.map((item) => `${item.name} × ${item.quantity}`).join(' · ')}
        </span>
        {error ? <span className="form-error">{error}</span> : null}
      </div>
      <button type="button" className="btn-primary" onClick={arrived} disabled={isPending}>
        {isPending ? 'Guardando…' : many ? 'Llegó todo' : 'Ya llegó'}
      </button>
    </li>
  );
}

/**
 * Lo que ya pagaste y todavía no llega. No suma al almacén (ni a la tienda)
 * hasta que tocas «Ya llegó». Si llega solo una parte, usa «Ya llegó» en cada fila del historial.
 */
function InTransitPanel({ purchases }) {
  const groups = useMemo(() => groupInTransit(purchases), [purchases]);
  if (groups.length === 0) return null;
  const units = groups.reduce((total, g) => total + g.units, 0);
  return (
    <section className="chart-card transit-panel" aria-labelledby="transit-title">
      <h3 className="chart-title" id="transit-title">
        En camino · {units} unidad{units === 1 ? '' : 'es'}
      </h3>
      <p className="hint">
        Ya las pagaste, pero todavía no están en el almacén ni se venden en la tienda. Cuando lleguen, toca «Ya llegó».
      </p>
      <ul className="transit-list">
        {groups.map((group) => (
          <InTransitGroup key={group.key} group={group} />
        ))}
      </ul>
    </section>
  );
}

const NO_SUPPLIER = 'none';

/** Cuánto le compraste a cada proveedor (toca uno para ver solo sus compras). */
function SupplierSummary({ rows, active, onPick }) {
  const map = new Map();
  for (const p of rows) {
    if (p.not_received) continue;
    const key = p.supplier_id ? String(p.supplier_id) : NO_SUPPLIER;
    const item = map.get(key) || { key, name: p.supplier_name || 'Sin proveedor', orders: new Set(), units: 0, total: 0 };
    item.orders.add(p.batch_id || `p${p.id}`);
    item.units += Number(p.quantity);
    item.total += Number(p.total_cost);
    map.set(key, item);
  }
  const list = [...map.values()].sort((a, b) => b.total - a.total);
  if (list.length === 0) return null;
  const max = Math.max(...list.map((i) => i.total));
  return (
    <div className="chart-card supplier-summary">
      <h3 className="chart-title">Compras por proveedor</h3>
      <ul className="bar-list">
        {list.map((item) => (
          <li key={item.key}>
            <button
              type="button"
              className={`bar-list-link supplier-pick${active === item.key ? ' is-on' : ''}`}
              aria-pressed={active === item.key}
              onClick={() => onPick(active === item.key ? 'all' : item.key)}
            >
              <div className="bar-list-head">
                <span>{item.name}</span>
                <strong>{soles(item.total)}</strong>
              </div>
              <div className="bar-list-track">
                <span style={{ width: `${max > 0 ? (item.total / max) * 100 : 0}%`, background: 'var(--series-in)' }} />
              </div>
              <span className="bar-list-sub">
                {item.orders.size} pedido{item.orders.size === 1 ? '' : 's'} · {item.units} unidades
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="hint">Toca un proveedor para ver solo sus compras. Las antiguas sin proveedor se asignan con «Editar».</p>
    </div>
  );
}

function PurchaseTableRow({ purchase, suppliers }) {
  const [editing, setEditing] = useState(false);
  const [markingLost, setMarkingLost] = useState(false);
  const [isPending, startTransition] = useTransition();

  function handleArrived() {
    if (!confirm(`¿Ya llegó ${purchase.perfume_name}? Se suman ${purchase.quantity} al almacén.`)) return;
    startTransition(async () => {
      const result = await markPurchasesArrivedAction([purchase.id]);
      if (result?.error) alert(result.error);
    });
  }

  function handleReceived() {
    const back = purchase.not_received_stock ? ` Se devuelven ${purchase.quantity} al stock.` : '';
    if (!confirm(`¿Esta compra sí llegó? Vuelve a contar como mercadería.${back}`)) return;
    startTransition(async () => {
      const result = await setPurchaseNotReceivedAction(purchase.id, false);
      if (result?.error) alert(result.error);
    });
  }

  function handleDelete() {
    if (!confirm(`¿Eliminar la compra de "${purchase.perfume_name}"?`)) return;
    startTransition(async () => {
      try {
        const result = await deletePurchaseAction(purchase.id);
        if (result?.error) alert(result.error);
      } catch (err) {
        alert(err.message || 'No se pudo eliminar la compra.');
      }
    });
  }

  return (
    <>
      <tr
        className={`perfume-table-row${purchase.not_received ? ' purchase-row-lost' : ''}${purchase.in_transit ? ' purchase-row-transit' : ''}`}
      >
        <td className="table-cards-title">
          <strong>{purchase.perfume_name}</strong>{' '}
          {isCapital(purchase) ? (
            <PaidWithBadge value={purchase.paid_with} />
          ) : (
            <span className="badge badge-paid">Reinversión</span>
          )}{' '}
          {purchase.not_received ? <span className="badge badge-debt">No llegó · pérdida</span> : null}
          {purchase.in_transit ? <span className="badge badge-pending">En camino</span> : null}
          {purchase.supplier_name ? <span className="purchase-supplier">{purchase.supplier_name}</span> : null}
          {purchase.note ? <p className="perfume-table-description">{purchase.note}</p> : null}
        </td>
        <td className="perfume-table-stock-cell" data-label="Cantidad">{purchase.quantity}</td>
        <td className="perfume-table-price-cell" data-label="Costo unit.">
          {soles(purchase.unit_cost)}
        </td>
        <td className="perfume-table-price-cell" data-label="Flete">
          {Number(purchase.freight_cost) > 0 ? soles(purchase.freight_cost) : '—'}
        </td>
        <td className="perfume-table-price-cell" data-label="Costo real">
          {soles(purchase.landed_unit_cost)}
        </td>
        <td className="perfume-table-price-cell" data-label="Total">
          <strong>{soles(purchase.total_cost)}</strong>
        </td>
        <td className="perfume-table-stock-cell" data-label="Fecha">
          {new Date(purchase.created_at).toLocaleDateString('es-PE')}
        </td>
        <td className="perfume-table-actions-cell">
          {purchase.in_transit ? (
            <button type="button" className="btn-primary" onClick={handleArrived} disabled={isPending}>
              Ya llegó
            </button>
          ) : null}
          <button type="button" className="btn-secondary" onClick={() => setEditing(true)}>
            Editar
          </button>
          {purchase.not_received ? (
            <button type="button" className="btn-secondary" onClick={handleReceived} disabled={isPending}>
              Sí llegó
            </button>
          ) : (
            <button type="button" className="btn-secondary" onClick={() => setMarkingLost(true)} disabled={isPending}>
              No llegó
            </button>
          )}
          <button type="button" className="btn-danger" onClick={handleDelete} disabled={isPending}>
            {isPending ? 'Eliminando...' : 'Eliminar'}
          </button>
        </td>
      </tr>
      {editing ? <EditPurchaseModal purchase={purchase} suppliers={suppliers} onClose={() => setEditing(false)} /> : null}
      {markingLost ? <NotReceivedModal purchase={purchase} onClose={() => setMarkingLost(false)} /> : null}
    </>
  );
}

export default function PurchaseHistoryList({ purchases, suppliers = [] }) {
  const [supplier, setSupplier] = useState('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('recent');
  const [period, setPeriod] = useState('todo');
  const [origin, setOrigin] = useState('all');

  const rows = useMemo(() => {
    const { thisMonth, lastMonth } = currentMonths();
    const term = search.trim().toLowerCase();
    const filtered = purchases.filter(
      (p) =>
        (!term ||
          p.perfume_name.toLowerCase().includes(term) ||
          (p.supplier_name || '').toLowerCase().includes(term)) &&
        (period === 'todo' || monthOf(p.created_at) === (period === 'mes' ? thisMonth : lastMonth)) &&
        (supplier === 'all' || (p.supplier_id ? String(p.supplier_id) : NO_SUPPLIER) === supplier) &&
        (origin === 'all' ||
          (origin === 'no-llego'
            ? p.not_received
            : origin === 'en-camino'
              ? p.in_transit
              : !p.not_received && (origin === 'capital' ? isCapital(p) : !isCapital(p)))),
    );

    return [...filtered].sort((a, b) => {
      if (sortBy === 'oldest') return new Date(a.created_at) - new Date(b.created_at);
      if (sortBy === 'cost') return Number(b.landed_unit_cost) - Number(a.landed_unit_cost);
      if (sortBy === 'total') return Number(b.total_cost) - Number(a.total_cost);
      return new Date(b.created_at) - new Date(a.created_at);
    });
  }, [purchases, search, sortBy, period, origin, supplier]);

  if (purchases.length === 0) {
    return <p>Todavía no hay compras registradas.</p>;
  }

  return (
    <div className="purchase-history">
      <InTransitPanel purchases={purchases} />
      <div className="filter-chips" role="group" aria-label="Período y origen del dinero">
        {PERIODS.map((p) => (
          <button
            key={p.key}
            type="button"
            className={`filter-chip${period === p.key ? ' active' : ''}`}
            aria-pressed={period === p.key}
            onClick={() => setPeriod(p.key)}
          >
            {p.label}
          </button>
        ))}
        <span className="purchase-chip-sep" aria-hidden="true" />
        {ORIGINS.map((o) => (
          <button
            key={o.key}
            type="button"
            className={`filter-chip${origin === o.key ? ' active' : ''}`}
            aria-pressed={origin === o.key}
            onClick={() => setOrigin(o.key)}
          >
            {o.label}
          </button>
        ))}
      </div>

      <PurchaseSummary rows={rows} />
      <SupplierSummary rows={rows} active={supplier} onPick={setSupplier} />

      <div className="list-toolbar">
        <input
          type="search"
          placeholder="Buscar perfume..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select value={supplier} onChange={(event) => setSupplier(event.target.value)} aria-label="Proveedor">
          <option value="all">Todos los proveedores</option>
          {suppliers.map((x) => (
            <option key={x.id} value={String(x.id)}>
              {x.name}
            </option>
          ))}
          <option value={NO_SUPPLIER}>Sin proveedor</option>
        </select>
        <select value={sortBy} onChange={(event) => setSortBy(event.target.value)}>
          <option value="recent">Ordenar: más reciente</option>
          <option value="oldest">Ordenar: más antigua</option>
          <option value="total">Ordenar: mayor total</option>
          <option value="cost">Ordenar: mayor costo real</option>
        </select>
        <span className="list-count">
          {rows.length} de {purchases.length} compra{purchases.length === 1 ? '' : 's'}
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="hint">Ninguna compra coincide con la búsqueda o el filtro.</p>
      ) : (
        <div className="perfume-table-wrap">
          <table className="perfume-table table-cards">
            <thead>
              <tr>
                <th scope="col">Perfume / nota</th>
                <th scope="col">Cantidad</th>
                <th scope="col">Costo unit.</th>
                <th scope="col">Flete</th>
                <th scope="col">Costo real</th>
                <th scope="col">Total</th>
                <th scope="col">Fecha</th>
                <th scope="col">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((purchase) => (
                <PurchaseTableRow key={purchase.id} purchase={purchase} suppliers={suppliers} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

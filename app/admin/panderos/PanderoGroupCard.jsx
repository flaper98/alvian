'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import {
  addPanderoEntryAction,
  closePanderoWeekAction,
  deliverPanderoEntryAction,
  setPanderoEntryPaidAheadAction,
  undoPanderoDeliveryAction,
  deletePanderoEntryAction,
  deletePanderoGroupAction,
} from '@/lib/actions';
import { PANDERO_CUOTA_AMOUNT } from '@/lib/pandero';
import {
  canUndoDelivery,
  currentNumber,
  maxPaidAhead,
  numberPayments,
  openNumbers,
  paidThrough,
  weekNumbers,
} from '@/lib/pandero-turns.mjs';
import EditPanderoEntryModal from './EditPanderoEntryModal';
import PanderoPaidAheadModal from './PanderoPaidAheadModal';
import PanderoRemoveModal from './PanderoRemoveModal';
import PanderoRoundPaymentsModal from './PanderoRoundPaymentsModal';

// start_date y turn_date son fechas puras (sin hora) que vienen de Postgres
// como medianoche UTC. Si se formatean con la zona horaria local del
// navegador (ej. Perú, UTC-5), se muestran un día antes. Forzamos UTC para
// que el calendario coincida con lo que se guardó.
function formatDateOnly(value) {
  return new Date(value).toLocaleDateString('es-PE', { timeZone: 'UTC' });
}

const isoDay = (value) => new Date(value).toISOString().slice(0, 10);
const DAY_MS = 24 * 3600 * 1000;

/** "Hoy", "Mañana", "En 7 días" o "Hace 2 días". */
function relativeDay(iso, today) {
  const days = Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
  if (days === 0) return 'Hoy';
  if (days === 1) return 'Mañana';
  if (days > 1) return `En ${days} días`;
  return `Hace ${-days} día${days === -1 ? '' : 's'}`;
}

function AddButton({ position }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary" disabled={pending}>
      {pending ? 'Agregando...' : `Agregar como turno #${position}`}
    </button>
  );
}

function AddEntryForm({ groupId, perfumes, nextPosition }) {
  const boundAction = addPanderoEntryAction.bind(null, groupId);
  const [state, formAction] = useActionState(boundAction, { error: null });
  const [formKey, setFormKey] = useState(0);

  useEffect(() => {
    if (state?.success) {
      setFormKey((k) => k + 1);
    }
  }, [state]);

  return (
    <form key={formKey} action={formAction} className="pandero-add">
      <label>
        Participante
        <input name="customerName" type="text" placeholder="Nombre del participante" required />
      </label>
      <label>
        Perfume
        <select name="perfumeId" required defaultValue="">
          <option value="" disabled>
            Elige un perfume
          </option>
          {perfumes.map((perfume) => (
            <option key={perfume.id} value={perfume.id}>
              {perfume.name} (stock {perfume.stock})
            </option>
          ))}
        </select>
      </label>
      <AddButton position={nextPosition} />
      {state?.error ? <p className="form-error">{state.error}</p> : null}
    </form>
  );
}

/** Menú "⋯" de cada turno: lo que se usa poco y no debe tocarse por error. */
function RowMenu({ items }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => {
      if (!ref.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div className="pandero-menu" ref={ref}>
      <button type="button" className="pandero-menu-btn" aria-label="Más opciones" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        ⋯
      </button>
      {open ? (
        <ul role="menu">
          {items.map((item) => (
            <li key={item.label}>
              <button
                type="button"
                role="menuitem"
                className={item.danger ? 'is-danger' : undefined}
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * `weekView`: si se está mirando otro número con «anterior / siguiente», la
 * cuota de cada fila muestra ese número (si pagó esa semana), no la de esta semana.
 */
function EntryRow({ entry, perfumes, groupEntries, today, pendingByPerfume, weekView }) {
  const [isPending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [showPayments, setShowPayments] = useState(false);
  const [showPaidAhead, setShowPaidAhead] = useState(false);
  const [removing, setRemoving] = useState(false);
  const turnIso = isoDay(entry.turn_date);
  const isToday = !entry.fulfilled && turnIso <= today;
  const need = pendingByPerfume[entry.perfume_id]?.count || 0;
  const stock = Number(entry.perfume_stock);
  const short = !entry.fulfilled && need > stock;
  // Cuotas que pagó y todavía no se usaron (esta semana + adelantadas).
  const paid = Number(entry.paid_ahead) || 0;
  const weeksLeft = maxPaidAhead(groupEntries);
  const paidUntil = paid > 1 ? paidThrough(groupEntries, paid) : null;
  const closesWeek = currentNumber(groupEntries)?.id === entry.id;
  const early = !entry.fulfilled && !entry.round_recorded && !closesWeek;
  const deliveredEarly = entry.fulfilled && !entry.round_recorded;
  const viewPaid = weekView ? weekView.paid.some((e) => e.id === entry.id) : false;

  function deliver() {
    const ok = window.confirm(
      early
        ? `¿Entregar ${entry.perfume_name} a ${entry.customer_name} por adelantado?\n\nSu número (${entry.position}) le toca el ${formatDateOnly(entry.turn_date)}. Se descuenta 1 del stock y se registra la venta, pero su número no se mueve y las cuotas de esta semana siguen abiertas.`
        : closesWeek
          ? `¿Ya entregaste ${entry.perfume_name} a ${entry.customer_name}?\n\nSe descuenta 1 del stock, se registra la venta y se cierran los pagos de esta semana.`
          : `¿Ya entregaste ${entry.perfume_name} a ${entry.customer_name}?`,
    );
    if (!ok) return;
    startTransition(async () => {
      const result = await deliverPanderoEntryAction(entry.id);
      if (result?.error) alert(result.error);
    });
  }

  function undo() {
    const ok = window.confirm(
      entry.round_recorded
        ? `¿Deshacer la entrega a ${entry.customer_name}?\n\nEl perfume vuelve al stock, se borra la venta y quienes pagaron esa semana recuperan su cuota.`
        : `¿Deshacer la entrega adelantada a ${entry.customer_name}?\n\nEl perfume vuelve al stock y se borra la venta. Su número sigue igual.`,
    );
    if (!ok) return;
    startTransition(async () => {
      const result = await undoPanderoDeliveryAction(entry.id);
      if (result?.error) alert(result.error);
    });
  }

  // Tocar la cuota: pagó / sin pagar esta semana. Si pagó varias, se abre el
  // detalle para cambiar cuántas (así no se borran las adelantadas sin querer).
  function togglePaying() {
    if (paid > 1) {
      setShowPaidAhead(true);
      return;
    }
    startTransition(async () => {
      const result = await setPanderoEntryPaidAheadAction(entry.id, paid ? 0 : 1);
      if (result?.error) alert(result.error);
    });
  }

  function handleDelete() {
    // El número de esta semana con cuotas ya cobradas: preguntar si eran para él.
    if (closesWeek && groupEntries.some((e) => Number(e.paid_ahead) > 0)) {
      setRemoving(true);
      return;
    }
    if (!confirm(`¿Quitar a "${entry.customer_name}" del pandero?`)) return;
    startTransition(async () => {
      const result = await deletePanderoEntryAction(entry.id);
      if (result?.error) alert(result.error);
    });
  }

  const menu = [{ label: 'Editar', onClick: () => setEditing(true) }];
  if (weeksLeft > 0) menu.unshift({ label: 'Pagó adelantado…', onClick: () => setShowPaidAhead(true) });
  if (entry.round_recorded) menu.unshift({ label: 'Ver pagos de esa semana', onClick: () => setShowPayments(true) });
  if (canUndoDelivery(entry, groupEntries)) menu.push({ label: 'Deshacer entrega', onClick: undo });
  menu.push({ label: 'Quitar del pandero', onClick: handleDelete, danger: true });

  return (
    <li
      className={`pandero-row${entry.round_recorded ? ' is-done' : ''}${isPending ? ' is-busy' : ''}${weekView?.entry.id === entry.id ? ' is-viewed' : ''}`}
    >
      <span className="pandero-turn">{entry.position}</span>
      <div className="pandero-who">
        <strong>
          {entry.customer_name}
          {isToday ? <span className="pandero-today">{turnIso < today ? 'Atrasado' : 'Toca hoy'}</span> : null}
        </strong>
        <span>{entry.perfume_name}</span>
        {!entry.fulfilled ? (
          <small className={short ? 'text-critical' : undefined}>
            Stock: {stock}
            {short ? ` · necesitas ${need}` : ''}
          </small>
        ) : null}
        {paidUntil ? (
          <small className="pandero-ahead">
            Pagó adelantado: {paid} cuotas, hasta el número {paidUntil.position} ({formatDateOnly(paidUntil.turn_date)})
          </small>
        ) : null}
      </div>
      <div className="pandero-date">
        <small>{entry.round_recorded ? 'Le tocó' : 'Le toca'}</small>
        <strong>{formatDateOnly(entry.turn_date)}</strong>
        {!entry.round_recorded ? <small>{relativeDay(turnIso, today)}</small> : null}
      </div>
      <div className="pandero-actions">
        {/* Todos pagan su cuota cada semana, también los que ya recibieron su perfume. */}
        {weekView ? (
          weekView.kind === 'upcoming' ? (
            <button
              type="button"
              className={`pandero-pill${viewPaid ? ' is-ok' : ' is-wait'}`}
              onClick={() => setShowPaidAhead(true)}
              disabled={isPending}
              title="Tocar para anotar cuántas cuotas pagó por adelantado"
            >
              <i aria-hidden="true" />
              Cuota n° {weekView.entry.position}: <b>{viewPaid ? 'Ya pagó' : 'Sin pagar'}</b>
            </button>
          ) : (
            <span
              className={`pandero-pill is-static${viewPaid ? ' is-ok' : ' is-wait'}`}
              title={weekView.entry.removed ? undefined : 'Para corregirlo usa «Corregir pagos» en el cuadro de arriba'}
            >
              <i aria-hidden="true" />
              Cuota n° {weekView.entry.position}: <b>{viewPaid ? 'Pagó' : 'No pagó'}</b>
            </span>
          )
        ) : weeksLeft > 0 ? (
          <button
            type="button"
            className={`pandero-pill${paid ? ' is-ok' : ' is-wait'}`}
            onClick={togglePaying}
            disabled={isPending}
            title={
              paid > 1
                ? 'Tocar para cambiar cuántas cuotas pagó'
                : paid
                  ? 'Tocar para marcar sin pagar'
                  : 'Tocar cuando pague su cuota de esta semana'
            }
          >
            <i aria-hidden="true" />
            Cuota: <b>{paid > 1 ? `Pagó ${paid} cuotas` : paid ? `Pagó S/ ${PANDERO_CUOTA_AMOUNT}` : 'Sin pagar'}</b>
          </button>
        ) : null}
        {!entry.fulfilled ? (
          <button
            type="button"
            className="pandero-pill"
            onClick={deliver}
            disabled={isPending}
            title={early ? 'Tocar si le entregas el perfume antes de su semana' : 'Tocar cuando le entregues el perfume'}
          >
            <i aria-hidden="true" />
            Entrega: <b>Pendiente</b>
          </button>
        ) : (
          <span className={`pandero-pill is-done${deliveredEarly ? ' is-early' : ''}`}>
            <i aria-hidden="true" />
            {deliveredEarly ? 'Entregado adelantado' : 'Entregado'}
          </span>
        )}
        <RowMenu items={menu} />
      </div>
      {editing ? (
        <EditPanderoEntryModal entry={entry} perfumes={perfumes} onClose={() => setEditing(false)} />
      ) : null}
      {showPayments ? (
        <PanderoRoundPaymentsModal entry={entry} groupEntries={groupEntries} onClose={() => setShowPayments(false)} />
      ) : null}
      {showPaidAhead ? (
        <PanderoPaidAheadModal entry={entry} groupEntries={groupEntries} onClose={() => setShowPaidAhead(false)} />
      ) : null}
      {removing ? (
        <PanderoRemoveModal entry={entry} groupEntries={groupEntries} onClose={() => setRemoving(false)} />
      ) : null}
    </li>
  );
}

/**
 * Las cuotas por número, de a uno, con «anterior / siguiente»:
 * - Esta semana (lo que se ve al abrir): cuántos ya pagaron y quiénes faltan.
 *   Al cerrarla (entregando el perfume de ese número, o con «Cerrar semana» si
 *   ya se entregó adelantado) se guarda quiénes pagaron y empieza la siguiente.
 * - Un número ya cerrado: quiénes pagaron esa semana (se puede corregir).
 * - Un número que viene: quiénes ya pagaron esa semana por adelantado.
 * - Un número que se quitó después de cobrar sus cuotas: lo que se cobró.
 */
function WeekPayments({ entries, removedRounds, current, groupId, viewId, setViewId }) {
  const [isPending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const numbers = weekNumbers(entries, removedRounds);
  const fallback = current || numbers.filter((e) => e.round_recorded).at(-1) || numbers[0];
  const view = numbers.find((e) => e.id === viewId) || fallback;
  const index = numbers.indexOf(view);
  const prev = numbers[index - 1];
  const next = numbers[index + 1];
  const info = numberPayments(entries, view.id, removedRounds);
  const isCurrent = info.kind === 'current';

  const paidCount = info.paid.length + info.removed.length;
  const total = entries.length + info.removed.length;
  const expected = total * PANDERO_CUOTA_AMOUNT;
  const collected = info.collected ?? info.paid.length * PANDERO_CUOTA_AMOUNT;
  const complete = info.missing.length === 0;
  const names = (list) => list.map((e) => e.customer_name).join(', ');
  const ahead = entries.filter((e) => Number(e.paid_ahead) > 1).length;
  const after = openNumbers(entries)[1];

  function closeWeek() {
    const ok = window.confirm(
      `¿Cerrar la semana del número ${current.position}?\n\nPagaron ${info.paid.length} de ${entries.length}. Se guarda quiénes pagaron${after ? ` y empieza la semana del número ${after.position} (${after.customer_name})` : ''}.`,
    );
    if (!ok) return;
    startTransition(async () => {
      const result = await closePanderoWeekAction(groupId);
      if (result?.error) alert(result.error);
    });
  }

  let title;
  let message;
  if (isCurrent) {
    title = `Cuotas de esta semana · número ${view.position} ${view.customer_name}`;
    message = complete
      ? view.fulfilled
        ? '¡Todos pagaron!'
        : '¡Todos pagaron! Ya puedes entregar el perfume de esta semana.'
      : `Faltan: ${names(info.missing)}`;
    if (ahead) message += ` · ${ahead} ${ahead === 1 ? 'tiene' : 'tienen'} cuotas adelantadas`;
  } else if (view.removed) {
    title = `Número ${view.position} · ${view.customer_name ? `${view.customer_name}, ` : ''}se quitó del pandero · le tocaba el ${formatDateOnly(view.turn_date)} (cerrado)`;
    message = complete ? 'Todos pagaron ese número.' : `No pagaron: ${names(info.missing)}`;
    if (info.removed.length) message += ` · También pagó: ${info.removed.join(', ')} (ya no está en el pandero)`;
  } else if (info.kind === 'closed') {
    title = `Número ${view.position} ${view.customer_name} · le tocó el ${formatDateOnly(view.turn_date)} (cerrado)`;
    message = complete ? 'Todos pagaron ese número.' : `No pagaron: ${names(info.missing)}`;
    if (info.removed.length) message += ` · También pagó: ${info.removed.join(', ')} (ya no está en el pandero)`;
  } else {
    title = `Número ${view.position} ${view.customer_name} · le toca el ${formatDateOnly(view.turn_date)}`;
    message =
      info.paid.length === 0
        ? 'Nadie pagó este número por adelantado todavía.'
        : complete
          ? 'Todos ya pagaron este número por adelantado.'
          : `Ya pagaron por adelantado: ${names(info.paid)} · Faltan: ${names(info.missing)}`;
  }

  return (
    <div className={`pandero-week is-${info.kind}${complete ? ' is-complete' : ''}`}>
      <div className="pandero-week-nav">
        <button
          type="button"
          className="pandero-week-step"
          onClick={() => setViewId(prev.id)}
          disabled={!prev}
          aria-label="Número anterior"
        >
          ‹{prev ? ` Número ${prev.position}` : ''}
        </button>
        {!isCurrent && current ? (
          <button type="button" className="pandero-week-today" onClick={() => setViewId(null)}>
            Volver a esta semana (número {current.position})
          </button>
        ) : null}
        <button
          type="button"
          className="pandero-week-step"
          onClick={() => setViewId(next.id)}
          disabled={!next}
          aria-label="Número siguiente"
        >
          {next ? `Número ${next.position} ` : ''}›
        </button>
      </div>
      <div className="pandero-week-head">
        <strong>{title}</strong>
        <span>
          {info.kind === 'upcoming' ? 'Ya pagaron' : 'Pagaron'}{' '}
          <b>
            {paidCount} de {total}
          </b>{' '}
          · S/ {collected} de S/ {expected}
        </span>
      </div>
      <div className="pandero-progress" aria-hidden="true">
        <span style={{ width: `${total ? (paidCount / total) * 100 : 0}%` }} />
      </div>
      <p>{message}</p>
      {info.kind === 'closed' && !view.removed ? (
        <div className="pandero-week-close">
          <p>Si anotaste mal quién pagó ese número, corrígelo aquí.</p>
          <button type="button" className="btn-secondary" onClick={() => setEditing(true)}>
            Corregir pagos
          </button>
        </div>
      ) : null}
      {isCurrent && view.fulfilled ? (
        <div className="pandero-week-close">
          <p>
            A {view.customer_name} ya se le entregó su perfume adelantado. Cuando cobres las cuotas de esta semana,
            ciérrala para pasar al número siguiente.
          </p>
          <button type="button" className="btn-primary" onClick={closeWeek} disabled={isPending}>
            {isPending ? 'Cerrando…' : `Cerrar semana del número ${view.position}`}
          </button>
        </div>
      ) : null}
      {editing ? (
        <PanderoRoundPaymentsModal entry={view} groupEntries={entries} onClose={() => setEditing(false)} />
      ) : null}
    </div>
  );
}

export default function PanderoGroupCard({ group, perfumes, today, pendingByPerfume }) {
  const [isPending, startTransition] = useTransition();
  const entries = group.entries;
  // Números por cerrar (en orden; el primero es el de esta semana) y ya cerrados.
  const open = openNumbers(entries);
  const closed = entries.filter((e) => e.round_recorded);
  const current = open[0];
  const delivered = entries.filter((e) => e.fulfilled);
  const deliveredEarly = open.filter((e) => e.fulfilled).length;
  const percent = entries.length ? Math.round((delivered.length / entries.length) * 100) : 0;
  const nextPosition = Math.max(0, ...entries.map((e) => e.position)) + 1;
  const removedRounds = group.removed_rounds || [];
  // Número que se mira con «anterior / siguiente» (null = esta semana; sigue a
  // la semana en curso cuando se cierra). Si no es esta semana, la cuota de
  // cada fila muestra ese número.
  const [viewId, setViewId] = useState(null);
  const viewed = viewId != null ? numberPayments(entries, viewId, removedRounds) : null;
  const weekView = viewed && viewed.kind !== 'current' ? viewed : null;

  function handleDeleteGroup() {
    if (!confirm(`¿Eliminar el pandero "${group.name}" y toda su lista?`)) return;
    startTransition(async () => {
      await deletePanderoGroupAction(group.id);
    });
  }

  const rowProps = (entry) => ({
    entry,
    perfumes,
    groupEntries: entries,
    today,
    pendingByPerfume,
    weekView,
  });

  return (
    <div className="pandero-card">
      <div className="pandero-card-head">
        <div className="dist-head">
          <h2>{group.name}</h2>
          <span>
            Empieza el {formatDateOnly(group.start_date)} · cada {group.interval_days} día
            {group.interval_days === 1 ? '' : 's'}
          </span>
        </div>
        <div className="pandero-progress" aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </div>
        <div className="pandero-progress-meta">
          <span>
            {delivered.length} de {entries.length} entregados
            {deliveredEarly ? ` (${deliveredEarly} adelantado${deliveredEarly === 1 ? '' : 's'})` : ''}
          </span>
          <span>
            {current
              ? `Esta semana: número ${current.position} ${current.customer_name} · ${relativeDay(isoDay(current.turn_date), today).toLowerCase()}`
              : entries.length
                ? '¡Pandero completo!'
                : 'Sin participantes'}
          </span>
        </div>
      </div>

      {entries.length ? (
        <WeekPayments
          entries={entries}
          removedRounds={removedRounds}
          current={current}
          groupId={group.id}
          viewId={viewId}
          setViewId={setViewId}
        />
      ) : null}

      {open.length ? (
        <ul className="pandero-rows">
          {open.map((entry) => (
            <EntryRow key={entry.id} {...rowProps(entry)} />
          ))}
        </ul>
      ) : null}

      {closed.length ? (
        <details className="pandero-delivered" open={open.length === 0}>
          <summary>Ya entregados ({closed.length})</summary>
          <ul className="pandero-rows">
            {[...closed].sort((a, b) => b.position - a.position).map((entry) => (
              <EntryRow key={entry.id} {...rowProps(entry)} />
            ))}
          </ul>
        </details>
      ) : null}

      <AddEntryForm groupId={group.id} perfumes={perfumes} nextPosition={nextPosition} />

      <div className="pandero-card-foot">
        <button type="button" className="btn-link-danger" onClick={handleDeleteGroup} disabled={isPending}>
          Eliminar pandero
        </button>
      </div>
    </div>
  );
}

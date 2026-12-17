import {
  getPool,
  ensureSchema,
  getCashFlow,
  getEnvelopes,
  listPriceComparison,
  getDistributionConfig,
  getCommissionPercent,
  getPricingPlan,
  listDebts,
  listGoals,
  listMonthlyGoals,
} from './db';
import { bestWholesaleOption } from './supplier-pricing';
import { buildCashPlan } from './cash-plan.mjs';
import { chartMonths, comparisonDays, finance, monthlySeries, rankProducts, shiftDay, sumDays } from './dashboard.mjs';
import { expenseCategoryLabel } from './expense-categories';
import { GOAL_METRICS, MONTHLY_METRICS, goalProgress, lastMonths, monthProgress, suggestTarget } from './goals.mjs';
import { daysBetween, monthsToReach } from './loans.mjs';
import { sellOutForecast } from './distribucion.mjs';
import { ORDER_STATUSES, PAYMENT_METHODS } from './store-config';
import {
  CATEGORY_LABELS,
  GRANULARITIES,
  bucketKeys,
  groupBy,
  groupCustomers,
  groupProducts,
  summarize,
  trend,
} from './sales-report.mjs';
import { buildComparison } from './sales-compare.mjs';

// ---------- Rango de fechas (hora de Lima, UTC-5 sin horario de verano) ----------

const LIMA_OFFSET_MS = 5 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

export const REPORT_PRESETS = {
  hoy: 'Hoy',
  semana: 'Esta semana',
  mes: 'Este mes',
  'mes-pasado': 'Mes anterior',
  '3-meses': 'Últimos 3 meses',
  '6-meses': 'Últimos 6 meses',
  anio: 'Este año',
  'anio-pasado': 'Año anterior',
  todo: 'Todo',
};

/** Medianoche de Lima de ese día, como instante UTC. Acepta meses/días fuera de rango. */
function limaMidnight(year, month, day) {
  return new Date(Date.UTC(year, month, day) + LIMA_OFFSET_MS);
}

function limaParts(date) {
  const lima = new Date(date.getTime() - LIMA_OFFSET_MS);
  return { y: lima.getUTCFullYear(), m: lima.getUTCMonth(), d: lima.getUTCDate() };
}

/** "2026-09-30" → { y, m, d } o null si no es una fecha válida. */
function parseDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const check = new Date(Date.UTC(y, m, d));
  if (check.getUTCMonth() !== m || check.getUTCDate() !== d) return null;
  return { y, m, d };
}

export function toDayString(date) {
  const { y, m, d } = limaParts(date);
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Convierte los parámetros de la URL en un rango { start, end } (end exclusivo).
 * `desde`/`hasta` (YYYY-MM-DD) tienen prioridad sobre el preset.
 */
export function resolveReportRange({ periodo, desde, hasta } = {}) {
  const from = parseDay(desde);
  const to = parseDay(hasta);
  if (from || to) {
    let start = from ? limaMidnight(from.y, from.m, from.d) : null;
    let end = to ? limaMidnight(to.y, to.m, to.d + 1) : null;
    if (start && end && start >= end) [start, end] = [limaMidnight(to.y, to.m, to.d), limaMidnight(from.y, from.m, from.d + 1)];
    return { preset: 'custom', start, end };
  }

  const { y, m, d } = limaParts(new Date());
  const preset = REPORT_PRESETS[periodo] ? periodo : 'mes';
  const monday = d - ((new Date(Date.UTC(y, m, d)).getUTCDay() + 6) % 7);
  const ranges = {
    hoy: [limaMidnight(y, m, d), limaMidnight(y, m, d + 1)],
    semana: [limaMidnight(y, m, monday), limaMidnight(y, m, monday + 7)],
    mes: [limaMidnight(y, m, 1), limaMidnight(y, m + 1, 1)],
    'mes-pasado': [limaMidnight(y, m - 1, 1), limaMidnight(y, m, 1)],
    '3-meses': [limaMidnight(y, m - 2, 1), limaMidnight(y, m + 1, 1)],
    '6-meses': [limaMidnight(y, m - 5, 1), limaMidnight(y, m + 1, 1)],
    anio: [limaMidnight(y, 0, 1), limaMidnight(y + 1, 0, 1)],
    'anio-pasado': [limaMidnight(y - 1, 0, 1), limaMidnight(y, 0, 1)],
    todo: [null, null],
  };
  const [start, end] = ranges[preset];
  return { preset, start, end };
}

/**
 * El período con el que se compara: ayer, la semana/mes/año anterior o, si es
 * un rango propio, los mismos días justo antes. null si el rango es "Todo".
 */
export function previousRange(range) {
  if (!range.start || !range.end) return null;
  const { y, m, d } = limaParts(range.start);
  const presets = {
    hoy: ['ayer', [limaMidnight(y, m, d - 1), range.start]],
    semana: ['la semana anterior', [limaMidnight(y, m, d - 7), range.start]],
    mes: ['el mes anterior', [limaMidnight(y, m - 1, 1), range.start]],
    'mes-pasado': ['el mes anterior', [limaMidnight(y, m - 1, 1), range.start]],
    '3-meses': ['los 3 meses anteriores', [limaMidnight(y, m - 3, 1), range.start]],
    '6-meses': ['los 6 meses anteriores', [limaMidnight(y, m - 6, 1), range.start]],
    anio: ['el año anterior', [limaMidnight(y - 1, 0, 1), range.start]],
    'anio-pasado': ['el año anterior', [limaMidnight(y - 1, 0, 1), range.start]],
  };
  const [label, [start, end]] = presets[range.preset] || [
    'el período anterior',
    [new Date(range.start.getTime() - (range.end - range.start)), range.start],
  ];
  return { preset: 'custom', start, end, label };
}

/** Día a día si el rango es corto; mes a mes si es largo o abierto. */
function granularityFor({ start, end }) {
  if (start && end && end - start <= 62 * DAY_MS) return 'day';
  return 'month';
}

// Filtro de fecha reutilizable: $1 = inicio (o null), $2 = fin (o null).
function inRange(column) {
  return `($1::timestamptz IS NULL OR ${column} >= $1) AND ($2::timestamptz IS NULL OR ${column} < $2)`;
}

// Costo promedio de compra por perfume (incluye flete), igual que en el Resumen.
const AVG_COST = `
  SELECT perfume_id, SUM(quantity * unit_cost + freight_cost) / NULLIF(SUM(quantity), 0) AS avg_cost
  FROM purchases WHERE NOT not_received GROUP BY perfume_id`;

// Cada sol que entró o salió, con fecha. Es la misma regla del flujo de caja:
// pandero cuenta por cuotas (no por la venta al entregar) y los abonos solo de
// ventas a crédito.
// Cada fila trae `src` y `ref` (tabla e id de origen) para poder borrarla
// desde la Caja cuando se registró por error.
const BOLSILLO = `CASE WHEN paid_with = 'capital' THEN ' · de tu bolsillo' ELSE '' END`;
const LEDGER = `
  SELECT s.created_at AS t, 'in' AS kind, 'Venta al contado' AS category,
         f.name || COALESCE(' · ' || NULLIF(s.customer_name, ''), '') AS detail,
         s.quantity * s.unit_price AS amount, 'venta' AS src, s.id AS ref
  FROM sales s JOIN perfumes f ON f.id = s.perfume_id
  WHERE s.payment_type = 'contado'
  UNION ALL
  SELECT cp.paid_at, 'in', 'Abono de crédito',
         f.name || COALESCE(' · ' || NULLIF(s.customer_name, ''), ''), cp.amount, 'abono', cp.id
  FROM credit_payments cp JOIN sales s ON s.id = cp.sale_id JOIN perfumes f ON f.id = s.perfume_id
  WHERE s.payment_type = 'credito'
  UNION ALL
  SELECT MIN(rp.created_at), 'in', 'Cuotas de pandero',
         g.name || ' · número ' || COALESCE(COALESCE(e.position, rp.round_position)::text, '?')
           || CASE WHEN e.id IS NULL AND rp.round_position IS NOT NULL THEN ' (quitado)' ELSE '' END
           || ' (' || COUNT(*) || ' cuotas)',
         SUM(rp.amount), 'pandero', MIN(rp.id)
  FROM pandero_round_payments rp
  JOIN pandero_groups g ON g.id = rp.group_id
  LEFT JOIN pandero_entries e ON e.id = rp.round_entry_id
  GROUP BY rp.group_id, rp.round_entry_id, rp.round_position, g.name, e.id, e.position
  UNION ALL
  SELECT p.created_at, 'out', 'Compra de mercadería',
         f.name || ' × ' || p.quantity || CASE WHEN p.paid_with = 'capital' THEN ' · de tu bolsillo' ELSE '' END
           || CASE WHEN p.not_received THEN ' · no llegó (pérdida)' ELSE '' END
           || CASE WHEN p.in_transit THEN ' · en camino' ELSE '' END,
         p.quantity * p.unit_cost + p.freight_cost, 'compra', p.id
  FROM purchases p JOIN perfumes f ON f.id = p.perfume_id
  UNION ALL
  SELECT created_at, 'out', 'Gasto · ' || CASE category
           WHEN 'materiales' THEN 'Materiales y empaque' WHEN 'fletes' THEN 'Fletes y envíos'
           WHEN 'publicidad' THEN 'Publicidad' WHEN 'movilidad' THEN 'Movilidad y delivery'
           WHEN 'servicios' THEN 'Servicios' WHEN 'local' THEN 'Local' ELSE 'Otros' END,
         description || ${BOLSILLO}, amount, 'gasto', id
  FROM expenses
  UNION ALL
  SELECT co.created_at, 'out', 'Pago a la vendedora',
         'Comisión · ' || COALESCE(NULLIF(s.sold_by_name, ''), 'Vendedora') || ' · ' || f.name, co.amount, 'comision', co.id
  FROM commission_payouts co JOIN sales s ON s.id = co.sale_id JOIN perfumes f ON f.id = s.perfume_id
  UNION ALL
  SELECT occurred_at, 'out', 'Saqué para mí · ' || CASE purpose
           WHEN 'personal' THEN 'Gasto personal' WHEN 'ahorro' THEN 'Ahorro' WHEN 'otro' THEN 'Otro' ELSE 'Mi sueldo' END,
         COALESCE(NULLIF(note, ''), 'Sin nota'), amount, 'retiro', id
  FROM cash_movements WHERE kind = 'retiro'
  UNION ALL
  SELECT p.paid_at, 'out', 'Pago de deuda',
         d.creditor || COALESCE(' · ' || NULLIF(p.note, ''), '') || CASE WHEN p.paid_with = 'capital' THEN ' · de tu bolsillo' ELSE '' END,
         p.amount, 'deuda', p.id
  FROM debt_payments p JOIN debts d ON d.id = p.debt_id
  UNION ALL
  SELECT occurred_at, 'out', 'Salida anotada en el Reparto · ' || CASE category
           WHEN 'impuestos' THEN 'Impuestos' WHEN 'ganancia' THEN 'Ahorro de ganancia'
           WHEN 'deuda' THEN 'Pago de deuda' ELSE category END,
         COALESCE(NULLIF(note, ''), 'Sin nota'), amount, 'reparto', id
  FROM pf_outflows
  UNION ALL
  SELECT occurred_at, 'out', CASE envelope WHEN 'impuestos' THEN 'Pagué impuestos' ELSE 'Usé la reserva' END,
         COALESCE(NULLIF(note, ''), 'Sin nota'), amount, 'sobre', id
  FROM envelope_movements WHERE to_envelope IS NULL`;

// Dinero tuyo que entró a la caja ("Puse dinero"). No es venta: solo se
// incluye en la lista de la Caja, no en los ingresos de los reportes.
const LEDGER_CAPITAL = `
  SELECT occurred_at AS t, 'capital' AS kind, 'Puse dinero · ' || CASE purpose
           WHEN 'mercaderia' THEN 'Para comprar mercadería' WHEN 'gastos' THEN 'Para pagar gastos'
           WHEN 'deuda' THEN 'Para pagar una deuda' WHEN 'caja' THEN 'Para tener dinero en caja' ELSE 'Otro' END AS category,
         COALESCE(NULLIF(note, ''), 'Sin nota') AS detail, amount, 'aporte' AS src, id AS ref
  FROM cash_movements WHERE kind = 'aporte'`;

const money = (value) => Math.round(Number(value || 0) * 100) / 100;

// ---------- General: ingresos, salidas y evolución ----------

export async function getOverviewReport(range) {
  await ensureSchema();
  const pool = getPool();
  const params = [range.start, range.end];
  const granularity = granularityFor(range);
  const format = granularity === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM';

  const [flow, trend, losses] = await Promise.all([
    getCashFlow({ start: range.start, end: range.end }),
    pool.query(
      `SELECT to_char(t AT TIME ZONE 'America/Lima', $3) AS bucket,
              COALESCE(SUM(amount) FILTER (WHERE kind = 'in'), 0) AS income,
              COALESCE(SUM(amount) FILTER (WHERE kind = 'out'), 0) AS outflow
       FROM (${LEDGER}) m
       WHERE ${inRange('t')}
       GROUP BY 1 ORDER BY 1`,
      [...params, format],
    ),
    pool.query(
      `SELECT COALESCE(SUM(quantity * unit_cost), 0) AS total, COALESCE(SUM(quantity), 0)::int AS units
       FROM stock_losses WHERE ${inRange('occurred_at')}`,
      params,
    ),
  ]);

  const outflow =
    flow.purchases + flow.expenses + flow.commissionsPaid + flow.withdrawals + flow.debtPayments + flow.pfOutflows;
  return {
    granularity,
    buckets: fillBuckets(trend.rows, range, granularity),
    income: money(flow.incomeTotal),
    outflow: money(outflow),
    result: money(flow.incomeTotal - outflow),
    capitalIn: money(flow.capitalIn),
    // `type`: grupo de movimientos (lib/ledger-types.js) para ver el detalle de cada fila.
    incomeBySource: [
      { type: 'venta', label: 'Ventas al contado', value: money(flow.contado) },
      { type: 'abono', label: 'Abonos de crédito', value: money(flow.creditPayments) },
      { type: 'pandero', label: 'Cuotas de pandero', value: money(flow.panderoClosed + flow.panderoThisWeek) },
    ],
    outflowByType: [
      { type: 'compra', label: 'Compras de mercadería', value: money(flow.purchases), capital: money(flow.purchasesCapital) },
      { type: 'gasto', label: 'Gastos', value: money(flow.expenses), capital: money(flow.expensesCapital) },
      { type: 'comision', label: 'Comisiones pagadas', value: money(flow.commissionsPaid) },
      { type: 'retiro', label: 'Retiros (mi sueldo)', value: money(flow.withdrawals) },
      { type: 'deuda', label: 'Pago de deudas', value: money(flow.debtPayments), capital: money(flow.debtPaymentsCapital) },
      { type: 'otras', label: 'Impuestos, reserva y otras', value: money(flow.pfOutflows) },
    ],
    losses: { total: money(losses.rows[0].total), units: losses.rows[0].units },
  };
}

/** Completa con ceros los días/meses sin movimiento para que el eje sea continuo. */
function fillBuckets(rows, range, granularity) {
  const byKey = new Map(rows.map((r) => [r.bucket, r]));
  const keys = [];
  if (granularity === 'day') {
    // No se dibujan los días que todavía no llegan (ej. "Este mes").
    const today = limaParts(new Date());
    const stop = Math.min(range.end.getTime(), limaMidnight(today.y, today.m, today.d + 1).getTime());
    for (let t = range.start.getTime(); t < stop; t += DAY_MS) keys.push(toDayString(new Date(t)));
  } else {
    const first = range.start ? toDayString(range.start).slice(0, 7) : rows[0]?.bucket;
    const lastDate = range.end ? new Date(range.end.getTime() - 1) : new Date();
    const last = range.end ? toDayString(lastDate).slice(0, 7) : rows.at(-1)?.bucket || toDayString(lastDate).slice(0, 7);
    if (first) {
      let [y, m] = first.split('-').map(Number);
      const [ly, lm] = (last > first ? last : first).split('-').map(Number);
      while (y < ly || (y === ly && m <= lm)) {
        keys.push(`${y}-${String(m).padStart(2, '0')}`);
        m += 1;
        if (m > 12) [y, m] = [y + 1, 1];
      }
    }
  }
  return keys.map((key) => ({
    key,
    income: money(byKey.get(key)?.income),
    outflow: money(byKey.get(key)?.outflow),
  }));
}

// ---------- Ventas ----------

const SELLER_LABEL = `CASE WHEN s.sold_by_name LIKE 'Tienda web%' THEN 'Tienda web'
  ELSE COALESCE(NULLIF(s.sold_by_name, ''), CASE WHEN s.sold_by_role = 'admin' THEN 'Admin' ELSE 'Vendedora' END) END`;

export const SALES_FILTERS = ['categoria', 'producto', 'cliente', 'pago', 'metodo', 'estado'];

/** Lee los filtros de la URL y deja solo valores válidos. */
export function parseSalesFilters(params = {}) {
  const pick = (value, allowed) => (allowed.includes(value) ? value : '');
  return {
    categoria: pick(params.categoria, Object.keys(CATEGORY_LABELS)),
    producto: /^\d+$/.test(String(params.producto || '')) ? String(params.producto) : '',
    cliente: String(params.cliente || '').trim().slice(0, 80),
    pago: pick(params.pago, ['contado', 'credito', 'pandero']),
    metodo: pick(params.metodo, ['directa', ...Object.keys(PAYMENT_METHODS)]),
    estado: pick(params.estado, Object.keys(ORDER_STATUSES)),
  };
}

// Costo real de una venta: el guardado al venderla (sale_breakdowns) o, si no
// tiene, el del decant o el costo promedio de compra. NULL si no hay compra.
// Necesita los alias s (sales), b (sale_breakdowns) y pc (AVG_COST).
const SALE_COST = `CASE WHEN b.sale_id IS NOT NULL AND NOT b.cost_unknown THEN b.cost
              WHEN s.decant_unit_cost IS NOT NULL THEN s.quantity * s.decant_unit_cost
              WHEN pc.avg_cost IS NOT NULL THEN s.quantity * pc.avg_cost END`;

// Cada venta con su costo real. Un pedido web trae su método y estado.
const SALE_ROWS = `
  SELECT s.id, s.created_at, s.perfume_id, f.name, f.image_url AS image, f.category, s.quantity, s.decant_ml,
         s.quantity * s.unit_price AS revenue,
         ${SALE_COST} AS cost,
         COALESCE(s.commission_amount, 0) AS commission,
         COALESCE(s.logistics_cost, 0) AS logistics, COALESCE(s.other_costs, 0) AS other_costs,
         NULLIF(TRIM(s.customer_name), '') AS customer, s.payment_type,
         o.payment_method AS web_method, o.status AS web_status, o.code AS order_code,
         ${SELLER_LABEL} AS seller
  FROM sales s
  JOIN perfumes f ON f.id = s.perfume_id
  LEFT JOIN sale_breakdowns b ON b.sale_id = s.id
  LEFT JOIN (${AVG_COST}) pc ON pc.perfume_id = s.perfume_id
  LEFT JOIN LATERAL (SELECT payment_method, status, code FROM web_orders WHERE s.id = ANY(sale_ids) LIMIT 1) o ON true
  WHERE ${inRange('s.created_at')}
    AND ($3::text IS NULL OR f.category = $3)
    AND ($4::int IS NULL OR f.id = $4)
    AND ($5::text IS NULL OR s.customer_name ILIKE '%' || $5 || '%')
    AND ($6::text IS NULL OR s.payment_type = $6)
    AND ($7::text IS NULL OR ($7 = 'directa' AND o.code IS NULL) OR o.payment_method = $7)
    AND ($8::text IS NULL OR o.status = $8)
  ORDER BY s.created_at`;

async function saleRows(range, filters) {
  const { rows } = await getPool().query(SALE_ROWS, [
    range.start,
    range.end,
    filters.categoria || null,
    filters.producto ? Number(filters.producto) : null,
    filters.cliente || null,
    filters.pago || null,
    filters.metodo || null,
    filters.estado || null,
  ]);
  return rows.map((r) => ({ ...r, cost: r.cost == null ? null : Number(r.cost) }));
}

/**
 * Comparativo de ventas: hoy, esta semana y este mes contra el anterior a la
 * misma altura, y la evolución de los últimos 6 meses, 8 semanas y 14 días.
 * Lee las ventas desde el inicio de hace 5 meses (alcanza para todo) y deja
 * fuera las de pedidos web cancelados.
 */
export async function getSalesComparison(now = new Date()) {
  await ensureSchema();
  const { y, m } = limaParts(now);
  const range = { start: limaMidnight(y, m - 5, 1), end: new Date(now.getTime() + 60 * 1000) };
  const rows = await saleRows(range, parseSalesFilters());
  return buildComparison(
    rows.filter((r) => r.web_status !== 'cancelado'),
    now,
  );
}

/** Etiqueta del método de pago: el del pedido web, o la forma de pago si fue venta directa. */
function paymentMethodLabel(r) {
  if (r.web_method) return `Web · ${PAYMENT_METHODS[r.web_method] || r.web_method}`;
  return `Venta directa · ${{ contado: 'Contado', credito: 'Crédito', pandero: 'Pandero' }[r.payment_type] || r.payment_type}`;
}

/**
 * Reporte de Ventas: totales con comparación al período anterior, evolución,
 * rankings, rentabilidad, categorías, métodos de pago, clientes y estados de
 * pedidos web. Todo sale de las ventas registradas (nada estimado).
 */
export async function getSalesReport(range, filters = parseSalesFilters(), granularityKey = '') {
  await ensureSchema();
  const pool = getPool();
  const prev = previousRange(range);
  const { y, m, d } = limaParts(new Date());
  const today = { preset: 'hoy', start: limaMidnight(y, m, d), end: limaMidnight(y, m, d + 1) };
  const yesterday = { start: limaMidnight(y, m, d - 1), end: today.start };

  const [rows, prevRows, todayRows, yesterdayRows, firsts, orders, options] = await Promise.all([
    saleRows(range, filters),
    prev ? saleRows(prev, filters) : Promise.resolve(null),
    saleRows(today, filters),
    saleRows(yesterday, filters),
    pool.query(
      `SELECT lower(regexp_replace(trim(customer_name), '\\s+', ' ', 'g')) AS key, MIN(created_at) AS first
       FROM sales WHERE NULLIF(TRIM(customer_name), '') IS NOT NULL GROUP BY 1`,
    ),
    pool.query(
      `SELECT status, COUNT(*)::int AS count, COALESCE(SUM(total), 0) AS total
       FROM web_orders
       WHERE ${inRange('created_at')}
         AND ($3::text IS NULL OR status = $3)
         AND ($4::text IS NULL OR payment_method = $4)
       GROUP BY status`,
      [range.start, range.end, filters.estado || null, filters.metodo && filters.metodo !== 'directa' ? filters.metodo : null],
    ),
    pool.query(
      `SELECT (SELECT COALESCE(json_agg(json_build_object('id', id, 'name', name) ORDER BY name), '[]')
               FROM perfumes) AS products,
              (SELECT COALESCE(json_agg(name ORDER BY name), '[]')
               FROM (SELECT DISTINCT TRIM(customer_name) AS name FROM sales
                     WHERE NULLIF(TRIM(customer_name), '') IS NOT NULL) c) AS customers`,
    ),
  ]);

  const granularity = GRANULARITIES[granularityKey]
    ? granularityKey
    : granularityFor(range) === 'day'
      ? 'dia'
      : 'mes';
  const start = range.start || rows[0]?.created_at || null;
  const totals = summarize(rows);
  const previous = prevRows ? summarize(prevRows) : null;
  const statusByKey = new Map(orders.rows.map((o) => [o.status, o]));

  return {
    totals,
    previous,
    previousLabel: prev?.label || null,
    today: summarize(todayRows),
    yesterday: summarize(yesterdayRows),
    granularity,
    trend: trend(rows, bucketKeys(start, range.end, granularity), granularity),
    products: groupProducts(rows),
    categories: groupBy(rows, (r) => CATEGORY_LABELS[r.category] || r.category || 'Sin categoría'),
    methods: groupBy(rows, paymentMethodLabel),
    channels: groupBy(rows, (r) => (r.order_code || String(r.seller).startsWith('Tienda web') ? 'Tienda web' : 'Venta directa')),
    sellers: groupBy(rows, (r) => r.seller).map((s) => ({
      ...s,
      commission: money(rows.filter((r) => r.seller === s.label).reduce((sum, r) => sum + Number(r.commission), 0)),
    })),
    customers: groupCustomers(rows, new Map(firsts.rows.map((f) => [f.key, f.first])), range),
    orderStatuses: Object.entries(ORDER_STATUSES).map(([key, label]) => ({
      key,
      label,
      count: statusByKey.get(key)?.count || 0,
      total: money(statusByKey.get(key)?.total),
    })),
    options: { products: options.rows[0].products, customers: options.rows[0].customers },
  };
}

// ---------- Resumen: panel financiero (lib/dashboard.mjs) ----------

// Ventas válidas: no cuentan las de pedidos web que se registraron como venta
// y después se cancelaron.
const VALID_SALE = `NOT EXISTS (SELECT 1 FROM web_orders o WHERE s.id = ANY(o.sale_ids) AND o.status = 'cancelado')`;
const LIMA_DAY = (column) => `to_char(${column} AT TIME ZONE 'America/Lima', 'YYYY-MM-DD')`;

/**
 * Panel financiero del período: ventas, gastos, ganancia neta y margen, con la
 * comparación al período anterior equivalente, la evolución por mes y los
 * productos más vendidos y más rentables. Todo se agrupa en la base de datos:
 * totales por día (para el período, el anterior y el gráfico) y por producto.
 */
export async function getDashboardReport(range) {
  await ensureSchema();
  const pool = getPool();
  const today = toDayString(new Date());
  const tomorrow = shiftDay(today, { days: 1 });
  const start = range.start ? toDayString(range.start) : null;
  const end = range.end ? toDayString(range.end) : null;
  const compare = comparisonDays({ preset: range.preset, start, end, today });
  const months = start ? chartMonths({ start, end, today }) : null;
  // Desde lo más antiguo que se necesita: el gráfico o el período anterior.
  const from = start ? [`${months[0].key}-01`, compare.start].sort()[0] : null;
  const span = [from ? limaMidnight(...ymd(from)) : null, limaMidnight(...ymd(tomorrow))];

  const [sales, expenses, losses, products, cancelled, purchases] = await Promise.all([
    pool.query(
      `SELECT ${LIMA_DAY('s.created_at')} AS day,
              SUM(s.quantity * s.unit_price) AS revenue,
              SUM(${SALE_COST}) AS cost,
              COUNT(*) FILTER (WHERE (${SALE_COST}) IS NULL)::int AS without_cost,
              SUM(COALESCE(s.commission_amount, 0)) AS commission,
              SUM(COALESCE(s.logistics_cost, 0) + COALESCE(s.other_costs, 0)) AS sale_costs,
              SUM(COALESCE(b.tax, 0)) AS tax,
              SUM(s.quantity)::int AS units,
              COALESCE(SUM(s.quantity) FILTER (WHERE s.decant_ml IS NULL), 0)::int AS bottles,
              COUNT(*)::int AS sales
       FROM sales s
       LEFT JOIN sale_breakdowns b ON b.sale_id = s.id
       LEFT JOIN (${AVG_COST}) pc ON pc.perfume_id = s.perfume_id
       WHERE ${inRange('s.created_at')} AND ${VALID_SALE}
       GROUP BY 1`,
      span,
    ),
    // Gastos generales: los gastos de una venta (envío, comisión de la
    // boutique) ya van en el costo de esa venta.
    pool.query(
      `SELECT ${LIMA_DAY('created_at')} AS day, COALESCE(category, 'otros') AS category, SUM(amount) AS amount
       FROM expenses WHERE sale_id IS NULL AND ${inRange('created_at')}
       GROUP BY 1, 2`,
      span,
    ),
    // Pérdidas: mercadería rota o perdida y compras que nunca llegaron (como el Resumen).
    pool.query(
      `SELECT day, SUM(total) AS amount FROM (
         SELECT ${LIMA_DAY('occurred_at')} AS day, quantity * unit_cost AS total
         FROM stock_losses WHERE ${inRange('occurred_at')}
         UNION ALL
         SELECT ${LIMA_DAY('created_at')}, quantity * unit_cost + freight_cost
         FROM purchases WHERE not_received AND ${inRange('created_at')}
       ) l GROUP BY 1`,
      span,
    ),
    pool.query(
      `SELECT s.perfume_id, f.name, s.decant_ml, SUM(s.quantity)::int AS units,
              SUM(s.quantity * s.unit_price) AS revenue,
              COALESCE(SUM(${SALE_COST}), 0) AS cost,
              COUNT(*) FILTER (WHERE (${SALE_COST}) IS NULL)::int AS without_cost,
              SUM(COALESCE(s.commission_amount, 0) + COALESCE(s.logistics_cost, 0) + COALESCE(s.other_costs, 0)
                  + COALESCE(b.tax, 0)) AS sale_costs
       FROM sales s
       JOIN perfumes f ON f.id = s.perfume_id
       LEFT JOIN sale_breakdowns b ON b.sale_id = s.id
       LEFT JOIN (${AVG_COST}) pc ON pc.perfume_id = s.perfume_id
       WHERE ${inRange('s.created_at')} AND ${VALID_SALE}
       GROUP BY s.perfume_id, f.name, s.decant_ml`,
      [range.start, range.end],
    ),
    pool.query(
      `SELECT COUNT(*)::int AS count, COALESCE(SUM(s.quantity * s.unit_price), 0) AS total
       FROM sales s WHERE ${inRange('s.created_at')} AND NOT ${VALID_SALE}`,
      [range.start, range.end],
    ),
    // Compras de mercadería (también las «En camino»), como en el Flujo de caja.
    pool.query(
      `SELECT ${LIMA_DAY('created_at')} AS day, SUM(quantity * unit_cost + freight_cost) AS amount,
              SUM(quantity)::int AS units, COALESCE(SUM(quantity) FILTER (WHERE in_transit), 0)::int AS transit
       FROM purchases WHERE ${inRange('created_at')}
       GROUP BY 1`,
      span,
    ),
  ]);

  // Un registro por día con todo lo que pasó ese día.
  const byDay = new Map();
  const dayRow = (day) => {
    if (!byDay.has(day)) byDay.set(day, { day, general: 0, losses: 0 });
    return byDay.get(day);
  };
  for (const r of sales.rows) {
    Object.assign(dayRow(r.day), {
      revenue: r.revenue,
      cost: r.cost,
      commission: r.commission,
      saleCosts: r.sale_costs,
      tax: r.tax,
      units: r.units,
      bottles: r.bottles,
      sales: r.sales,
      withoutCost: r.without_cost,
    });
  }
  for (const r of expenses.rows) dayRow(r.day).general += Number(r.amount);
  for (const r of losses.rows) dayRow(r.day).losses += Number(r.amount);
  for (const r of purchases.rows) {
    Object.assign(dayRow(r.day), { purchases: r.amount, purchaseUnits: r.units, transitUnits: r.transit });
  }
  const days = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));

  const current = finance(sumDays(days, start, end));
  const previous = compare ? finance(sumDays(days, compare.start, compare.end)) : null;
  const chart = months || chartMonths({ start: null, end: null, today, firstDay: days[0]?.day, min: 1 });

  // Gastos del período por concepto (de mayor a menor).
  const categories = new Map();
  for (const r of expenses.rows) {
    if ((start && r.day < start) || (end && r.day >= end)) continue;
    categories.set(r.category, (categories.get(r.category) || 0) + Number(r.amount));
  }
  const expenseItems = [
    { key: 'comision', label: 'Comisiones de venta', value: current.commission },
    { key: 'venta', label: 'Envíos y otros costos de venta', value: current.saleCosts },
    { key: 'impuestos', label: 'Impuestos', value: current.tax },
    ...[...categories.entries()].map(([key, value]) => ({ key, label: expenseCategoryLabel(key), value: money(value) })),
    { key: 'perdidas', label: 'Pérdidas de mercadería', value: current.losses },
  ]
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value);

  return {
    current,
    previous,
    compare: compare
      ? {
          ...compare,
          label: compareLabel(compare),
          days: Math.round((Date.parse(compare.end) - Date.parse(compare.start)) / 86400000),
        }
      : null,
    months: monthlySeries(days, chart),
    ...rankProducts(
      products.rows.map((r) => ({
        perfumeId: r.perfume_id,
        name: r.name,
        decantMl: r.decant_ml,
        units: r.units,
        revenue: r.revenue,
        cost: r.cost,
        saleCosts: r.sale_costs,
        withoutCost: r.without_cost,
      })),
      current.revenue,
    ),
    expenseItems,
    cancelled: { count: cancelled.rows[0].count, total: money(cancelled.rows[0].total) },
  };
}

/** 'YYYY-MM-DD' → argumentos de limaMidnight. */
function ymd(day) {
  const [y, m, d] = day.split('-').map(Number);
  return [y, m - 1, d];
}

const compareMonthFmt = new Intl.DateTimeFormat('es-PE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const compareDayFmt = new Intl.DateTimeFormat('es-PE', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** "octubre 2026", "jun – ago 2026", "2025" o "1 – 3 oct": el período con el que se compara. */
function compareLabel({ start, end }) {
  const date = (day) => new Date(`${day}T12:00:00Z`);
  const lastDay = shiftDay(end, { days: -1 });
  const wholeMonths = start.endsWith('-01') && end.endsWith('-01');
  if (wholeMonths) {
    const months = monthKeyCount(start, end);
    if (months === 12 && start.endsWith('-01-01')) return start.slice(0, 4);
    if (months === 1) return compareMonthFmt.format(date(start));
    const short = (day) => date(day).toLocaleDateString('es-PE', { month: 'short', timeZone: 'UTC' }).replace('.', '');
    return `${short(start)} – ${short(lastDay)} ${lastDay.slice(0, 4)}`;
  }
  if (start === lastDay) return compareDayFmt.format(date(start)).replace('.', '');
  return `${compareDayFmt.format(date(start)).replace('.', '')} – ${compareDayFmt.format(date(lastDay)).replace('.', '')}`;
}

function monthKeyCount(start, end) {
  const [sy, sm] = start.split('-').map(Number);
  const [ey, em] = end.split('-').map(Number);
  return (ey - sy) * 12 + (em - sm);
}

// ---------- Movimientos (libro de caja) ----------

/**
 * Cada movimiento de dinero del rango, del más reciente al más antiguo. Con
 * `srcs`, solo esos tipos (ej. ['abono']): el detalle de una fila de Reportes.
 */
export async function getLedger(range, limit = 3000, { includeCapital = false, srcs = null } = {}) {
  await ensureSchema();
  const source = includeCapital ? `${LEDGER} UNION ALL ${LEDGER_CAPITAL}` : LEDGER;
  const { rows } = await getPool().query(
    `SELECT t, kind, category, detail, amount, src, ref FROM (${source}) m
     WHERE ${inRange('t')} AND ($3::text[] IS NULL OR src = ANY($3::text[]))
     ORDER BY t DESC LIMIT ${Number(limit)}`,
    [range.start, range.end, srcs],
  );
  return rows.map((r) => ({ ...r, amount: money(r.amount) }));
}

// ---------- Plan de caja (año por meses) ----------

// Los mismos movimientos del libro de caja (con "Puse dinero"), pero con la
// subcategoría que necesita el plan: categoría del gasto, del Reparto o el sobre.
const PLAN_MOVES = `
  SELECT t, kind, src, NULL::text AS sub, amount FROM (${LEDGER} UNION ALL ${LEDGER_CAPITAL}) m
  WHERE src NOT IN ('gasto', 'reparto', 'sobre')
  UNION ALL
  SELECT created_at, 'out', 'gasto', COALESCE(category, 'otros'), amount FROM expenses
  UNION ALL
  SELECT occurred_at, 'out', 'reparto', category, amount FROM pf_outflows
  UNION ALL
  SELECT occurred_at, 'out', 'sobre', envelope, amount FROM envelope_movements WHERE to_envelope IS NULL`;

/** Plan de caja del año (hora de Lima): saldo inicial, ingresos y egresos por mes. */
export async function getCashPlan(year) {
  await ensureSchema();
  const pool = getPool();
  const start = limaMidnight(year, 0, 1);
  const end = limaMidnight(year + 1, 0, 1);
  const [moves, opening, first] = await Promise.all([
    pool.query(
      `SELECT EXTRACT(MONTH FROM t AT TIME ZONE 'America/Lima')::int AS month, src, sub, SUM(amount) AS amount
       FROM (${PLAN_MOVES}) m WHERE t >= $1 AND t < $2 GROUP BY 1, 2, 3`,
      [start, end],
    ),
    pool.query(
      `SELECT COALESCE(SUM(CASE WHEN kind = 'out' THEN -amount ELSE amount END), 0) AS total
       FROM (${PLAN_MOVES}) m WHERE t < $1`,
      [start],
    ),
    pool.query(`SELECT MIN(t) AS t FROM (${PLAN_MOVES}) m`),
  ]);

  const today = limaParts(new Date());
  const lastMonth = year < today.y ? 12 : year === today.y ? today.m + 1 : 0;
  const firstYear = first.rows[0].t ? limaParts(new Date(first.rows[0].t)).y : today.y;
  return {
    year,
    years: Array.from({ length: today.y - firstYear + 1 }, (_, i) => firstYear + i),
    ...buildCashPlan({ rows: moves.rows, opening: opening.rows[0].total, lastMonth }),
  };
}

// ---------- Por cobrar (al día de hoy) ----------

export const AGE_BUCKETS = [
  { key: '0-30', label: 'Hasta 30 días', max: 30 },
  { key: '31-60', label: '31 a 60 días', max: 60 },
  { key: '61-90', label: '61 a 90 días', max: 90 },
  { key: '90+', label: 'Más de 90 días', max: Infinity },
];

export async function getReceivablesReport() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT s.id, s.customer_name, f.name AS perfume, s.payment_type, s.created_at,
           s.quantity * s.unit_price AS total, COALESCE(cp.paid, 0) AS paid
    FROM sales s
    JOIN perfumes f ON f.id = s.perfume_id
    LEFT JOIN (SELECT sale_id, SUM(amount) AS paid FROM credit_payments GROUP BY sale_id) cp ON cp.sale_id = s.id
    WHERE s.payment_type IN ('credito', 'pandero')
      AND s.quantity * s.unit_price - COALESCE(cp.paid, 0) > 0.005
    ORDER BY s.created_at ASC
  `);

  const now = Date.now();
  const ages = new Map(AGE_BUCKETS.map((b) => [b.key, { ...b, total: 0, count: 0 }]));
  const customers = new Map();
  for (const row of rows) {
    const balance = money(Number(row.total) - Number(row.paid));
    const days = Math.floor((now - new Date(row.created_at).getTime()) / DAY_MS);
    const bucket = AGE_BUCKETS.find((b) => days <= b.max);
    const age = ages.get(bucket.key);
    age.total = money(age.total + balance);
    age.count += 1;

    const name = (row.customer_name || 'Sin nombre').trim();
    const key = name.toLowerCase();
    const c = customers.get(key) || { name, balance: 0, sales: 0, oldestDays: 0, items: [] };
    c.balance = money(c.balance + balance);
    c.sales += 1;
    c.oldestDays = Math.max(c.oldestDays, days);
    c.items.push(row.perfume);
    customers.set(key, c);
  }

  const list = [...customers.values()].sort((a, b) => b.balance - a.balance);
  return {
    total: money(list.reduce((sum, c) => sum + c.balance, 0)),
    customers: list,
    ages: [...ages.values()],
  };
}

// ---------- Inventario (al día de hoy) ----------

const DORMANT_DAYS = 60;

// Estado de cada perfume con stock, según cuándo se vendió y cuándo llegó:
// - vende: tuvo ventas en los últimos 30 días.
// - nuevo: llegó (última compra) hace 30 días o menos y todavía no se vende.
// - lento: lleva entre 31 y 60 días sin moverse (sin venta ni compra).
// - parado: más de 60 días sin moverse: dinero dormido.
export const STOCK_STATUSES = {
  vende: 'Se vende',
  nuevo: 'Nuevo',
  lento: 'Lento',
  parado: 'Parado',
};

export async function getInventoryReport() {
  await ensureSchema();
  const [{ rows }, commissionPercent, config] = await Promise.all([
    getPool().query(`
      SELECT f.id, f.name, f.stock, f.price, f.image_url, pc.avg_cost, f.decant_ml, f.decant_cost_per_ml,
             ls.last_sale, COALESCE(ls.sold30, 0)::int AS sold30, COALESCE(ls.sold90, 0)::int AS sold90,
             pu.last_purchase, COALESCE(pu.purchases, 0)::int AS purchases,
             COALESCE(pu.transit, 0)::int AS transit, COALESCE(pu.transit_cost, 0) AS transit_cost,
             COALESCE(cm.units, 0)::int AS at_boutique
      FROM perfumes f
      LEFT JOIN (${AVG_COST}) pc ON pc.perfume_id = f.id
      LEFT JOIN (
        SELECT perfume_id, SUM(CASE kind WHEN 'entrega' THEN quantity ELSE -quantity END) AS units
        FROM consignment_moves GROUP BY perfume_id
      ) cm ON cm.perfume_id = f.id
      LEFT JOIN (
        SELECT perfume_id, MAX(created_at) AS last_sale,
               -- Frascos vendidos (los decants no cuentan como frascos).
               SUM(quantity) FILTER (WHERE decant_ml IS NULL AND created_at >= now() - interval '30 days') AS sold30,
               SUM(quantity) FILTER (WHERE decant_ml IS NULL AND created_at >= now() - interval '90 days') AS sold90
        FROM sales GROUP BY perfume_id
      ) ls ON ls.perfume_id = f.id
      LEFT JOIN (
        -- Llegada: cuando se marcó «Ya llegó» (las de antes llegaron el día de la compra).
        -- Lo que sigue en camino no cuenta como llegado, va aparte.
        SELECT perfume_id,
               MAX(COALESCE(arrived_at, created_at)) FILTER (WHERE NOT in_transit) AS last_purchase,
               COUNT(*) FILTER (WHERE NOT in_transit) AS purchases,
               SUM(quantity) FILTER (WHERE in_transit) AS transit,
               SUM(quantity * unit_cost + freight_cost) FILTER (WHERE in_transit) AS transit_cost
        FROM purchases WHERE NOT not_received GROUP BY perfume_id
      ) pu ON pu.perfume_id = f.id
      ORDER BY f.name
    `),
    getCommissionPercent(),
    getDistributionConfig(),
  ]);

  const now = Date.now();
  const daysSince = (date) => (date ? Math.max(0, Math.floor((now - new Date(date).getTime()) / DAY_MS)) : null);
  const feesShare = (Number(commissionPercent) + Number(config.taxPercent || 0)) / 100;

  let units = 0;
  let costValue = 0;
  let retailValue = 0;
  let withoutCost = 0;
  let decantValue = 0;
  let boutiqueValue = 0;
  let transitValue = 0;
  let transitUnits = 0;
  const items = [];
  const restock = [];
  const outIdle = [];
  const neverBought = [];

  for (const p of rows) {
    // Frascos abiertos para decants: sus ml siguen siendo mercadería (al costo).
    if (Number(p.decant_ml) > 0 && p.decant_cost_per_ml != null) {
      decantValue += Number(p.decant_ml) * Number(p.decant_cost_per_ml);
    }
    // Lo que está en la boutique a consignación sigue siendo tuyo (al costo).
    if (p.at_boutique > 0 && p.avg_cost != null) {
      boutiqueValue += p.at_boutique * Number(p.avg_cost);
    }
    // Lo que ya pagaste y viene en camino sigue siendo tuyo (a lo que te costó).
    transitUnits += p.transit;
    transitValue += Number(p.transit_cost) || 0;
    const stock = Number(p.stock) || 0;
    const price = Number(p.price) || 0;
    const avg = p.avg_cost == null ? null : Number(p.avg_cost);
    const saleDays = daysSince(p.last_sale);
    const arrivedDays = daysSince(p.last_purchase);

    // Se vende y el stock (con lo que viene en camino) no alcanza para lo que se vende en un mes.
    if (price > 0 && p.sold90 > 0 && stock + p.transit < Math.max(p.sold30, 1)) {
      restock.push({ id: p.id, name: p.name, stock, transit: p.transit, sold30: p.sold30, sold90: p.sold90, saleDays });
    }

    if (stock > 0) {
      units += stock;
      retailValue += stock * price;
      if (avg == null) withoutCost += 1;
      else costValue += stock * avg;

      // Días sin moverse: desde la última venta o la última compra (lo más reciente).
      const idleDays = [saleDays, arrivedDays].filter((d) => d != null).reduce((min, d) => Math.min(min, d), Infinity);
      let status = 'parado';
      if (saleDays != null && saleDays <= 30) status = 'vende';
      else if (arrivedDays != null && arrivedDays <= 30) status = 'nuevo';
      else if (idleDays <= DORMANT_DAYS) status = 'lento';

      const invested = avg == null ? null : money(stock * avg);
      const retail = money(stock * price);
      const profit = avg == null || price <= 0 ? null : money(retail - invested - retail * feesShare);
      items.push({
        id: p.id,
        name: p.name,
        image: p.image_url || null,
        stock,
        price,
        unitCost: avg == null ? null : money(avg),
        invested,
        retail,
        profit,
        marginPercent: profit == null || retail <= 0 ? null : Math.round((profit / retail) * 1000) / 10,
        saleDays,
        arrivedDays,
        idleDays: Number.isFinite(idleDays) ? idleDays : null,
        sold30: p.sold30,
        status,
      });
    } else if (price > 0) {
      // Sin stock: con su foto (si no tiene, no se ve en la tienda), precio y costo de compra.
      const entry = {
        id: p.id,
        name: p.name,
        image: p.image_url || null,
        price,
        unitCost: avg == null ? null : money(avg),
        saleDays,
      };
      // Lo que ya viene en camino no se lista como «sin stock».
      if (p.transit > 0) continue;
      if (p.purchases === 0) neverBought.push(entry);
      else if (p.sold90 === 0) outIdle.push(entry);
    }
  }
  // Primero los que se ven en la tienda (con foto), después por nombre.
  const byStoreThenName = (a, b) => Number(Boolean(b.image)) - Number(Boolean(a.image)) || a.name.localeCompare(b.name, 'es');
  neverBought.sort(byStoreThenName);
  outIdle.sort(byStoreThenName);

  items.sort((a, b) => (b.invested ?? 0) - (a.invested ?? 0) || a.name.localeCompare(b.name, 'es'));
  restock.sort((a, b) => b.sold30 - a.sold30 || b.sold90 - a.sold90 || a.stock - b.stock);
  const statusCounts = Object.fromEntries(
    Object.keys(STOCK_STATUSES).map((key) => [key, items.filter((i) => i.status === key).length]),
  );
  // Lo que lleva más de 60 días sin moverse (para el Plan: "mueve estos perfumes").
  const dormant = items
    .filter((i) => i.status === 'parado')
    .map((i) => ({ name: i.name, stock: i.stock, idleDays: i.idleDays, tied: i.invested }))
    .sort((a, b) => (b.tied ?? 0) - (a.tied ?? 0));

  return {
    units,
    costValue: money(costValue + decantValue + boutiqueValue + transitValue),
    decantValue: money(decantValue),
    boutiqueValue: money(boutiqueValue),
    transitValue: money(transitValue),
    transitUnits,
    retailValue: money(retailValue),
    // Si vendes todo a precio de lista: capital que vuelve y ganancia ya sin
    // comisión ni impuesto. Solo perfumes con precio y costo conocidos.
    sellOut: {
      ...sellOutForecast(
        rows.map((p) => ({ stock: p.stock, price: p.price, unitCost: p.avg_cost == null ? null : Number(p.avg_cost) })),
        { commissionPercent: Number(commissionPercent), taxPercent: config.taxPercent },
      ),
      commissionPercent: Number(commissionPercent),
      taxPercent: config.taxPercent,
    },
    withoutCost,
    dormantDays: DORMANT_DAYS,
    dormant,
    items,
    statusCounts,
    restock,
    outIdle,
    neverBought,
    // Compatibilidad: todos los que tienen precio y no tienen stock.
    out: [...outIdle, ...neverBought, ...restock.filter((r) => r.stock === 0)],
  };
}

// ---------- Pagos: todo lo que salió, por concepto ----------

/**
 * Lo que pagaste en el rango, agrupado por concepto (vendedora, tu sueldo,
 * deudas, cada categoría de gasto y la mercadería), más lo pendiente de pagar
 * hoy (comisión de la vendedora y saldo de deudas).
 */
export async function getPaymentsSummary(range) {
  await ensureSchema();
  const pool = getPool();
  const params = [range.start, range.end];
  const [flow, expenses, pendingCommission, pendingDebt] = await Promise.all([
    getCashFlow({ start: range.start, end: range.end }),
    pool.query(
      `SELECT COALESCE(category, 'otros') AS category, COUNT(*)::int AS count, COALESCE(SUM(amount), 0) AS total
       FROM expenses WHERE ${inRange('created_at')} GROUP BY 1`,
      params,
    ),
    // Comisión ya ganada por la vendedora (según lo cobrado) que todavía no se le pagó.
    pool.query(`
      SELECT COALESCE(SUM(
               CASE WHEN s.payment_type = 'contado' OR s.quantity * s.unit_price <= 0
                 THEN COALESCE(s.commission_amount, 0)
                 ELSE COALESCE(s.commission_amount, 0) * LEAST(COALESCE(cp.paid, 0) / (s.quantity * s.unit_price), 1)
               END), 0) - COALESCE(SUM(s.commission_paid_amount), 0) AS due
      FROM sales s
      LEFT JOIN (SELECT sale_id, SUM(amount) AS paid FROM credit_payments GROUP BY sale_id) cp ON cp.sale_id = s.id
      WHERE s.commission_amount IS NOT NULL
    `),
    pool.query(`
      SELECT COALESCE(SUM(GREATEST(d.total - COALESCE(p.paid, 0), 0)), 0) AS owed,
             COUNT(*) FILTER (WHERE d.total - COALESCE(p.paid, 0) > 0.005)::int AS count
      FROM debts d
      LEFT JOIN (SELECT debt_id, SUM(amount) AS paid FROM debt_payments GROUP BY debt_id) p ON p.debt_id = d.id
    `),
  ]);

  const expenseRows = expenses.rows.map((r) => ({ category: r.category, count: r.count, total: money(r.total) }));
  const groups = [
    { key: 'vendedora', label: 'Comisiones a la vendedora', total: money(flow.commissionsPaid), href: '/admin/comisiones' },
    { key: 'sueldo', label: 'Saqué para mí (sueldo)', total: money(flow.withdrawals), href: '/admin/caja' },
    {
      key: 'deudas',
      label: 'Pago de deudas',
      total: money(flow.debtPayments),
      capital: money(flow.debtPaymentsCapital),
      href: '/admin/deudas',
    },
    {
      key: 'gastos',
      label: 'Gastos del negocio',
      total: money(flow.expenses),
      capital: money(flow.expensesCapital),
      href: '/admin/gastos',
      children: expenseRows,
    },
    {
      key: 'reparto',
      label: 'Impuestos, reserva y otras salidas',
      total: money(flow.pfOutflows),
      href: '/admin/caja',
    },
    {
      key: 'mercaderia',
      label: 'Compra de mercadería',
      total: money(flow.purchases),
      capital: money(flow.purchasesCapital),
      href: '/admin/compras',
    },
  ];
  return {
    groups,
    total: money(groups.reduce((sum, g) => sum + g.total, 0)),
    pending: {
      commission: Math.max(money(pendingCommission.rows[0].due), 0),
      debt: money(pendingDebt.rows[0].owed),
      debtCount: pendingDebt.rows[0].count,
    },
  };
}

// ---------- Plan: recuperación de la inversión y qué hacer / comprar ----------

const PACE_WINDOW_DAYS = 90;

const dayMonthFmt = new Intl.DateTimeFormat('es-PE', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/**
 * Todo lo que el dueño necesita para decidir, con datos reales:
 * - recovery: cuánto pusiste, cuánto recuperaste (utilidad neta acumulada), ritmo y fecha estimada.
 * - loans: préstamos con los que invertiste (lo prestado no es tu dinero; se devuelve en cuotas).
 * - stock: dinero que tienes en perfumes.
 * - actions: qué hacer ahora (cobrar, pagar, sacar sueldo, promocionar, revisar precios).
 * - buyList: qué comprar, al proveedor más barato, dentro del presupuesto de los sobres.
 */
export async function getBusinessPlan() {
  await ensureSchema();
  const pool = getPool();
  const [
    flow,
    envelopesData,
    inventory,
    receivables,
    comparison,
    config,
    commissionPercent,
    debts,
    pricingPlan,
    profitRows,
    velocityRows,
    lowMarginRows,
    perfumeCapitalRows,
  ] =
    await Promise.all([
      getCashFlow(),
      getEnvelopes(),
      getInventoryReport(),
      getReceivablesReport(),
      listPriceComparison(),
      getDistributionConfig(),
      getCommissionPercent(),
      listDebts(),
      getPricingPlan(),
      pool.query(`
        SELECT COALESCE(SUM(b.net_profit), 0) AS total,
               COALESCE(SUM(b.net_profit) FILTER (WHERE s.created_at >= now() - interval '${PACE_WINDOW_DAYS} days'), 0) AS recent,
               MIN(s.created_at) AS first_sale
        FROM sale_breakdowns b JOIN sales s ON s.id = b.sale_id
      `),
      pool.query(`
        SELECT f.id, f.name, f.stock, f.price,
               (SELECT COALESCE(SUM(p.quantity), 0) FROM purchases p WHERE p.perfume_id = f.id AND p.in_transit)::int AS transit,
               COALESCE(SUM(s.quantity) FILTER (WHERE s.created_at >= now() - interval '30 days'), 0)::int AS sold30,
               COALESCE(SUM(s.quantity) FILTER (WHERE s.created_at >= now() - interval '60 days'), 0)::int AS sold60
        FROM perfumes f
        LEFT JOIN sales s ON s.perfume_id = f.id
        WHERE f.price > 0
        GROUP BY f.id
      `),
      pool.query(`
        SELECT f.name, COUNT(*)::int AS count, ROUND(AVG(b.margin_percent), 1) AS avg_margin
        FROM sale_breakdowns b JOIN sales s ON s.id = b.sale_id JOIN perfumes f ON f.id = s.perfume_id
        WHERE b.low_margin AND s.created_at >= now() - interval '30 days'
        GROUP BY f.name ORDER BY count DESC
      `),
      // Lo que pusiste de tu bolsillo para comprar perfumes (compras pagadas así
      // antes de la caja única + "Puse dinero" para comprar mercadería), y el
      // costo de lo que ya vendiste.
      pool.query(`
        SELECT
          (SELECT COALESCE(SUM(quantity * unit_cost + freight_cost), 0) FROM purchases WHERE paid_with = 'capital') +
          (SELECT COALESCE(SUM(amount), 0) FROM cash_movements WHERE kind = 'aporte' AND purpose = 'mercaderia') AS invested,
          (SELECT COALESCE(SUM(cost), 0) FROM sale_breakdowns) AS sold_cost
      `),
    ]);

  const sumOf = (list, pick) => money(list.reduce((total, item) => total + (Number(pick(item)) || 0), 0));
  const today = new Date(Date.now() - LIMA_OFFSET_MS).toISOString().slice(0, 10);

  // ----- Préstamos con los que invertiste (ej. Crédito Yape) -----
  // Su dinero ya está en lo que "pusiste" (compras o "Puse dinero"), pero no es
  // tuyo: se devuelve en cuotas, que salen de la utilidad antes que tu sueldo.
  const loanDebts = debts.filter((d) => d.funds_investment);
  const borrowed = sumOf(loanDebts, (d) => d.principal ?? d.total);
  const loanTotal = sumOf(loanDebts, (d) => d.total);
  // Cuotas que pagaste de tu bolsillo: ya cuentan como dinero tuyo.
  const loanPaidFromPocket = sumOf(loanDebts, (d) =>
    d.payments.filter((pay) => pay.paid_with === 'capital').reduce((total, pay) => total + Number(pay.amount), 0),
  );
  const activeLoans = loanDebts.filter((d) => d.balance > 0 && d.loan?.nextNumber);
  const monthlyInstallment = sumOf(activeLoans, (d) => d.installment_amount);
  const loanSchedule = activeLoans.map((d) => ({
    installmentAmount: d.installment_amount,
    remainingInstallments: d.loan.remainingInstallments,
  }));
  const nextLoan = [...activeLoans].sort((a, b) => a.loan.nextDueDate.localeCompare(b.loan.nextDueDate))[0] || null;

  // ----- Recuperación de la inversión -----
  // A recuperar: tu dinero (lo que pusiste − lo prestado) + lo que devuelves
  // del préstamo con intereses. Sin préstamos, es simplemente lo que pusiste.
  const p = profitRows.rows[0];
  const own = money(Math.max(flow.capitalPut - borrowed, 0));
  const loanToRecover = money(Math.max(loanTotal - loanPaidFromPocket, 0));
  const invested = money(own + loanToRecover);
  const recovered = money(p.total);
  const remaining = money(Math.max(invested - recovered, 0));
  const firstSale = p.first_sale ? new Date(p.first_sale) : null;
  const activeDays = firstSale
    ? Math.min(PACE_WINDOW_DAYS, Math.max(1, Math.ceil((Date.now() - firstSale.getTime()) / DAY_MS)))
    : 0;
  const monthlyPace = activeDays ? money((Number(p.recent) / activeDays) * 30) : 0;
  const monthsLeft = remaining > 0 && monthlyPace > 0 ? Math.round((remaining / monthlyPace) * 10) / 10 : remaining > 0 ? null : 0;
  const estimatedDate = monthsLeft ? new Date(Date.now() + monthsLeft * 30 * DAY_MS) : null;
  const recovery = {
    invested,
    own,
    loanToRecover,
    recovered,
    remaining,
    percent: invested > 0 ? Math.min(100, Math.round((recovered / invested) * 100)) : 100,
    monthlyPace,
    monthsLeft,
    estimatedDate,
    activeDays,
    withdrawn: money(flow.withdrawals),
  };

  const loanPaid = sumOf(loanDebts, (d) => d.paid);
  const loans = {
    count: loanDebts.length,
    borrowed,
    total: loanTotal,
    interest: money(Math.max(loanTotal - borrowed, 0)),
    paid: loanPaid,
    balance: sumOf(loanDebts, (d) => d.balance),
    percentPaid: loanTotal > 0 ? Math.min(100, Math.round((loanPaid / loanTotal) * 100)) : 100,
    monthlyInstallment,
    // Qué parte de la utilidad mensual se lleva la cuota y cuánto queda.
    installmentShare: monthlyPace > 0 ? Math.round((monthlyInstallment / monthlyPace) * 100) : null,
    leftAfterInstallment: money(Math.max(monthlyPace - monthlyInstallment, 0)),
    payoffDate: activeLoans.reduce((last, d) => (d.loan.lastDueDate > last ? d.loan.lastDueDate : last), '') || null,
    next: nextLoan
      ? {
          creditor: nextLoan.creditor,
          number: nextLoan.loan.nextNumber,
          of: nextLoan.installments,
          amount: nextLoan.loan.nextAmount,
          dueDate: nextLoan.loan.nextDueDate,
          daysLeft: daysBetween(today, nextLoan.loan.nextDueDate),
        }
      : null,
  };

  // ----- Sobres -----
  const envelope = (key) => envelopesData.envelopes.find((e) => e.key === key)?.balance || 0;

  // ----- Tu inversión en perfumes, si reinviertes todo -----
  // En valor: lo que pusiste sigue en el negocio (caja + stock + lo que te deben − lo que debes).
  // En efectivo: solo vuelve a tu bolsillo con lo que SACAS de la ganancia.
  // Lo prestado no es tuyo: se recupera solo tu parte, y la cuota sale primero de la utilidad.
  const pc = perfumeCapitalRows.rows[0];
  const perfumesInvested = money(pc.invested);
  const borrowedInPerfumes = money(Math.min(borrowed, perfumesInvested));
  const ownPerfumes = money(perfumesInvested - borrowedInPerfumes);
  const soldCost = money(pc.sold_cost);
  const commissionDue = Math.max(envelope('comisiones'), 0);
  const owed = sumOf(debts, (d) => d.balance);
  const businessValue = money(flow.net + inventory.costValue + receivables.total - owed - commissionDue);
  const cashToRecover = money(Math.max(ownPerfumes - flow.withdrawals, 0));
  const scenario = (share) => ({
    // Mientras pagas el préstamo sacas lo que deja la cuota; después, tu parte completa.
    perMonth: money(Math.min(monthlyPace * share, Math.max(monthlyPace - monthlyInstallment, 0))),
    perMonthAfter: money(monthlyPace * share),
    months: cashToRecover <= 0 ? 0 : monthsToReach(cashToRecover, { monthlyProfit: monthlyPace, ownerShare: share, loans: loanSchedule }),
  });
  const salary = scenario(config.salaryPercent / 100);
  const everything = scenario(1);
  const perfumes = {
    invested: perfumesInvested,
    own: ownPerfumes,
    borrowed: borrowedInPerfumes,
    soldCost,
    // Cuánto de tu inversión en perfumes ya "volvió" vendiendo (al costo).
    turnedPercent: perfumesInvested > 0 ? Math.min(100, Math.round((soldCost / perfumesInvested) * 100)) : 0,
    withdrawn: money(flow.withdrawals),
    cashToRecover,
    businessValue,
    scenarios: [
      {
        key: 'reinvertir',
        label: 'Sigues reinvirtiendo todo',
        perMonth: 0,
        perMonthAfter: 0,
        months: cashToRecover > 0 ? null : 0,
        note: monthlyInstallment > 0
          ? 'No vuelve a tu bolsillo: la ganancia paga la cuota y el resto hace crecer tu stock.'
          : 'No vuelve a tu bolsillo, pero tu stock y tu negocio crecen cada mes.',
      },
      {
        key: 'distribucion',
        label: `Sacas tu sueldo de la distribución (${config.salaryPercent}%)`,
        ...salary,
        note:
          monthlyInstallment > 0 && salary.perMonth < salary.perMonthAfter
            ? 'Mientras pagas el préstamo la cuota no deja sacar todo tu sueldo.'
            : monthlyInstallment > 0
              ? 'La cuota sale de lo que tienes para comprar: tu sueldo no cambia.'
              : 'El resto se reinvierte y va a la reserva: creces y recuperas a la vez.',
      },
      {
        key: 'todo',
        label: 'Solo repones lo que vendes y sacas toda la ganancia',
        ...everything,
        note:
          monthlyInstallment > 0
            ? 'Lo más rápido, pero mientras pagas el préstamo la cuota sale primero de la ganancia.'
            : 'Lo más rápido para recuperar, pero el negocio deja de crecer.',
      },
    ],
  };
  const buyBudget = money(Math.max(envelope('reposicion'), 0) + Math.max(envelope('reinversion'), 0));

  // ----- Si vendes todo tu stock: cuánto entra y hasta dónde llega tu caja -----
  const sellOut = {
    ...inventory.sellOut,
    cash: money(flow.net),
    cashAfter: money(flow.net + inventory.sellOut.cashIn),
    receivables: receivables.total,
    cashAfterCollecting: money(flow.net + inventory.sellOut.cashIn + receivables.total),
    owed,
  };

  // ----- Qué comprar -----
  // Precio mínimo para llegar al margen meta con el costo del proveedor:
  // precio × (1 − comisión% − impuesto% − margen%) = costo.
  const keepShare = 1 - (Number(commissionPercent) + config.taxPercent + config.minMarginPercent) / 100;
  const bestByPerfume = new Map();
  for (const row of comparison) {
    if (row.unlinked || row.perfumeId == null) continue;
    const best = bestWholesaleOption(row.options, 'mayor');
    if (best) bestByPerfume.set(row.perfumeId, best);
  }
  let budgetLeft = buyBudget;
  const buyList = velocityRows.rows
    .map((r) => ({ ...r, stock: Number(r.stock), price: Number(r.price) }))
    // Se vendió en los últimos 60 días y el stock (con lo que viene en camino) no alcanza para el próximo mes.
    .filter((r) => r.sold60 > 0 && r.stock + r.transit < Math.max(r.sold30, 1))
    .map((r) => {
      const best = bestByPerfume.get(r.id) || null;
      const quantity = Math.max(Math.max(r.sold30, 1) - r.stock - r.transit, 1);
      const unitCost = best ? Number(best.price) : null;
      const unitProfit =
        unitCost == null
          ? null
          : money(r.price - unitCost - (r.price * (Number(commissionPercent) + config.taxPercent)) / 100);
      const margin = unitProfit == null || r.price <= 0 ? null : Math.round((unitProfit / r.price) * 1000) / 10;
      const suggestedPrice =
        unitCost != null && margin != null && margin < config.minMarginPercent && keepShare > 0
          ? Math.ceil(unitCost / keepShare)
          : null;
      return { id: r.id, name: r.name, stock: r.stock, transit: r.transit, sold30: r.sold30, quantity, best, unitCost, unitProfit, margin, suggestedPrice, price: r.price };
    })
    // Primero lo que más rota y deja más ganancia.
    .sort((a, b) => b.sold30 - a.sold30 || (b.unitProfit ?? -1) - (a.unitProfit ?? -1))
    .map((item) => {
      const total = item.unitCost == null ? null : money(item.unitCost * item.quantity);
      const fits = total != null && total <= budgetLeft;
      if (fits) budgetLeft = money(budgetLeft - total);
      return { ...item, total, fits };
    });

  // ----- Qué hacer ahora (de lo más urgente a lo menos) -----
  const actions = [];
  // Cuota del préstamo: vencida sin registrar, o se cobra en los próximos 7 días.
  if (loans.next && loans.next.daysLeft <= 7) {
    const n = loans.next;
    const which = `cuota ${n.number} de ${n.of} (${n.creditor})`;
    const when = dayMonthFmt.format(new Date(n.dueDate));
    actions.push(
      n.daysLeft < 0
        ? {
            tone: 'bad',
            title: `Registra la ${which}`,
            text: `Vencía el ${when}. Si ya te la cobraron, anótala para que tu caja cuadre; si no, págala para evitar moras.`,
            href: '/admin/deudas',
            cta: 'Registrar pago',
          }
        : {
            tone: 'warn',
            title: `Ten ${soles(n.amount)} para la ${which}`,
            text: n.daysLeft === 0 ? 'Se cobra hoy.' : `Se cobra el ${when} (en ${n.daysLeft} día${n.daysLeft === 1 ? '' : 's'}).`,
            href: '/admin/deudas',
            cta: 'Ver préstamo',
          },
    );
  }
  if (monthlyInstallment > 0 && monthlyPace > 0 && monthlyPace < monthlyInstallment) {
    actions.push({
      tone: 'bad',
      title: 'Tu utilidad todavía no cubre la cuota del préstamo',
      text: `Ganas ~${soles(monthlyPace)} al mes y la cuota es ${soles(monthlyInstallment)}: la diferencia sale de lo que tienes para reponer. Vende más o cobra lo que te deben para no atrasarte.`,
      href: '/admin/plan#prestamo',
      cta: 'Ver préstamo',
    });
  }
  const owedOld = receivables.ages.filter((a) => a.key !== '0-30').reduce((s, a) => s + a.total, 0);
  if (receivables.total > 0) {
    actions.push({
      tone: owedOld > 0 ? 'bad' : 'warn',
      title: `Cobra ${soles(receivables.total)} que te deben`,
      text:
        owedOld > 0
          ? `${soles(owedOld)} tiene más de 30 días. Cobrar acelera la recuperación de tu inversión.`
          : `${receivables.customers.length} cliente(s) con saldo. Es dinero que ya ganaste y aún no entra.`,
      href: '/admin/creditos',
      cta: 'Ver quién debe',
    });
  }
  if (envelope('comisiones') > 0) {
    actions.push({
      tone: 'warn',
      title: `Págale ${soles(envelope('comisiones'))} a la vendedora`,
      text: 'Es su comisión de ventas que el cliente ya pagó.',
      href: '/admin/caja',
      cta: 'Pagar en Caja',
    });
  }
  if (buyList.some((b) => b.fits)) {
    const fitting = buyList.filter((b) => b.fits);
    actions.push({
      // key: para que el informe semanal la reconozca (y la ajuste a tu meta de ahorro).
      key: 'reponer',
      tone: 'good',
      title: `Repón ${fitting.length} perfume(s) que se venden rápido`,
      text: `Presupuesto para compras: ${soles(buyBudget)} (Reposición + Reinversión). Mira la lista de abajo.`,
      href: '#comprar',
      cta: 'Ver qué comprar',
    });
  }
  if (inventory.dormant.length) {
    const tied = inventory.dormant.reduce((s, d) => s + (d.tied || 0), 0);
    actions.push({
      tone: 'warn',
      title: `Mueve ${inventory.dormant.length} perfume(s) que no se venden hace +${inventory.dormantDays} días`,
      text: `${tied > 0 ? `Tienes ${soles(tied)} parados. ` : ''}No los vuelvas a comprar: haz una promoción o destácalos en la portada.`,
      href: '/admin/catalogo',
      cta: 'Ir al catálogo',
    });
  }
  if (lowMarginRows.rows.length) {
    actions.push({
      tone: 'bad',
      title: `Revisa el precio de ${lowMarginRows.rows.length} perfume(s) con margen bajo`,
      text: `${lowMarginRows.rows.map((r) => `${r.name} (${r.avg_margin}%)`).join(', ')}: ganas menos del ${config.minMarginPercent}% por venta.`,
      href: '/admin/precios',
      cta: 'Ajustar precios',
    });
  }
  // Perfumes por debajo de tu regla de precios (solo si ya la guardaste).
  const belowRule = pricingPlan.config.configured ? pricingPlan.items.filter((item) => item.status === 'subir') : [];
  if (belowRule.length) {
    actions.push({
      tone: 'warn',
      title: `Sube el precio de ${belowRule.length} perfume(s) por debajo de tu margen (${pricingPlan.config.marginPercent}%)`,
      text: 'Quedaron por debajo de tu regla de precios. Se ajustan con un clic.',
      href: '/admin/precios',
      cta: 'Revisar precios',
    });
  }
  if (envelope('sueldo') > 0) {
    actions.push({
      tone: 'good',
      title: `Puedes sacar ${soles(envelope('sueldo'))} para ti`,
      text: 'Es tu sueldo ya ganado según la distribución, sin tocar la reinversión ni la reserva.',
      href: '/admin/caja',
      cta: 'Registrar en Caja',
    });
  }
  if (envelope('reserva') < 0) {
    actions.push({
      tone: 'bad',
      title: 'Tu reserva está en negativo',
      text: 'Gastaste más en gastos generales y deudas de lo apartado. Reduce gastos o sube el % de reserva.',
      href: '/admin/distribucion',
      cta: 'Ver sobres',
    });
  }

  return {
    recovery,
    loans,
    perfumes,
    sellOut,
    stock: {
      units: inventory.units,
      transitUnits: inventory.transitUnits,
      costValue: inventory.costValue,
      retailValue: inventory.retailValue,
      withoutCost: inventory.withoutCost,
    },
    cash: money(flow.net),
    buyBudget,
    buyList,
    actions,
    config,
  };
}

function soles(value) {
  return `S/ ${Number(value).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// ---------- Metas ----------

/**
 * Todo lo de la sección Metas, medido con datos reales:
 * - goals: metas de dinero con fecha, con su avance y el ritmo de los últimos 30 días.
 * - monthly: metas de este mes (vendido, ganancia, número de ventas, venta
 *   promedio) y el historial de los últimos 6 meses.
 */
export async function getGoalsReport() {
  await ensureSchema();
  const pool = getPool();
  const { y, m, d } = limaParts(new Date());
  const month = `${y}-${String(m + 1).padStart(2, '0')}`;
  const months = lastMonths(month, 6);
  const since30 = new Date(Date.now() - 30 * DAY_MS);
  const [goals, targets, salesByMonth, flowNow, flow30, envelopesData, rates] = await Promise.all([
    listGoals(),
    listMonthlyGoals(months[0]),
    pool.query(
      `SELECT to_char(s.created_at AT TIME ZONE 'America/Lima', 'YYYY-MM') AS month, COUNT(*)::int AS count,
              COALESCE(SUM(s.quantity * s.unit_price), 0) AS sales, COALESCE(SUM(b.net_profit), 0) AS profit
       FROM sales s LEFT JOIN sale_breakdowns b ON b.sale_id = s.id
       WHERE s.created_at >= $1 GROUP BY 1`,
      [limaMidnight(y, m - 5, 1)],
    ),
    getCashFlow(),
    getCashFlow({ start: since30 }),
    getEnvelopes(),
    // Lo que entró y salió de cada sobre en los últimos 30 días (misma regla que getEnvelopes).
    pool.query(
      `SELECT
         (SELECT COALESCE(SUM(s.quantity * s.unit_price), 0) FROM sales s WHERE s.created_at >= $1) AS sales,
         (SELECT COALESCE(SUM(b.cost + b.reinvest), 0) FROM sale_breakdowns b JOIN sales s ON s.id = b.sale_id
           WHERE s.created_at >= $1) AS compras_in,
         (SELECT COALESCE(SUM(b.reserve), 0) FROM sale_breakdowns b JOIN sales s ON s.id = b.sale_id
           WHERE s.created_at >= $1) AS reserva_in,
         (SELECT COALESCE(SUM(quantity * unit_cost + freight_cost), 0) FROM purchases
           WHERE paid_with = 'ganancias' AND created_at >= $1) AS purchases,
         (SELECT COALESCE(SUM(p.amount) FILTER (WHERE d.funds_investment), 0) FROM debt_payments p JOIN debts d ON d.id = p.debt_id
           WHERE p.paid_with = 'ganancias' AND p.paid_at >= $1) AS loan_payments,
         (SELECT COALESCE(SUM(p.amount) FILTER (WHERE NOT d.funds_investment), 0) FROM debt_payments p JOIN debts d ON d.id = p.debt_id
           WHERE p.paid_with = 'ganancias' AND p.paid_at >= $1) AS debt_payments,
         (SELECT COALESCE(SUM(amount), 0) FROM expenses
           WHERE paid_with = 'ganancias' AND sale_id IS NULL AND created_at >= $1) AS expenses,
         (SELECT COALESCE(SUM(amount), 0) FROM envelope_movements
           WHERE envelope = 'reserva' AND to_envelope IS NULL AND occurred_at >= $1) AS reserve_used,
         (SELECT COALESCE(SUM(amount) FILTER (WHERE purpose = 'mercaderia'), 0) FROM cash_movements
           WHERE kind = 'aporte' AND occurred_at >= $1) AS aporte_mercaderia,
         (SELECT COALESCE(SUM(amount) FILTER (WHERE purpose IN ('caja', 'otro') OR purpose IS NULL), 0) FROM cash_movements
           WHERE kind = 'aporte' AND occurred_at >= $1) AS aporte_caja`,
      [since30],
    ),
  ]);

  const r = rates.rows[0];
  const envelope = (key) => envelopesData.envelopes.find((e) => e.key === key)?.balance || 0;
  const sales30 = money(r.sales);
  const metricsNow = {
    compras: {
      current: money(envelope('reposicion') + envelope('reinversion')),
      in30: money(r.compras_in),
      out30: money(Math.max(Number(r.purchases) - Number(r.aporte_mercaderia), 0) + Number(r.loan_payments)),
    },
    caja: {
      current: money(flowNow.net),
      in30: money(flow30.incomeTotal + flow30.capitalIn),
      out30: money(flow30.incomeTotal - flow30.earningsLeft),
    },
    reserva: {
      current: money(envelope('reserva')),
      in30: money(Number(r.reserva_in) + Number(r.aporte_caja)),
      out30: money(Number(r.expenses) + Number(r.debt_payments) + Number(r.reserve_used)),
    },
  };
  const today = toDayString(new Date());

  const actualByMonth = new Map(
    salesByMonth.rows.map((row) => {
      const sales = money(row.sales);
      const values = {
        ventas: sales,
        utilidad: money(row.profit),
        numero: row.count,
        ticket: row.count ? money(sales / row.count) : 0,
      };
      return [row.month, values];
    }),
  );
  const empty = { ventas: 0, utilidad: 0, numero: 0, ticket: 0 };
  const history = months.map((key) => ({
    month: key,
    values: actualByMonth.get(key) || empty,
    targets: targets[key] || {},
  }));
  const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const current = history.at(-1);
  const past = history.slice(0, -1);

  return {
    today,
    month,
    day: d,
    daysInMonth,
    goals: goals.map((goal) => {
      const now = metricsNow[goal.metric] || { current: 0, in30: 0, out30: 0 };
      return {
        ...goal,
        ...GOAL_METRICS[goal.metric],
        progress: goalProgress({ ...now, target: goal.target, deadline: goal.deadline, today, sales30 }),
        in30: now.in30,
        out30: now.out30,
      };
    }),
    monthly: MONTHLY_METRICS.map((metric) => ({
      ...metric,
      actual: current.values[metric.key],
      target: current.targets[metric.key] ?? null,
      progress: monthProgress({
        target: current.targets[metric.key],
        actual: current.values[metric.key],
        day: d,
        daysInMonth,
        prorate: metric.key !== 'ticket',
      }),
      suggestion: suggestTarget(
        past.map((h) => h.values[metric.key]),
        { money: metric.money },
      ),
    })),
    history,
  };
}

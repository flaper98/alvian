import { Pool } from 'pg';
import { PANDERO_CUOTA_AMOUNT, PANDERO_AUTO_PAYMENT_NOTE } from './pandero';
import { LOSS_REASONS } from './loss-reasons';
import { bestWholesaleOption, catalogName, salePrice } from './supplier-pricing';
import { NAME_ALIASES, findPerfumeInfo, perfumeInfoKey } from './perfume-info';
import { guessExpenseCategory } from './expense-categories';
import { computeBreakdown, normalizeConfig, splitProportionally, DEFAULT_DISTRIBUTION_CONFIG } from './distribucion.mjs';
import { loanStatus } from './loans.mjs';
import { normalizePricingConfig, planPrices, scaleComparePrice, suggestPrice } from './pricing.mjs';
import { checkPaidAhead } from './pandero-turns.mjs';
import { groupAdjustments, stockChange } from './stock-edit.mjs';
import { purchaseStockDelta } from './purchase-transit.mjs';
import {
  boutiqueSplit,
  boutiqueStock,
  inventoryByPlace,
  isValidSede,
  nextBoutiqueCode,
  normalizeBoutiqueConfig,
  sedeName,
  sedeProductCode,
  settlementOf,
} from './boutique.mjs';
import {
  DEFAULT_BOTTLE_ML,
  costPerMl,
  decantPrices,
  decantUnitCost,
  normalizeDecantConfig,
  openBottle,
} from './decants.mjs';
import {
  PF_CATEGORY_KEYS,
  PF_DEFAULT_PERCENTS,
  PF_CATEGORIES,
  PF_MANUAL_OUTFLOW_CATEGORIES,
} from './profit-first';

let pool;
let schemaReady;

export function getPool() {
  if (!pool) {
    // SUPABASE_POSTGRES_URL la crea y mantiene la integración de Supabase en Vercel.
    const connectionString =
      process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.SUPABASE_POSTGRES_URL;
    if (!connectionString) {
      throw new Error('Falta configurar DATABASE_URL en las variables de entorno.');
    }
    pool = new Pool(poolConfig(connectionString));
  }
  return pool;
}

/**
 * Supabase usa SSL con un certificado que el driver "pg" no reconoce por sí
 * solo: se conecta cifrado pero sin exigir esa verificación (el "sslmode" de
 * la URL se quita porque si no pisaría esta opción). Neon y otros, tal cual.
 */
export function poolConfig(connectionString) {
  if (!/supabase\.(co|com)/i.test(connectionString)) return { connectionString };
  const url = new URL(connectionString);
  url.searchParams.delete('sslmode');
  return { connectionString: url.toString(), ssl: { rejectUnauthorized: false } };
}

export function ensureSchema() {
  if (!schemaReady) {
    schemaReady = getPool().query(`
      CREATE TABLE IF NOT EXISTS perfumes (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        price NUMERIC(10,2) NOT NULL,
        image_url TEXT NOT NULL,
        description TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS video_url TEXT;
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS stock INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS category TEXT;

      CREATE TABLE IF NOT EXISTS hero_banners (
        id SERIAL PRIMARY KEY,
        image_url TEXT NOT NULL,
        alt_text TEXT NOT NULL,
        link_url TEXT,
        position INTEGER NOT NULL DEFAULT 0,
        active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS purchases (
        id SERIAL PRIMARY KEY,
        perfume_id INTEGER NOT NULL REFERENCES perfumes(id),
        quantity INTEGER NOT NULL,
        unit_cost NUMERIC(10,2) NOT NULL,
        note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS freight_cost NUMERIC(10,2) NOT NULL DEFAULT 0;

      CREATE TABLE IF NOT EXISTS sales (
        id SERIAL PRIMARY KEY,
        perfume_id INTEGER NOT NULL REFERENCES perfumes(id),
        quantity INTEGER NOT NULL,
        unit_price NUMERIC(10,2) NOT NULL,
        payment_type TEXT NOT NULL,
        customer_name TEXT,
        sold_by_role TEXT NOT NULL,
        commission_amount NUMERIC(10,2),
        commission_paid BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      ALTER TABLE sales ADD COLUMN IF NOT EXISTS delivered BOOLEAN NOT NULL DEFAULT true;
      ALTER TABLE sales ADD COLUMN IF NOT EXISTS sold_by_name TEXT;
      ALTER TABLE sales ADD COLUMN IF NOT EXISTS commission_paid_amount NUMERIC(10,2) NOT NULL DEFAULT 0;

      CREATE TABLE IF NOT EXISTS credit_payments (
        id SERIAL PRIMARY KEY,
        sale_id INTEGER NOT NULL REFERENCES sales(id),
        amount NUMERIC(10,2) NOT NULL,
        note TEXT,
        paid_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Intentos fallidos de inicio de sesión (por usuario y por IP), para bloquear a quien adivina claves.
      CREATE TABLE IF NOT EXISTS login_attempts (
        id SERIAL PRIMARY KEY,
        key TEXT NOT NULL,
        attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS login_attempts_key_idx ON login_attempts (key, attempted_at);

      CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY,
        perfume_id INTEGER NOT NULL REFERENCES perfumes(id),
        customer_name TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        note TEXT,
        fulfilled BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE SEQUENCE IF NOT EXISTS order_code_seq START 1;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_code TEXT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS stocked BOOLEAN NOT NULL DEFAULT false;

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pandero_groups (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        start_date DATE NOT NULL,
        interval_days INTEGER NOT NULL DEFAULT 7,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      ALTER TABLE pandero_groups ADD COLUMN IF NOT EXISTS cuotas_total NUMERIC(10,2) NOT NULL DEFAULT 0;

      CREATE TABLE IF NOT EXISTS pandero_entries (
        id SERIAL PRIMARY KEY,
        group_id INTEGER NOT NULL REFERENCES pandero_groups(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        customer_name TEXT NOT NULL,
        perfume_id INTEGER NOT NULL REFERENCES perfumes(id),
        fulfilled BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      ALTER TABLE pandero_entries ADD COLUMN IF NOT EXISTS paying BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE pandero_entries ADD COLUMN IF NOT EXISTS round_recorded BOOLEAN NOT NULL DEFAULT false;
      -- La venta que se creó al entregar el turno (para poder deshacer la entrega).
      ALTER TABLE pandero_entries ADD COLUMN IF NOT EXISTS sale_id INTEGER REFERENCES sales(id) ON DELETE SET NULL;
      -- Cuotas que ya pagó cada participante y todavía no se usaron: la de esta
      -- semana y las adelantadas (3 = esta semana y las 2 siguientes). Cada
      -- número que se cierra usa una. La columna paying queda como copia (paid_ahead > 0).
      ALTER TABLE pandero_entries ADD COLUMN IF NOT EXISTS paid_ahead INTEGER NOT NULL DEFAULT 0;
      -- Si no coinciden es porque una versión anterior del panel marcó o desmarcó
      -- la cuota (o es la primera vez): manda paying. Quien estaba en «Pagó» tiene 1.
      UPDATE pandero_entries SET paid_ahead = CASE WHEN paying THEN GREATEST(paid_ahead, 1) ELSE 0 END
        WHERE paying <> (paid_ahead > 0);

      CREATE TABLE IF NOT EXISTS pandero_round_payments (
        id SERIAL PRIMARY KEY,
        group_id INTEGER NOT NULL REFERENCES pandero_groups(id) ON DELETE CASCADE,
        round_entry_id INTEGER REFERENCES pandero_entries(id) ON DELETE SET NULL,
        payer_entry_id INTEGER REFERENCES pandero_entries(id) ON DELETE SET NULL,
        payer_name TEXT NOT NULL,
        amount NUMERIC(10,2) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      -- Número y nombre de la semana: se guardan al quitar ese número del
      -- pandero para no perder de qué número eran sus pagos.
      ALTER TABLE pandero_round_payments ADD COLUMN IF NOT EXISTS round_position INTEGER;
      ALTER TABLE pandero_round_payments ADD COLUMN IF NOT EXISTS round_name TEXT;

      CREATE TABLE IF NOT EXISTS expenses (
        id SERIAL PRIMARY KEY,
        description TEXT NOT NULL,
        amount NUMERIC(10,2) NOT NULL,
        note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Con qué dinero se pagó: 'capital' (bolsillo del dueño) o 'ganancias' (reinversión).
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS paid_with TEXT NOT NULL DEFAULT 'capital';
      ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_with TEXT NOT NULL DEFAULT 'capital';

      -- Pérdidas de producto (rotura, robo, vencido, regalo…). unit_cost es el
      -- costo promedio de compra del perfume al momento de registrarla.
      CREATE TABLE IF NOT EXISTS stock_losses (
        id SERIAL PRIMARY KEY,
        perfume_id INTEGER NOT NULL REFERENCES perfumes(id),
        quantity INTEGER NOT NULL,
        unit_cost NUMERIC(10,2) NOT NULL DEFAULT 0,
        reason TEXT NOT NULL,
        note TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS cash_movements (
        id SERIAL PRIMARY KEY,
        kind TEXT NOT NULL,
        amount NUMERIC(10,2) NOT NULL,
        note TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS commission_payouts (
        id SERIAL PRIMARY KEY,
        sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
        amount NUMERIC(10,2) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Reparto tipo "Profit First": planes de porcentajes con fecha de vigencia
      -- (cambiar un porcentaje no reescribe el historial) y salidas manuales.
      CREATE TABLE IF NOT EXISTS pf_plans (
        id SERIAL PRIMARY KEY,
        effective_from DATE NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS pf_plan_items (
        plan_id INTEGER NOT NULL REFERENCES pf_plans(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        percent NUMERIC(5,2) NOT NULL,
        PRIMARY KEY (plan_id, category)
      );
      CREATE TABLE IF NOT EXISTS pf_outflows (
        id SERIAL PRIMARY KEY,
        category TEXT NOT NULL,
        amount NUMERIC(10,2) NOT NULL,
        note TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS suppliers (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS supplier_prices (
        id SERIAL PRIMARY KEY,
        supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
        perfume_id INTEGER REFERENCES perfumes(id) ON DELETE CASCADE,
        tier_label TEXT NOT NULL,
        price NUMERIC(10,2) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (supplier_id, perfume_id, tier_label)
      );
      ALTER TABLE supplier_prices ALTER COLUMN perfume_id DROP NOT NULL;
      ALTER TABLE supplier_prices ADD COLUMN IF NOT EXISTS product_name TEXT;

      -- ---------- Tienda online (carrito + checkout) ----------
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS compare_price NUMERIC(10,2);
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS featured BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS notes TEXT;
      -- Marca (Lattafa, Armaf…). Si está vacía, la tienda la deduce del nombre (lib/brands.js).
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS brand TEXT;
      -- Precio fijado a mano: los precios automáticos (lib/pricing.mjs) no lo tocan.
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS price_locked BOOLEAN NOT NULL DEFAULT false;

      CREATE SEQUENCE IF NOT EXISTS web_order_code_seq START 1001;
      CREATE TABLE IF NOT EXISTS web_orders (
        id SERIAL PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        token TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pendiente',
        customer_name TEXT NOT NULL,
        doc TEXT,
        phone TEXT NOT NULL,
        email TEXT,
        department TEXT,
        province TEXT,
        district TEXT,
        address TEXT,
        reference TEXT,
        shipping_name TEXT,
        shipping_cost NUMERIC(10,2) NOT NULL DEFAULT 0,
        subtotal NUMERIC(10,2) NOT NULL DEFAULT 0,
        total NUMERIC(10,2) NOT NULL DEFAULT 0,
        payment_method TEXT NOT NULL,
        operation_number TEXT,
        voucher_url TEXT,
        customer_notes TEXT,
        tracking TEXT,
        admin_note TEXT,
        sale_ids INTEGER[] NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS web_orders_status_idx ON web_orders (status);
      -- Tipo de entrega (domicilio, agencia o recojo, lib/shipping.mjs) y la empresa de la agencia (p. ej. Shalom).
      ALTER TABLE web_orders ADD COLUMN IF NOT EXISTS ship_type TEXT;
      ALTER TABLE web_orders ADD COLUMN IF NOT EXISTS ship_courier TEXT;
      -- Cuentas de clientes de la tienda (lib/customers.mjs): se crean antes de comprar.
      CREATE TABLE IF NOT EXISTS customers (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        phone TEXT NOT NULL,
        doc TEXT,
        password_hash TEXT NOT NULL,
        active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_login_at TIMESTAMPTZ
      );
      ALTER TABLE web_orders ADD COLUMN IF NOT EXISTS customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS web_orders_customer_idx ON web_orders (customer_id);
      -- Cuándo el pedido «cuenta» (para el aviso del panel): al hacerlo, o al subir el
      -- comprobante si pagó con Yape/Plin o transferencia. Sin comprobante queda vacío.
      ALTER TABLE web_orders ADD COLUMN IF NOT EXISTS ready_at TIMESTAMPTZ;
      UPDATE web_orders SET ready_at = created_at WHERE ready_at IS NULL AND status <> 'pendiente_comprobante';

      CREATE TABLE IF NOT EXISTS web_order_items (
        id SERIAL PRIMARY KEY,
        order_id INTEGER NOT NULL REFERENCES web_orders(id) ON DELETE CASCADE,
        perfume_id INTEGER REFERENCES perfumes(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        unit_price NUMERIC(10,2) NOT NULL,
        line_total NUMERIC(10,2) NOT NULL
      );

      -- ---------- Decants (lib/decants.mjs) ----------
      -- ml del frasco; ml abiertos para decants y su costo por ml; si se venden en la tienda.
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS volume_ml INTEGER NOT NULL DEFAULT 100;
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS decant_ml NUMERIC(10,2) NOT NULL DEFAULT 0;
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS decant_cost_per_ml NUMERIC(12,4);
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS decants_enabled BOOLEAN NOT NULL DEFAULT false;
      -- Una venta o línea de pedido con decant_ml es un decant de ese tamaño (null = frasco).
      -- decant_unit_cost: costo de cada decant al venderlo (ml × costo por ml + envase).
      ALTER TABLE sales ADD COLUMN IF NOT EXISTS decant_ml NUMERIC(6,2);
      ALTER TABLE sales ADD COLUMN IF NOT EXISTS decant_unit_cost NUMERIC(10,2);
      ALTER TABLE web_order_items ADD COLUMN IF NOT EXISTS decant_ml NUMERIC(6,2);
      -- Unidades que no había en el almacén al comprar: van en reserva y se piden al proveedor.
      ALTER TABLE web_order_items ADD COLUMN IF NOT EXISTS reserved_qty INTEGER NOT NULL DEFAULT 0;

      -- Compra que nunca llegó (estafa): el dinero sí salió (sigue en la caja y en
      -- "Tu dinero"), pero no es mercadería: no cuenta para el costo promedio y
      -- se suma a las pérdidas. not_received_stock: si al marcarla se sacó del stock.
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS not_received BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS not_received_stock BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS not_received_at TIMESTAMPTZ;
      -- Compras por proveedor: los perfumes de un mismo pedido comparten batch_id.
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL;
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS batch_id TEXT;
      -- Compra pagada que todavía no llega: no suma al almacén hasta marcar «Ya llegó»
      -- (arrived_at: cuándo llegó; vacío en las de antes = llegó el día de la compra).
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS in_transit BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS arrived_at TIMESTAMPTZ;

      CREATE TABLE IF NOT EXISTS faqs (
        id SERIAL PRIMARY KEY,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        sort INTEGER NOT NULL DEFAULT 0,
        active BOOLEAN NOT NULL DEFAULT true
      );

      CREATE TABLE IF NOT EXISTS testimonials (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        city TEXT,
        text TEXT NOT NULL,
        rating INTEGER NOT NULL DEFAULT 5,
        sort INTEGER NOT NULL DEFAULT 0,
        active BOOLEAN NOT NULL DEFAULT true
      );

      CREATE TABLE IF NOT EXISTS complaints (
        id SERIAL PRIMARY KEY,
        number TEXT,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        doc TEXT NOT NULL,
        address TEXT NOT NULL,
        phone TEXT,
        email TEXT NOT NULL,
        guardian TEXT,
        item_type TEXT NOT NULL DEFAULT 'producto',
        amount NUMERIC(10,2),
        item_desc TEXT,
        order_code TEXT,
        detail TEXT NOT NULL,
        request TEXT,
        status TEXT NOT NULL DEFAULT 'nuevo',
        response TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- ---------- Pagos: categorías de gasto y deudas con saldo ----------
      -- Categoría del gasto (lib/expense-categories.js). Los antiguos se
      -- clasifican solos por su descripción la primera vez que se listan.
      ALTER TABLE expenses ADD COLUMN IF NOT EXISTS category TEXT;
      -- "¿Para qué?" de cada "Puse dinero" / "Saqué para mí" (lib/cash-purposes.js).
      ALTER TABLE cash_movements ADD COLUMN IF NOT EXISTS purpose TEXT;

      -- ---------- Distribución de ganancias (lib/distribucion.mjs) ----------
      -- Envío que pagó el negocio y otros gastos de cada venta. Se registran
      -- también como gasto (expenses.sale_id) para que salgan de la Caja.
      ALTER TABLE sales ADD COLUMN IF NOT EXISTS logistics_cost NUMERIC(12,2) NOT NULL DEFAULT 0;
      ALTER TABLE sales ADD COLUMN IF NOT EXISTS other_costs NUMERIC(12,2) NOT NULL DEFAULT 0;
      ALTER TABLE expenses ADD COLUMN IF NOT EXISTS sale_id INTEGER REFERENCES sales(id) ON DELETE CASCADE;

      -- Foto del desglose de cada venta: no se recalcula si cambian los porcentajes.
      CREATE TABLE IF NOT EXISTS sale_breakdowns (
        sale_id INTEGER PRIMARY KEY REFERENCES sales(id) ON DELETE CASCADE,
        unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
        price NUMERIC(12,2) NOT NULL,
        cost NUMERIC(12,2) NOT NULL,
        commission NUMERIC(12,2) NOT NULL,
        logistics NUMERIC(12,2) NOT NULL,
        other_costs NUMERIC(12,2) NOT NULL,
        tax NUMERIC(12,2) NOT NULL,
        net_profit NUMERIC(12,2) NOT NULL,
        reinvest NUMERIC(12,2) NOT NULL,
        salary NUMERIC(12,2) NOT NULL,
        reserve NUMERIC(12,2) NOT NULL,
        margin_percent NUMERIC(7,2) NOT NULL,
        low_margin BOOLEAN NOT NULL DEFAULT false,
        cost_unknown BOOLEAN NOT NULL DEFAULT false,
        tax_percent NUMERIC(5,2) NOT NULL,
        reinvest_percent NUMERIC(5,2) NOT NULL,
        salary_percent NUMERIC(5,2) NOT NULL,
        reserve_percent NUMERIC(5,2) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Salidas de los sobres que no tienen otra sección: pago de impuestos y
      -- uso de la reserva. Salen de la Caja.
      CREATE TABLE IF NOT EXISTS envelope_movements (
        id SERIAL PRIMARY KEY,
        envelope TEXT NOT NULL,
        amount NUMERIC(12,2) NOT NULL,
        note TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      -- Con to_envelope es un traspaso entre sobres: no sale de la Caja.
      ALTER TABLE envelope_movements ADD COLUMN IF NOT EXISTS to_envelope TEXT;

      CREATE TABLE IF NOT EXISTS debts (
        id SERIAL PRIMARY KEY,
        creditor TEXT NOT NULL,
        description TEXT,
        total NUMERIC(10,2) NOT NULL,
        due_date DATE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS debt_payments (
        id SERIAL PRIMARY KEY,
        debt_id INTEGER NOT NULL REFERENCES debts(id) ON DELETE CASCADE,
        amount NUMERIC(10,2) NOT NULL,
        paid_with TEXT NOT NULL DEFAULT 'ganancias',
        note TEXT,
        paid_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Préstamos en cuotas (ej. Crédito Yape Negocio, lib/loans.mjs): lo que te
      -- prestaron, la cuota fija y el primer cobro. total = cuotas × cuota y
      -- due_date = última cuota. funds_investment: el dinero se usó en el negocio
      -- (ya está en compras o "Puse dinero"), así el Plan lo separa de tu dinero
      -- y sus cuotas salen de los sobres de compra en vez de la Reserva.
      ALTER TABLE debts ADD COLUMN IF NOT EXISTS principal NUMERIC(12,2);
      ALTER TABLE debts ADD COLUMN IF NOT EXISTS installments INTEGER;
      ALTER TABLE debts ADD COLUMN IF NOT EXISTS installment_amount NUMERIC(12,2);
      ALTER TABLE debts ADD COLUMN IF NOT EXISTS first_due_date DATE;
      ALTER TABLE debts ADD COLUMN IF NOT EXISTS funds_investment BOOLEAN NOT NULL DEFAULT false;

      -- ---------- Envíos por Shalom (salientes a clientes y entrantes de proveedores) ----------
      CREATE TABLE IF NOT EXISTS shalom_shipments (
        id SERIAL PRIMARY KEY,
        direction TEXT NOT NULL,
        order_number TEXT NOT NULL,
        order_code TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'registrado',
        contact_name TEXT,
        contact_phone TEXT,
        origin TEXT,
        destination TEXT,
        note TEXT,
        web_order_id INTEGER REFERENCES web_orders(id) ON DELETE SET NULL,
        supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (order_number, order_code)
      );
      CREATE INDEX IF NOT EXISTS shalom_shipments_web_order_idx ON shalom_shipments (web_order_id);

      CREATE TABLE IF NOT EXISTS shalom_shipment_events (
        id SERIAL PRIMARY KEY,
        shipment_id INTEGER NOT NULL REFERENCES shalom_shipments(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Lista de compras: lo que piensas comprar, a quién y a cuánto. No mueve
      -- stock ni caja hasta que lo registras como compra. product_name es para
      -- perfumes que todavía no están en el catálogo.
      CREATE TABLE IF NOT EXISTS shopping_list (
        id SERIAL PRIMARY KEY,
        perfume_id INTEGER REFERENCES perfumes(id) ON DELETE CASCADE,
        product_name TEXT,
        supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
        quantity INTEGER NOT NULL DEFAULT 1,
        unit_price NUMERIC(10,2),
        note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Metas de dinero con fecha (ej. juntar S/ 6000 para compras a diciembre).
      -- metric: compras | caja | reserva (lib/goals.mjs).
      CREATE TABLE IF NOT EXISTS goals (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        metric TEXT NOT NULL,
        target NUMERIC(12,2) NOT NULL,
        deadline DATE NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Perfumes dejados a consignación en la boutique (lib/boutique.mjs).
      -- kind: entrega (sale de tu stock) | devolucion (vuelve a tu stock) |
      -- venta (la vendió la boutique: es una venta normal, sale_id).
      CREATE TABLE IF NOT EXISTS consignment_moves (
        id SERIAL PRIMARY KEY,
        kind TEXT NOT NULL,
        perfume_id INTEGER NOT NULL REFERENCES perfumes(id) ON DELETE CASCADE,
        quantity INTEGER NOT NULL,
        unit_price NUMERIC(10,2),
        sale_id INTEGER REFERENCES sales(id) ON DELETE CASCADE,
        note TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      -- La boutique tiene varias sedes: 1, 2… (sus nombres van en boutique_config).
      ALTER TABLE consignment_moves ADD COLUMN IF NOT EXISTS sede SMALLINT NOT NULL DEFAULT 1;
      -- Código de producto para la boutique (ALV001, ALV002…), uno por perfume.
      ALTER TABLE perfumes ADD COLUMN IF NOT EXISTS boutique_code TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS perfumes_boutique_code_key ON perfumes (boutique_code)
        WHERE boutique_code IS NOT NULL;

      -- Informe semanal (lib/weekly-report.js): uno por semana (lunes), con lo
      -- que se envió y si hubo errores con Claude o con el correo.
      CREATE TABLE IF NOT EXISTS weekly_reports (
        id SERIAL PRIMARY KEY,
        week_start DATE NOT NULL UNIQUE,
        subject TEXT NOT NULL,
        html TEXT NOT NULL,
        text TEXT NOT NULL,
        facts JSONB NOT NULL,
        analysis JSONB NOT NULL,
        ai_error TEXT,
        sent_to TEXT,
        sent_at TIMESTAMPTZ,
        send_error TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Meta de cada mes ('YYYY-MM') por indicador: ventas | utilidad | numero | ticket.
      CREATE TABLE IF NOT EXISTS monthly_goals (
        month TEXT NOT NULL,
        metric TEXT NOT NULL,
        target NUMERIC(12,2) NOT NULL,
        PRIMARY KEY (month, metric)
      );

      -- Cambios de stock a mano (Catálogo → Editar): de cuánto a cuánto, quién
      -- y cuándo. Es lo único que mueve el stock sin compra, venta ni entrega.
      CREATE TABLE IF NOT EXISTS stock_adjustments (
        id SERIAL PRIMARY KEY,
        perfume_id INTEGER NOT NULL REFERENCES perfumes(id) ON DELETE CASCADE,
        old_stock INTEGER NOT NULL,
        new_stock INTEGER NOT NULL,
        user_name TEXT,
        user_role TEXT,
        note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS stock_adjustments_perfume_idx ON stock_adjustments (perfume_id, created_at DESC);
    `).catch((error) => {
      // Si falla (p. ej. la base no estaba lista), se reintenta en la próxima
      // llamada en vez de dejar la promesa rechazada cacheada para siempre.
      schemaReady = undefined;
      throw error;
    });
  }
  return schemaReady;
}

// ---------- Perfumes ----------

export async function listPerfumes() {
  await ensureSchema();
  // boutique_price: el precio en la boutique (tienda física) de la última entrega,
  // solo si hoy queda alguno ahí. La tienda lo muestra como «Precio regular».
  const { rows } = await getPool().query(
    `SELECT p.id, p.name, p.brand, p.price, p.compare_price, p.featured, p.notes, p.image_url, p.video_url,
            p.description, p.stock, p.category, p.price_locked, p.volume_ml, p.created_at,
            CASE WHEN b.units > 0 THEN b.last_price END AS boutique_price
     FROM perfumes p
     LEFT JOIN LATERAL (
       SELECT SUM(CASE m.kind WHEN 'entrega' THEN m.quantity ELSE -m.quantity END) AS units,
              (SELECT e.unit_price FROM consignment_moves e
               WHERE e.perfume_id = p.id AND e.kind = 'entrega'
               ORDER BY e.occurred_at DESC, e.id DESC LIMIT 1) AS last_price
       FROM consignment_moves m WHERE m.perfume_id = p.id
     ) b ON true
     ORDER BY p.created_at DESC`,
  );
  return rows;
}

export async function createPerfume({ name, brand, price, imageUrl, videoUrl, description, category, comparePrice, featured, notes }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `INSERT INTO perfumes (name, price, image_url, video_url, description, category, compare_price, featured, notes, brand)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id, name, brand, price, compare_price, featured, notes, image_url, video_url, description, stock, category, created_at`,
    [
      name,
      price,
      imageUrl,
      videoUrl || null,
      description || null,
      category || null,
      comparePrice || null,
      Boolean(featured),
      notes || null,
      brand || null,
    ],
  );
  await relinkAfterPerfumeChange();
  return rows[0];
}

// Un perfume nuevo o renombrado puede ser el que faltaba para precios de
// proveedor cargados antes. Si esto falla, el perfume igual queda guardado.
async function relinkAfterPerfumeChange() {
  try {
    await relinkSupplierPrices();
  } catch (error) {
    console.error('No se pudieron revincular los precios de proveedor:', error);
  }
}

/**
 * Corrige el stock a mano dentro de una transacción y lo anota en
 * stock_adjustments. `edit`: { shown, typed, byName, byRole, note } (ver
 * lib/stock-edit.mjs). Devuelve el cambio hecho o null si no había que tocarlo.
 */
async function applyStockEdit(client, id, edit) {
  const { rows } = await client.query('SELECT name, stock FROM perfumes WHERE id = $1 FOR UPDATE', [id]);
  if (!rows[0]) throw new Error('El perfume no existe.');
  const change = stockChange({ shown: edit.shown, typed: edit.typed, current: rows[0].stock, name: rows[0].name });
  if (!change) return null;
  await client.query('UPDATE perfumes SET stock = $1 WHERE id = $2', [change.to, id]);
  await client.query(
    `INSERT INTO stock_adjustments (perfume_id, old_stock, new_stock, user_name, user_role, note)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, change.from, change.to, edit.byName || null, edit.byRole || null, String(edit.note || '').trim().slice(0, 200) || null],
  );
  return change;
}

/**
 * Guarda "Editar perfume". El stock solo cambia si lo corregiste (`stockEdit`,
 * ver applyStockEdit): guardar otro dato ya no pisa las ventas de mientras.
 */
export async function updatePerfume(
  id,
  { name, brand, price, imageUrl, videoUrl, description, category, comparePrice, featured, notes },
  stockEdit = null,
) {
  await ensureSchema();
  const row = await inTransaction(async (client) => {
    if (stockEdit) await applyStockEdit(client, id, stockEdit);
    const { rows } = await client.query(
      `UPDATE perfumes
       SET name = $1, price = $2, image_url = $3, video_url = $4, description = $5, category = $6,
           compare_price = $8, featured = $9, notes = $10, brand = $11
       WHERE id = $7
       RETURNING id, name, brand, price, compare_price, featured, notes, image_url, video_url, description, stock, category, created_at`,
      [
        name,
        price,
        imageUrl,
        videoUrl || null,
        description || null,
        category || null,
        id,
        comparePrice || null,
        Boolean(featured),
        notes || null,
        brand || null,
      ],
    );
    return rows[0];
  });
  await relinkAfterPerfumeChange();
  return row;
}

/** Solo corrige el stock (por ejemplo, tras un conteo) y lo anota. */
export async function correctPerfumeStock(id, edit) {
  await ensureSchema();
  return inTransaction((client) => applyStockEdit(client, id, edit));
}

/** Los últimos cambios de stock a mano de cada perfume: { [perfumeId]: [...] }. */
export async function listStockAdjustments() {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT id, perfume_id, old_stock, new_stock, user_name, note, created_at
     FROM stock_adjustments ORDER BY created_at DESC, id DESC LIMIT 1000`,
  );
  return groupAdjustments(rows);
}

export async function deletePerfume(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM perfumes WHERE id = $1', [id]);
}

// ---------- Banners del carrusel de inicio ----------

export async function listHeroBanners({ onlyActive = false } = {}) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT id, image_url, alt_text, link_url, position, active, created_at
     FROM hero_banners
     ${onlyActive ? 'WHERE active = true' : ''}
     ORDER BY position ASC, created_at ASC`,
  );
  return rows;
}

export async function createHeroBanner({ imageUrl, altText, linkUrl }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `INSERT INTO hero_banners (image_url, alt_text, link_url, position)
     VALUES ($1, $2, $3, COALESCE((SELECT MAX(position) FROM hero_banners), -1) + 1)
     RETURNING id, image_url, alt_text, link_url, position, active, created_at`,
    [imageUrl, altText, linkUrl || null],
  );
  return rows[0];
}

export async function updateHeroBanner(id, { imageUrl, altText, linkUrl }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `UPDATE hero_banners SET image_url = $1, alt_text = $2, link_url = $3
     WHERE id = $4
     RETURNING id, image_url, alt_text, link_url, position, active, created_at`,
    [imageUrl, altText, linkUrl || null, id],
  );
  return rows[0];
}

export async function setHeroBannerActive(id, active) {
  await ensureSchema();
  const { rows } = await getPool().query(
    'UPDATE hero_banners SET active = $1 WHERE id = $2 RETURNING id, active',
    [active, id],
  );
  return rows[0];
}

export async function deleteHeroBanner(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM hero_banners WHERE id = $1', [id]);
}

/** Intercambia la posición de un banner con la del vecino inmediato (arriba
 * o abajo en la lista), para reordenar sin necesidad de arrastrar y soltar. */
export async function moveHeroBanner(id, direction) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT id, position FROM hero_banners ORDER BY position ASC, created_at ASC',
    );
    const index = rows.findIndex((row) => row.id === id);
    const swapIndex = direction === 'up' ? index - 1 : index + 1;
    if (index === -1 || swapIndex < 0 || swapIndex >= rows.length) {
      await client.query('ROLLBACK');
      return;
    }
    const current = rows[index];
    const swapWith = rows[swapIndex];
    await client.query('UPDATE hero_banners SET position = $1 WHERE id = $2', [
      swapWith.position,
      current.id,
    ]);
    await client.query('UPDATE hero_banners SET position = $1 WHERE id = $2', [
      current.position,
      swapWith.id,
    ]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Pega varias líneas "Nombre: descripción" (una por perfume) y actualiza el
 * campo "Detalle" de cada uno que coincida exactamente (sin distinguir
 * mayúsculas/espacios) con un perfume ya existente en el catálogo. No crea
 * perfumes nuevos ni toca nada más que la descripción. */
export async function bulkUpdatePerfumeDescriptions(rawText) {
  await ensureSchema();
  const perfumes = await listPerfumes();

  const lines = String(rawText || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const updated = [];
  const unmatched = [];

  for (const line of lines) {
    const separatorIndex = line.indexOf(':');
    if (separatorIndex === -1) {
      unmatched.push({ line, reason: 'Falta ":" para separar el nombre de la descripción.' });
      continue;
    }
    const namePart = line.slice(0, separatorIndex).trim();
    const descriptionPart = line.slice(separatorIndex + 1).trim();
    if (!namePart || !descriptionPart) {
      unmatched.push({ line, reason: 'Falta el nombre o la descripción.' });
      continue;
    }

    const match = perfumes.find((p) => p.name.trim().toLowerCase() === namePart.toLowerCase());
    if (!match) {
      unmatched.push({ line, reason: `"${namePart}" no coincide con ningún perfume de tu catálogo.` });
      continue;
    }

    await getPool().query('UPDATE perfumes SET description = $1 WHERE id = $2', [
      descriptionPart,
      match.id,
    ]);
    updated.push({ line, perfumeName: match.name });
  }

  return { updated, unmatched };
}

// ---------- Compras ----------

/**
 * Registra una compra y suma el stock. Precio de venta: con `marginPerUnit`,
 * costo de esta compra + esa ganancia fija; sin él, el precio automático de tu
 * regla (si está activada: solo sube si quedó por debajo de tu margen).
 * `inTransit`: todavía no llega; no suma al almacén hasta marcar «Ya llegó».
 */
export async function createPurchase({ perfumeId, quantity, unitCost, freightCost, marginPerUnit, note, paidWith, inTransit = false }) {
  await ensureSchema();
  const client = await getPool().connect();
  let purchase;
  let newPrice = null;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO purchases (perfume_id, quantity, unit_cost, freight_cost, note, paid_with, in_transit)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, perfume_id, quantity, unit_cost, freight_cost, note, paid_with, in_transit, created_at`,
      [perfumeId, quantity, unitCost, freightCost || 0, note || null, paidWith, Boolean(inTransit)],
    );
    if (!inTransit) await client.query('UPDATE perfumes SET stock = stock + $1 WHERE id = $2', [quantity, perfumeId]);

    if (marginPerUnit !== null && marginPerUnit !== undefined) {
      const landedUnitCost = (quantity * unitCost + (freightCost || 0)) / quantity;
      newPrice = Number((landedUnitCost + marginPerUnit).toFixed(2));
      await client.query('UPDATE perfumes SET price = $1 WHERE id = $2', [newPrice, perfumeId]);
    }

    await client.query('COMMIT');
    purchase = rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  if (newPrice === null) newPrice = await autoPriceAfterCostChange([perfumeId]);
  return { ...purchase, newPrice };
}

/**
 * Un pedido a un proveedor con varios perfumes, en un solo paso. El flete se
 * reparte por unidades. Si el proveedor es nuevo (`supplierName`), se crea.
 * `inTransit`: el pedido todavía no llega; no suma al almacén hasta «Ya llegó».
 */
export async function createPurchaseBatch({ supplierId, supplierName, items, freightTotal, note, paidWith, inTransit = false }) {
  await ensureSchema();
  const client = await getPool().connect();
  const batchId = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const units = items.reduce((sum, i) => sum + i.quantity, 0);
  const freightCents = Math.round((freightTotal || 0) * 100);
  let freightLeft = freightCents;
  try {
    await client.query('BEGIN');
    let supplier = supplierId || null;
    if (!supplier && supplierName) {
      const found = await client.query('SELECT id FROM suppliers WHERE lower(trim(name)) = lower(trim($1)) LIMIT 1', [
        supplierName,
      ]);
      supplier =
        found.rows[0]?.id ||
        (await client.query('INSERT INTO suppliers (name) VALUES ($1) RETURNING id', [supplierName.trim()])).rows[0].id;
    }
    for (const [index, item] of items.entries()) {
      // Flete en céntimos, proporcional a las unidades; el último se lleva el resto.
      const freight = index === items.length - 1 ? freightLeft : Math.round((freightCents * item.quantity) / units);
      freightLeft -= freight;
      await client.query(
        `INSERT INTO purchases (perfume_id, quantity, unit_cost, freight_cost, note, paid_with, supplier_id, batch_id, in_transit)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [item.perfumeId, item.quantity, item.unitCost, freight / 100, note || null, paidWith, supplier, batchId, Boolean(inTransit)],
      );
      if (!inTransit) {
        await client.query('UPDATE perfumes SET stock = stock + $1 WHERE id = $2', [item.quantity, item.perfumeId]);
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  await autoPriceAfterCostChange([...new Set(items.map((i) => i.perfumeId))]);
  return { batchId, count: items.length };
}

// ---------- Lista de compras ----------

export async function listShoppingList() {
  await ensureSchema();
  // Si un perfume anotado como nuevo ya se agregó al catálogo, se enlaza solo.
  await getPool().query(`
    UPDATE shopping_list l SET perfume_id = f.id, product_name = NULL
    FROM perfumes f
    WHERE l.perfume_id IS NULL AND lower(trim(f.name)) = lower(trim(l.product_name))
  `);
  const { rows } = await getPool().query(`
    SELECT l.id, l.perfume_id, COALESCE(f.name, l.product_name) AS name, l.supplier_id, s.name AS supplier_name,
           l.quantity, l.unit_price, l.note, l.created_at, f.stock, f.price AS sale_price, f.image_url
    FROM shopping_list l
    LEFT JOIN perfumes f ON f.id = l.perfume_id
    LEFT JOIN suppliers s ON s.id = l.supplier_id
    ORDER BY l.created_at ASC, l.id ASC
  `);
  return rows.map((r) => ({
    id: r.id,
    perfumeId: r.perfume_id,
    name: r.name,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name,
    quantity: r.quantity,
    unitPrice: r.unit_price == null ? null : Number(r.unit_price),
    note: r.note,
    stock: r.stock,
    salePrice: r.sale_price == null ? null : Number(r.sale_price),
    image: r.image_url,
  }));
}

export async function addShoppingItem({ perfumeId, productName, supplierId, quantity, unitPrice, note }) {
  await ensureSchema();
  // El mismo perfume con el mismo proveedor suma cantidad en vez de repetirse.
  if (perfumeId) {
    const { rows } = await getPool().query(
      `UPDATE shopping_list SET quantity = quantity + $3, unit_price = COALESCE($4, unit_price)
       WHERE id = (SELECT id FROM shopping_list WHERE perfume_id = $1 AND supplier_id IS NOT DISTINCT FROM $2 LIMIT 1)
       RETURNING id`,
      [perfumeId, supplierId, quantity, unitPrice],
    );
    if (rows.length) return rows[0];
  }
  const { rows } = await getPool().query(
    `INSERT INTO shopping_list (perfume_id, product_name, supplier_id, quantity, unit_price, note)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [perfumeId || null, perfumeId ? null : productName, supplierId, quantity, unitPrice, note || null],
  );
  return rows[0];
}

export async function updateShoppingItem(id, { supplierId, quantity, unitPrice }) {
  await ensureSchema();
  await getPool().query(
    'UPDATE shopping_list SET supplier_id = $2, quantity = $3, unit_price = $4 WHERE id = $1',
    [id, supplierId, quantity, unitPrice],
  );
}

export async function deleteShoppingItem(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM shopping_list WHERE id = $1', [id]);
}

// ---------- Boutique (consignación, lib/boutique.mjs) ----------
// Lo que dejas en la boutique sale de tu stock (para no venderlo dos veces en
// la web). Cuando la boutique vende, se registra como una venta a crédito a la
// boutique, con su comisión como costo de la venta. Al pagarte, se cobra el
// saldo y su comisión queda como gasto vinculado a la venta: en la caja entra
// solo lo que te pagó.

const BOUTIQUE_KEY = 'boutique_config';
const BOUTIQUE_PAYMENT_NOTE = 'Pago de la boutique';

export async function getBoutiqueConfig() {
  await ensureSchema();
  const { rows } = await getPool().query('SELECT value FROM settings WHERE key = $1', [BOUTIQUE_KEY]);
  try {
    return normalizeBoutiqueConfig(rows[0] ? JSON.parse(rows[0].value) : {});
  } catch (error) {
    return normalizeBoutiqueConfig({});
  }
}

export async function saveBoutiqueConfig(input) {
  await ensureSchema();
  // Lo que no viene en `input` (por ejemplo, las sedes desde el simulador) se conserva.
  const changes = Object.fromEntries(Object.entries(input).filter(([, value]) => value != null));
  const config = normalizeBoutiqueConfig({ ...(await getBoutiqueConfig()), ...changes });
  await getPool().query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [BOUTIQUE_KEY, JSON.stringify(config)],
  );
  return config;
}

/**
 * Inventario por lugar para el Catálogo: el almacén (el stock de cada perfume)
 * y lo que queda hoy en cada sede de la boutique. `perfumes`: los de
 * listPerfumes(). Devuelve lo de inventoryByPlace más el código ALV de cada perfume.
 */
export async function getInventoryByPlace(perfumes) {
  await ensureSchema();
  const pool = getPool();
  const [config, unitsRes, codesRes] = await Promise.all([
    getBoutiqueConfig(),
    pool.query(
      `SELECT perfume_id, sede, SUM(CASE kind WHEN 'entrega' THEN quantity ELSE -quantity END)::int AS units
       FROM consignment_moves GROUP BY perfume_id, sede`,
    ),
    pool.query('SELECT id, boutique_code FROM perfumes WHERE boutique_code IS NOT NULL'),
  ]);
  const units = unitsRes.rows.map((r) => ({ perfumeId: r.perfume_id, sede: r.sede, units: r.units }));
  const codes = new Map(codesRes.rows.map((r) => [r.id, r.boutique_code]));
  const inventory = inventoryByPlace(perfumes, units, config);
  return { ...inventory, items: inventory.items.map((item) => ({ ...item, code: codes.get(item.id) || null })) };
}

/** Unidades de un perfume que están hoy en una sede de la boutique. */
async function unitsAtBoutique(db, perfumeId, sede) {
  const { rows } = await db.query(
    `SELECT COALESCE(SUM(CASE kind WHEN 'entrega' THEN quantity ELSE -quantity END), 0)::int AS units
     FROM consignment_moves WHERE perfume_id = $1 AND sede = $2`,
    [perfumeId, sede],
  );
  return rows[0].units;
}

/** La sede elegida, validada contra los datos de la boutique. */
function checkSede(config, sede) {
  if (!isValidSede(config, sede)) throw new Error('Elige la sede de la boutique.');
  return Number(sede);
}

/**
 * El código de la boutique del perfume (ALV001…); si todavía no tiene, le da el
 * siguiente libre. El candado evita que dos entregas a la vez tomen el mismo.
 */
async function ensureBoutiqueCode(db, perfumeId) {
  const { rows } = await db.query('SELECT boutique_code FROM perfumes WHERE id = $1', [perfumeId]);
  if (rows[0]?.boutique_code) return rows[0].boutique_code;
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['boutique_code']);
  const existing = await db.query(`SELECT boutique_code FROM perfumes WHERE boutique_code LIKE 'ALV%'`);
  const code = nextBoutiqueCode(existing.rows.map((r) => r.boutique_code));
  await db.query('UPDATE perfumes SET boutique_code = $2 WHERE id = $1', [perfumeId, code]);
  return code;
}

async function lockPerfume(db, perfumeId) {
  const { rows } = await db.query('SELECT name, stock FROM perfumes WHERE id = $1 FOR UPDATE', [perfumeId]);
  if (!rows[0]) throw new Error('El perfume no existe.');
  return rows[0];
}

async function inTransaction(work) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Dejar perfumes en una sede de la boutique: salen de tu stock y el perfume recibe su código ALV. */
export async function deliverToBoutique({ perfumeId, quantity, unitPrice, note, sede }) {
  await ensureSchema();
  const config = await getBoutiqueConfig();
  const where = checkSede(config, sede);
  return inTransaction(async (client) => {
    const perfume = await lockPerfume(client, perfumeId);
    if (perfume.stock < quantity) throw new Error(`Solo tienes ${perfume.stock} de ${perfume.name} en tu stock.`);
    const code = await ensureBoutiqueCode(client, perfumeId);
    await client.query('UPDATE perfumes SET stock = stock - $1 WHERE id = $2', [quantity, perfumeId]);
    await client.query(
      `INSERT INTO consignment_moves (kind, perfume_id, quantity, unit_price, note, sede)
       VALUES ('entrega', $1, $2, $3, $4, $5)`,
      [perfumeId, quantity, unitPrice, note || null, where],
    );
    return { code };
  });
}

/** Una sede de la boutique te devuelve perfumes: vuelven a tu stock. */
export async function returnFromBoutique({ perfumeId, quantity, note, sede }) {
  await ensureSchema();
  const config = await getBoutiqueConfig();
  const where = checkSede(config, sede);
  return inTransaction(async (client) => {
    const perfume = await lockPerfume(client, perfumeId);
    const units = await unitsAtBoutique(client, perfumeId, where);
    if (units < quantity) throw new Error(`En ${sedeName(config, where)} solo hay ${units} de ${perfume.name}.`);
    await client.query('UPDATE perfumes SET stock = stock + $1 WHERE id = $2', [quantity, perfumeId]);
    await client.query(
      `INSERT INTO consignment_moves (kind, perfume_id, quantity, note, sede) VALUES ('devolucion', $1, $2, $3, $4)`,
      [perfumeId, quantity, note || null, where],
    );
  });
}

/**
 * La boutique vendió: venta a crédito a la boutique (te debe hasta que te
 * pague), con su comisión como costo de la venta para que la ganancia sea la real.
 * `date`: 'YYYY-MM-DD' (día en que vendió) o vacío para hoy.
 */
export async function recordBoutiqueSale({ perfumeId, quantity, unitPrice, date, sede }) {
  await ensureSchema();
  const [config, distribution] = await Promise.all([getBoutiqueConfig(), getDistributionConfig()]);
  const where = checkSede(config, sede);
  // El cliente de la venta es la boutique y su sede: "Boutique · Sede 1".
  const customer = `${config.name} · ${sedeName(config, where)}`;
  return inTransaction(async (client) => {
    const perfume = await lockPerfume(client, perfumeId);
    const units = await unitsAtBoutique(client, perfumeId, where);
    if (units < quantity) throw new Error(`En ${sedeName(config, where)} solo hay ${units} de ${perfume.name}.`);
    const { fee } = boutiqueSplit(quantity * unitPrice, null, { feePercent: config.feePercent });
    const { rows } = await client.query(
      `INSERT INTO sales (perfume_id, quantity, unit_price, payment_type, customer_name, sold_by_role, sold_by_name,
         delivered, commission_amount, logistics_cost, other_costs, created_at)
       VALUES ($1, $2, $3, 'credito', $4, 'admin', $4, true, NULL, 0, $5,
         COALESCE(($6::date + time '12:00') AT TIME ZONE 'America/Lima', now()))
       RETURNING id, created_at`,
      [perfumeId, quantity, unitPrice, customer, fee, date || null],
    );
    await client.query(
      `INSERT INTO consignment_moves (kind, perfume_id, quantity, unit_price, sale_id, occurred_at, sede)
       VALUES ('venta', $1, $2, $3, $4, $5, $6)`,
      [perfumeId, quantity, unitPrice, rows[0].id, rows[0].created_at, where],
    );
    await writeBreakdown(client, rows[0].id, { config: distribution });
    return rows[0].id;
  });
}

/**
 * La boutique te pagó estas ventas: se cobra lo que faltaba y su comisión
 * queda como gasto de cada venta. Devuelve cuánto debió entrar a tu caja.
 */
export async function settleBoutiqueSales(saleIds) {
  await ensureSchema();
  return inTransaction(async (client) => {
    let cash = 0;
    let count = 0;
    for (const id of saleIds) {
      const { rows } = await client.query(
        `SELECT s.quantity * s.unit_price AS total, s.other_costs, f.name,
                COALESCE((SELECT SUM(amount) FROM credit_payments WHERE sale_id = s.id), 0) AS paid,
                COALESCE((SELECT SUM(amount) FROM expenses WHERE sale_id = s.id), 0) AS fee_recorded
         FROM sales s
         JOIN perfumes f ON f.id = s.perfume_id
         WHERE s.id = $1 AND EXISTS (SELECT 1 FROM consignment_moves m WHERE m.sale_id = s.id AND m.kind = 'venta')
         FOR UPDATE OF s`,
        [id],
      );
      const sale = rows[0];
      if (!sale) continue;
      const due = settlementOf({ total: sale.total, paid: sale.paid, fee: sale.other_costs, feeRecorded: sale.fee_recorded });
      if (due.balance <= 0) continue;
      await client.query('INSERT INTO credit_payments (sale_id, amount, note) VALUES ($1, $2, $3)', [
        id,
        due.balance,
        BOUTIQUE_PAYMENT_NOTE,
      ]);
      if (due.fee > 0) {
        await client.query(
          `INSERT INTO expenses (description, amount, paid_with, category, sale_id)
           VALUES ($1, $2, 'ganancias', 'otros', $3)`,
          [`Comisión de la boutique: ${sale.name}`, due.fee, id],
        );
      }
      cash += Math.round(due.cash * 100);
      count += 1;
    }
    return { count, cash: cash / 100 };
  });
}

/** Deshace una entrega o devolución anotada por error (las ventas se anulan como venta). */
export async function deleteBoutiqueMove(id) {
  await ensureSchema();
  return inTransaction(async (client) => {
    const { rows } = await client.query(
      'SELECT kind, perfume_id, quantity, sede FROM consignment_moves WHERE id = $1 FOR UPDATE',
      [id],
    );
    const move = rows[0];
    if (!move) return;
    if (move.kind === 'venta') throw new Error('Para quitar una venta, anúlala.');
    const perfume = await lockPerfume(client, move.perfume_id);
    if (move.kind === 'entrega') {
      const units = await unitsAtBoutique(client, move.perfume_id, move.sede);
      if (units < move.quantity) {
        throw new Error(`No se puede: de esa entrega ya se vendieron o devolvieron perfumes (quedan ${units}).`);
      }
      await client.query('UPDATE perfumes SET stock = stock + $1 WHERE id = $2', [move.quantity, move.perfume_id]);
    } else {
      if (perfume.stock < move.quantity) {
        throw new Error(`No se puede: ya no tienes esos ${move.quantity} de ${perfume.name} en tu stock.`);
      }
      await client.query('UPDATE perfumes SET stock = stock - $1 WHERE id = $2', [move.quantity, move.perfume_id]);
    }
    await client.query('DELETE FROM consignment_moves WHERE id = $1', [id]);
  });
}

/**
 * Corrige una entrega a la boutique: cantidad, precio, sede y (si se pasa) el
 * día. Tu stock de la web y el de la sede se ajustan solos. No deja quitar
 * unidades que la boutique ya vendió o devolvió.
 */
export async function updateBoutiqueDelivery(id, { quantity, unitPrice, sede, date }) {
  await ensureSchema();
  const config = await getBoutiqueConfig();
  const where = checkSede(config, sede);
  return inTransaction(async (client) => {
    const { rows } = await client.query(
      'SELECT kind, perfume_id, quantity, sede FROM consignment_moves WHERE id = $1 FOR UPDATE',
      [id],
    );
    const move = rows[0];
    if (!move || move.kind !== 'entrega') throw new Error('Esa entrega ya no existe.');
    const perfume = await lockPerfume(client, move.perfume_id);
    // Lo que queda en la sede anterior sin esta entrega (negativo = ya se vendió o devolvió parte de ella).
    const rest = (await unitsAtBoutique(client, move.perfume_id, move.sede)) - move.quantity;
    if (where === move.sede && rest + quantity < 0) {
      throw new Error(`No se puede: de ${perfume.name} ya se vendieron o devolvieron ${-rest} en esta sede; deja al menos ${-rest}.`);
    }
    if (where !== move.sede && rest < 0) {
      throw new Error(`No se puede cambiar de sede: de esa entrega ya se vendieron o devolvieron perfumes en ${sedeName(config, move.sede)}.`);
    }
    // Si dejas más, salen de tu stock de la web; si dejas menos, vuelven.
    const extra = quantity - move.quantity;
    if (extra > perfume.stock) throw new Error(`Solo tienes ${perfume.stock} más de ${perfume.name} en tu stock.`);
    await client.query('UPDATE perfumes SET stock = stock - $1 WHERE id = $2', [extra, move.perfume_id]);
    await client.query(
      `UPDATE consignment_moves
       SET quantity = $2, unit_price = $3, sede = $4,
           occurred_at = COALESCE(($5::date + time '12:00') AT TIME ZONE 'America/Lima', occurred_at)
       WHERE id = $1`,
      [id, quantity, unitPrice, where, date || null],
    );
  });
}

/** Todo lo de la boutique: qué tiene, qué vendió, cuánto te debe y los movimientos. */
export async function getBoutiqueBoard() {
  await ensureSchema();
  const pool = getPool();
  const [config, pricing, distribution, movesRes, salesRes, codesRes] = await Promise.all([
    getBoutiqueConfig(),
    getPricingPlan(),
    getDistributionConfig(),
    pool.query(`
      SELECT m.id, m.kind, m.perfume_id, m.quantity, m.unit_price, m.sale_id, m.note, m.occurred_at, m.sede,
             f.name, f.boutique_code
      FROM consignment_moves m JOIN perfumes f ON f.id = m.perfume_id
      ORDER BY m.occurred_at DESC, m.id DESC
    `),
    pool.query(`
      SELECT s.id, s.perfume_id, f.name, s.quantity, s.unit_price, s.other_costs, s.created_at, m.sede,
             s.quantity * s.unit_price AS total, b.net_profit,
             COALESCE((SELECT SUM(amount) FROM credit_payments WHERE sale_id = s.id), 0) AS paid,
             COALESCE((SELECT SUM(amount) FROM expenses WHERE sale_id = s.id), 0) AS fee_recorded
      FROM consignment_moves m
      JOIN sales s ON s.id = m.sale_id
      JOIN perfumes f ON f.id = s.perfume_id
      LEFT JOIN sale_breakdowns b ON b.sale_id = s.id
      WHERE m.kind = 'venta'
      ORDER BY s.created_at DESC, s.id DESC
    `),
    pool.query('SELECT id, boutique_code FROM perfumes WHERE boutique_code IS NOT NULL'),
  ]);

  const n = (value) => Math.round(Number(value || 0) * 100) / 100;
  const codes = new Map(codesRes.rows.map((r) => [r.id, r.boutique_code]));
  const catalog = pricing.items.map((item) => ({
    id: item.id,
    name: item.name,
    price: item.price,
    cost: item.cost,
    costSource: item.costSource,
    stock: item.stock,
    code: codes.get(item.id) || null,
  }));
  const byId = new Map(catalog.map((item) => [item.id, item]));
  const moves = movesRes.rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    perfumeId: r.perfume_id,
    name: r.name,
    // Código con la sede: ALV001-AMA (el del perfume + las letras de la sede).
    code: sedeProductCode(r.boutique_code, config, r.sede) || null,
    sede: r.sede,
    quantity: r.quantity,
    unitPrice: r.unit_price == null ? null : Number(r.unit_price),
    saleId: r.sale_id,
    note: r.note,
    occurredAt: r.occurred_at,
  }));
  // Precio acordado: el de la última entrega de cada perfume en cada sede.
  const agreedPrice = new Map();
  for (const move of moves) {
    const key = `${move.sede}:${move.perfumeId}`;
    if (move.kind === 'entrega' && move.unitPrice != null && !agreedPrice.has(key)) agreedPrice.set(key, move.unitPrice);
  }
  const stock = boutiqueStock(moves)
    .map((row) => {
      const move = moves.find((m) => m.perfumeId === row.perfumeId && m.sede === row.sede);
      // Sus entregas en esta sede (la primera es la más reciente): para «Editar».
      const delivered = moves.filter((m) => m.kind === 'entrega' && m.perfumeId === row.perfumeId && m.sede === row.sede);
      return {
        ...row,
        sedeName: sedeName(config, row.sede),
        name: move?.name || '',
        code: move?.code || null,
        lastDelivery: delivered[0]
          ? { id: delivered[0].id, quantity: delivered[0].quantity, unitPrice: delivered[0].unitPrice, occurredAt: delivered[0].occurredAt, sede: row.sede }
          : null,
        deliveryCount: delivered.length,
        price: agreedPrice.get(`${row.sede}:${row.perfumeId}`) ?? null,
        cost: byId.get(row.perfumeId)?.cost ?? null,
      };
    })
    .sort((a, b) => a.sede - b.sede || b.atBoutique - a.atBoutique || a.name.localeCompare(b.name, 'es'));
  // Todo lo que dejaste en cada sede (y lo que te devolvió), para el Excel de entrega.
  const deliveries = moves
    .filter((m) => m.kind === 'entrega')
    .map((m) => ({
      sede: m.sede,
      occurredAt: m.occurredAt,
      perfumeId: m.perfumeId,
      code: m.code,
      name: m.name,
      quantity: m.quantity,
      unitPrice: m.unitPrice,
    }));
  const returns = moves
    .filter((m) => m.kind === 'devolucion')
    .map((m) => ({ sede: m.sede, occurredAt: m.occurredAt, perfumeId: m.perfumeId, quantity: m.quantity }));

  const sales = salesRes.rows.map((r) => {
    const due = settlementOf({ total: r.total, paid: r.paid, fee: r.other_costs, feeRecorded: r.fee_recorded });
    return {
      id: r.id,
      perfumeId: r.perfume_id,
      name: r.name,
      sede: r.sede,
      sedeName: sedeName(config, r.sede),
      quantity: r.quantity,
      unitPrice: Number(r.unit_price),
      total: n(r.total),
      fee: n(r.other_costs),
      profit: r.net_profit == null ? null : n(r.net_profit),
      createdAt: r.created_at,
      pending: due.balance > 0,
      due,
    };
  });
  const pending = sales.filter((s) => s.pending);
  const sum = (list, pick) => n(list.reduce((total, item) => total + (Number(pick(item)) || 0), 0));

  return {
    config,
    rounding: pricing.config.rounding,
    rates: pricing.rates,
    taxPercent: distribution.taxPercent,
    catalog,
    stock,
    sales,
    pending,
    deliveries,
    returns,
    sedes: config.sedes.map((name, index) => {
      const rows = stock.filter((row) => row.sede === index + 1);
      return {
        id: index + 1,
        name,
        units: rows.reduce((total, row) => total + Math.max(row.atBoutique, 0), 0),
        value: sum(rows, (row) => Math.max(row.atBoutique, 0) * (row.price || 0)),
      };
    }),
    moves: moves.slice(0, 60).map((m) => ({ ...m, sedeName: sedeName(config, m.sede) })),
    totals: {
      units: stock.reduce((total, row) => total + Math.max(row.atBoutique, 0), 0),
      value: sum(stock, (row) => Math.max(row.atBoutique, 0) * (row.price || 0)),
      owed: sum(pending, (s) => s.due.cash),
      soldTotal: sum(sales, (s) => s.total),
      fees: sum(sales, (s) => s.fee),
      profit: sum(sales, (s) => s.profit),
      count: sales.reduce((total, s) => total + s.quantity, 0),
    },
  };
}

// ---------- Informe semanal ----------

const WEEKLY_COLUMNS = `id, to_char(week_start, 'YYYY-MM-DD') AS week_start, subject, html, text, facts, analysis,
  ai_error, sent_to, sent_at, send_error, created_at`;

/** Guarda (o reemplaza) el informe de una semana. */
export async function saveWeeklyReport({ weekStart, subject, html, text, facts, analysis, aiError }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `INSERT INTO weekly_reports (week_start, subject, html, text, facts, analysis, ai_error)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (week_start) DO UPDATE SET subject = EXCLUDED.subject, html = EXCLUDED.html, text = EXCLUDED.text,
       facts = EXCLUDED.facts, analysis = EXCLUDED.analysis, ai_error = EXCLUDED.ai_error, send_error = NULL,
       created_at = now()
     RETURNING ${WEEKLY_COLUMNS}`,
    [weekStart, subject, html, text, JSON.stringify(facts), JSON.stringify(analysis), aiError || null],
  );
  return rows[0];
}

export async function markWeeklyReportSent(id, { sentTo, error }) {
  await ensureSchema();
  await getPool().query(
    `UPDATE weekly_reports SET sent_to = $2, sent_at = CASE WHEN $3::text IS NULL THEN now() ELSE sent_at END,
       send_error = $3 WHERE id = $1`,
    [id, sentTo || null, error || null],
  );
}

export async function getWeeklyReportByWeek(weekStart) {
  await ensureSchema();
  const { rows } = await getPool().query(`SELECT ${WEEKLY_COLUMNS} FROM weekly_reports WHERE week_start = $1`, [weekStart]);
  return rows[0] || null;
}

export async function getWeeklyReport(id) {
  await ensureSchema();
  const { rows } = await getPool().query(`SELECT ${WEEKLY_COLUMNS} FROM weekly_reports WHERE id = $1`, [id]);
  return rows[0] || null;
}

/** Los últimos informes, del más nuevo al más antiguo (sin el HTML, para la lista). */
export async function listWeeklyReports(limit = 12) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT id, to_char(week_start, 'YYYY-MM-DD') AS week_start, subject, ai_error, sent_to, sent_at, send_error, created_at
     FROM weekly_reports ORDER BY week_start DESC LIMIT $1`,
    [limit],
  );
  return rows;
}

// ---------- Metas ----------

export async function listGoals() {
  await ensureSchema();
  const { rows } = await getPool().query(
    "SELECT id, title, metric, target, to_char(deadline, 'YYYY-MM-DD') AS deadline FROM goals ORDER BY deadline, id",
  );
  return rows.map((r) => ({ ...r, target: Number(r.target) }));
}

export async function createGoal({ title, metric, target, deadline }) {
  await ensureSchema();
  await getPool().query('INSERT INTO goals (title, metric, target, deadline) VALUES ($1, $2, $3, $4)', [
    title,
    metric,
    target,
    deadline,
  ]);
}

export async function updateGoal(id, { title, metric, target, deadline }) {
  await ensureSchema();
  await getPool().query('UPDATE goals SET title = $2, metric = $3, target = $4, deadline = $5 WHERE id = $1', [
    id,
    title,
    metric,
    target,
    deadline,
  ]);
}

export async function deleteGoal(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM goals WHERE id = $1', [id]);
}

/** Metas mensuales desde `fromMonth` ('YYYY-MM'): { 'YYYY-MM': { ventas: 3000, ... } }. */
export async function listMonthlyGoals(fromMonth) {
  await ensureSchema();
  const { rows } = await getPool().query('SELECT month, metric, target FROM monthly_goals WHERE month >= $1', [fromMonth]);
  const byMonth = {};
  for (const r of rows) (byMonth[r.month] ||= {})[r.metric] = Number(r.target);
  return byMonth;
}

/** Guarda las metas de un mes; un valor vacío borra esa meta. */
export async function saveMonthlyGoals(month, targets) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    for (const [metric, target] of Object.entries(targets)) {
      if (target == null) {
        await client.query('DELETE FROM monthly_goals WHERE month = $1 AND metric = $2', [month, metric]);
      } else {
        await client.query(
          `INSERT INTO monthly_goals (month, metric, target) VALUES ($1, $2, $3)
           ON CONFLICT (month, metric) DO UPDATE SET target = EXCLUDED.target`,
          [month, metric, target],
        );
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Pasa a Compras lo que la lista tiene de un proveedor (solo perfumes del
 * catálogo con precio): suma stock, registra el gasto y los quita de la lista.
 */
export async function buyShoppingList({ supplierId, freightTotal, note }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT id, perfume_id, quantity, unit_price FROM shopping_list
     WHERE supplier_id = $1 AND perfume_id IS NOT NULL AND unit_price IS NOT NULL`,
    [supplierId],
  );
  if (rows.length === 0) throw new Error('No hay perfumes del catálogo con precio para este proveedor.');
  const items = rows.map((r) => ({ perfumeId: r.perfume_id, quantity: r.quantity, unitCost: Number(r.unit_price) }));
  const result = await createPurchaseBatch({ supplierId, items, freightTotal, note, paidWith: 'ganancias' });
  await getPool().query('DELETE FROM shopping_list WHERE id = ANY($1::int[])', [rows.map((r) => r.id)]);
  return result;
}

/** Precio más bajo que te da cada proveedor por perfume: { [supplierId]: { [perfumeId]: precio } }. */
export async function listSupplierPriceMap() {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT supplier_id, perfume_id, MIN(price) AS price FROM supplier_prices
     WHERE perfume_id IS NOT NULL GROUP BY supplier_id, perfume_id`,
  );
  const map = {};
  for (const r of rows) (map[r.supplier_id] ||= {})[r.perfume_id] = Number(r.price);
  return map;
}

/**
 * Edita una compra. `inTransit` (opcional): marcarla «En camino» saca sus
 * unidades del almacén; desmarcarla (llegó) las suma. Sin él, no cambia.
 */
export async function updatePurchase(id, { quantity, unitCost, freightCost, marginPerUnit, note, paidWith, supplierId, inTransit }) {
  await ensureSchema();
  const client = await getPool().connect();
  let result;
  try {
    await client.query('BEGIN');
    const { rows: existingRows } = await client.query(
      'SELECT perfume_id, quantity, not_received, in_transit FROM purchases WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (existingRows.length === 0) {
      throw new Error('La compra no existe.');
    }
    const existing = existingRows[0];
    const perfumeId = existing.perfume_id;
    const nowInTransit = inTransit === undefined ? existing.in_transit : Boolean(inTransit);

    if (existing.not_received && Number(existing.quantity) !== quantity) {
      throw new Error('Esta compra está marcada como «No llegó»: desmárcala antes de cambiar la cantidad.');
    }
    if (existing.not_received && nowInTransit) {
      throw new Error('Esta compra está marcada como «No llegó»: desmárcala antes de ponerla «En camino».');
    }
    const delta = purchaseStockDelta(
      { quantity: Number(existing.quantity), inTransit: existing.in_transit, notReceived: existing.not_received },
      { quantity, inTransit: nowInTransit, notReceived: existing.not_received },
    );
    if (delta !== 0) {
      const { rows: perfumeRows } = await client.query(
        'SELECT name, stock FROM perfumes WHERE id = $1 FOR UPDATE',
        [perfumeId],
      );
      const { name, stock } = perfumeRows[0];
      if (stock + delta < 0) {
        throw new Error(
          nowInTransit && !existing.in_transit
            ? `${name} tiene ${stock} en el almacén: no se pueden sacar ${Number(existing.quantity)} para dejarlos «En camino».`
            : 'No se puede reducir la cantidad: ya se vendieron unidades de este lote de compra.',
        );
      }
      await client.query('UPDATE perfumes SET stock = stock + $1 WHERE id = $2', [delta, perfumeId]);
    }

    // arrived_at: si deja de estar en camino, llegó ahora; si vuelve a estar en camino, se borra.
    const { rows } = await client.query(
      `UPDATE purchases SET quantity = $1, unit_cost = $2, freight_cost = $3, note = $4, paid_with = $5,
              supplier_id = CASE WHEN $7::boolean THEN $8::int ELSE supplier_id END,
              arrived_at = CASE WHEN $9::boolean THEN NULL WHEN in_transit THEN now() ELSE arrived_at END,
              in_transit = $9::boolean
       WHERE id = $6
       RETURNING id, perfume_id, quantity, unit_cost, freight_cost, note, paid_with, in_transit, created_at`,
      [quantity, unitCost, freightCost || 0, note || null, paidWith, id, supplierId !== undefined, supplierId || null, nowInTransit],
    );

    let newPrice = null;
    if (marginPerUnit !== null && marginPerUnit !== undefined) {
      const landedUnitCost = (quantity * unitCost + (freightCost || 0)) / quantity;
      newPrice = Number((landedUnitCost + marginPerUnit).toFixed(2));
      await client.query('UPDATE perfumes SET price = $1 WHERE id = $2', [newPrice, perfumeId]);
    }

    await client.query('COMMIT');
    result = { ...rows[0], newPrice };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  if (result.newPrice === null) result.newPrice = await autoPriceAfterCostChange([result.perfume_id]);
  return result;
}

export async function deletePurchase(id) {
  await ensureSchema();
  const client = await getPool().connect();
  let perfumeIdOfPurchase;
  try {
    await client.query('BEGIN');
    const { rows: purchaseRows } = await client.query(
      'SELECT perfume_id, quantity, not_received, in_transit FROM purchases WHERE id = $1',
      [id],
    );
    if (purchaseRows.length === 0) {
      throw new Error('La compra no existe.');
    }
    const { perfume_id: perfumeId, quantity, not_received: notReceived, in_transit: inTransit } = purchaseRows[0];

    // Una compra que no llegó (o que sigue en camino) no está en el stock: borrarla no resta nada.
    const inStock = !notReceived && !inTransit;
    if (inStock) {
      const { rows: perfumeRows } = await client.query(
        'SELECT stock FROM perfumes WHERE id = $1 FOR UPDATE',
        [perfumeId],
      );
      if (perfumeRows[0].stock - quantity < 0) {
        throw new Error('No se puede eliminar: ya se vendieron unidades de este lote de compra.');
      }
    }

    await client.query('DELETE FROM purchases WHERE id = $1', [id]);
    if (inStock) {
      await client.query('UPDATE perfumes SET stock = stock - $1 WHERE id = $2', [quantity, perfumeId]);
    }
    await client.query('COMMIT');
    perfumeIdOfPurchase = perfumeId;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  // Sin esa compra el costo promedio cambia: el precio automático se revisa (solo sube).
  await autoPriceAfterCostChange([perfumeIdOfPurchase]);
}

/**
 * Marca una compra como "No llegó" (estafa o pedido perdido) o la desmarca.
 * El dinero sí salió, así que sigue contando en la caja y en "Tu dinero";
 * pero deja de ser mercadería: no entra al costo promedio y se suma a las
 * pérdidas. Con `removeStock`, saca esas unidades del stock (si ya las bajaste
 * a mano, no). Al desmarcarla se devuelven al stock solo si se sacaron aquí.
 */
export async function setPurchaseNotReceived(id, { notReceived, removeStock = false }) {
  await ensureSchema();
  const client = await getPool().connect();
  let perfumeId;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT perfume_id, quantity, not_received, not_received_stock, in_transit FROM purchases WHERE id = $1 FOR UPDATE',
      [id],
    );
    const purchase = rows[0];
    if (!purchase) throw new Error('La compra no existe.');
    perfumeId = purchase.perfume_id;
    if (notReceived && purchase.in_transit) {
      // Estaba en camino: no está en el almacén, no hay nada que sacar. Queda
      // como «sacada del stock» para que, si al final llega, «Sí llegó» la sume.
      await client.query(
        `UPDATE purchases SET not_received = true, not_received_stock = true, not_received_at = now(),
                in_transit = false WHERE id = $1`,
        [id],
      );
    } else if (notReceived) {
      if (purchase.not_received) throw new Error('Esta compra ya está marcada como «No llegó».');
      if (removeStock) {
        const { rows: stockRows } = await client.query('SELECT name, stock FROM perfumes WHERE id = $1 FOR UPDATE', [
          perfumeId,
        ]);
        if (stockRows[0].stock < purchase.quantity) {
          throw new Error(
            `${stockRows[0].name} tiene ${stockRows[0].stock} en stock: no se pueden sacar ${purchase.quantity}. Si ya lo bajaste a mano, desmarca «Sacar del stock».`,
          );
        }
        await client.query('UPDATE perfumes SET stock = stock - $1 WHERE id = $2', [purchase.quantity, perfumeId]);
      }
      await client.query(
        'UPDATE purchases SET not_received = true, not_received_stock = $1, not_received_at = now() WHERE id = $2',
        [Boolean(removeStock), id],
      );
    } else {
      if (!purchase.not_received) throw new Error('Esta compra no está marcada como «No llegó».');
      if (purchase.not_received_stock) {
        await client.query('UPDATE perfumes SET stock = stock + $1 WHERE id = $2', [purchase.quantity, perfumeId]);
      }
      // Si sus unidades vuelven al almacén ahora, llegaron hoy.
      await client.query(
        `UPDATE purchases SET not_received = false, not_received_stock = false, not_received_at = NULL,
                arrived_at = CASE WHEN not_received_stock THEN COALESCE(arrived_at, now()) ELSE arrived_at END
         WHERE id = $1`,
        [id],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * «Ya llegó»: las compras en camino entran al almacén (suman su cantidad al
 * stock) con la fecha de hoy como llegada. Varias a la vez = un pedido entero.
 */
export async function markPurchasesArrived(ids) {
  await ensureSchema();
  return inTransaction(async (client) => {
    const { rows } = await client.query(
      'SELECT id, perfume_id, quantity FROM purchases WHERE id = ANY($1::int[]) AND in_transit ORDER BY id FOR UPDATE',
      [ids],
    );
    if (rows.length === 0) throw new Error('Esa compra ya estaba marcada como llegada.');
    for (const r of rows) {
      await client.query('UPDATE perfumes SET stock = stock + $1 WHERE id = $2', [r.quantity, r.perfume_id]);
    }
    await client.query('UPDATE purchases SET in_transit = false, arrived_at = now() WHERE id = ANY($1::int[])', [
      rows.map((r) => r.id),
    ]);
    return { count: rows.length, units: rows.reduce((sum, r) => sum + Number(r.quantity), 0) };
  });
}

/** Unidades en camino de cada perfume: { [perfumeId]: unidades }. */
export async function listInTransitUnits() {
  await ensureSchema();
  const { rows } = await getPool().query(
    'SELECT perfume_id, SUM(quantity)::int AS units FROM purchases WHERE in_transit GROUP BY perfume_id',
  );
  return Object.fromEntries(rows.map((r) => [r.perfume_id, r.units]));
}

/**
 * Precio de compra de cada perfume (solo para el panel, nunca para la tienda):
 * costo promedio con flete, última compra (costo, fecha y nota/proveedor) y
 * unidades compradas. Si nunca lo compraste: el precio por mayor más barato
 * de tus proveedores. Devuelve { [perfumeId]: { avgCost, lastCost, ... } }.
 */
export async function listPurchaseCosts() {
  await ensureSchema();
  const [{ rows }, comparison] = await Promise.all([
    getPool().query(`
      SELECT DISTINCT ON (p.perfume_id) p.perfume_id,
             (p.quantity * p.unit_cost + p.freight_cost) / p.quantity AS last_cost,
             p.created_at AS last_date, p.note AS last_note,
             agg.avg_cost, agg.units
      FROM purchases p
      JOIN (
        SELECT perfume_id, SUM(quantity * unit_cost + freight_cost) / NULLIF(SUM(quantity), 0) AS avg_cost,
               SUM(quantity)::int AS units
        FROM purchases WHERE NOT not_received GROUP BY perfume_id
      ) agg ON agg.perfume_id = p.perfume_id
      WHERE NOT p.not_received
      ORDER BY p.perfume_id, p.created_at DESC, p.id DESC
    `),
    listPriceComparison(),
  ]);
  const round = (value) => (value == null ? null : Math.round(Number(value) * 100) / 100);
  const costs = {};
  for (const r of rows) {
    costs[r.perfume_id] = {
      avgCost: round(r.avg_cost),
      lastCost: round(r.last_cost),
      lastDate: r.last_date,
      lastNote: r.last_note || null,
      units: r.units,
      supplier: null,
    };
  }
  // Sin compras registradas: el precio por mayor más barato de tus proveedores.
  for (const row of comparison) {
    if (row.unlinked || row.perfumeId == null || costs[row.perfumeId]) continue;
    const best = bestWholesaleOption(row.options, 'mayor');
    if (best) {
      costs[row.perfumeId] = {
        avgCost: null,
        lastCost: null,
        lastDate: null,
        lastNote: null,
        units: 0,
        supplier: { price: round(best.price), name: best.supplierName, tier: best.tierLabel },
      };
    }
  }
  return costs;
}

/**
 * Todo el dinero que pusiste de tu bolsillo, movimiento por movimiento:
 * compras, gastos y pagos de deuda marcados "de tu bolsillo" (registros de
 * antes de la caja única) y cada "Puse dinero". Es lo que suma "Pusiste tú".
 */
export async function listOwnMoney() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT 'compra' AS kind, p.id, p.created_at AS t,
           f.name || ' × ' || p.quantity || COALESCE(' · ' || NULLIF(p.note, ''), '')
             || CASE WHEN p.not_received THEN ' · no llegó (pérdida)' ELSE '' END
             || CASE WHEN p.in_transit THEN ' · en camino' ELSE '' END AS detail,
           p.quantity * p.unit_cost + p.freight_cost AS amount, NULL AS purpose,
           -- La nota tal cual, para editar un «Puse dinero» desde Tu dinero.
           NULL::text AS note
    FROM purchases p JOIN perfumes f ON f.id = p.perfume_id
    WHERE p.paid_with = 'capital'
    UNION ALL
    SELECT 'gasto', id, created_at, description || COALESCE(' · ' || NULLIF(note, ''), ''), amount, category, NULL
    FROM expenses WHERE paid_with = 'capital'
    UNION ALL
    SELECT 'deuda', p.id, p.paid_at, d.creditor || COALESCE(' · ' || NULLIF(p.note, ''), ''), p.amount, NULL, NULL
    FROM debt_payments p JOIN debts d ON d.id = p.debt_id
    WHERE p.paid_with = 'capital'
    UNION ALL
    SELECT 'aporte', id, occurred_at, COALESCE(NULLIF(note, ''), 'Sin nota'), amount, purpose, note
    FROM cash_movements WHERE kind = 'aporte'
    ORDER BY 3 DESC
  `);
  return rows.map((r) => ({ ...r, amount: Math.round(Number(r.amount) * 100) / 100 }));
}

export async function listPurchases() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT p.id, p.perfume_id, p.quantity, p.unit_cost, p.freight_cost, p.note, p.paid_with, p.created_at,
           p.not_received, p.not_received_stock, p.in_transit, p.arrived_at,
           p.supplier_id, p.batch_id, s.name AS supplier_name,
           f.name AS perfume_name,
           (p.quantity * p.unit_cost) + p.freight_cost AS total_cost,
           ((p.quantity * p.unit_cost) + p.freight_cost) / p.quantity AS landed_unit_cost
    FROM purchases p
    JOIN perfumes f ON f.id = p.perfume_id
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    ORDER BY p.created_at DESC, p.id
  `);
  return rows;
}

// ---------- Gastos extras ----------

export async function createExpense({ description, amount, note, paidWith, category }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `INSERT INTO expenses (description, amount, note, paid_with, category)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, description, amount, note, paid_with, category, created_at`,
    [description, amount, note || null, paidWith, category || guessExpenseCategory(description)],
  );
  return rows[0];
}

export async function listExpenses() {
  await ensureSchema();
  // Los gastos registrados antes de existir las categorías se clasifican una
  // sola vez según su descripción (se pueden corregir editándolos).
  const { rows: pending } = await getPool().query(
    'SELECT id, description FROM expenses WHERE category IS NULL',
  );
  for (const row of pending) {
    await getPool().query('UPDATE expenses SET category = $1 WHERE id = $2', [
      guessExpenseCategory(row.description),
      row.id,
    ]);
  }
  const { rows } = await getPool().query(
    'SELECT id, description, amount, note, paid_with, category, created_at FROM expenses ORDER BY created_at DESC',
  );
  return rows;
}

export async function updateExpense(id, { description, amount, note, paidWith, category }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `UPDATE expenses SET description = $1, amount = $2, note = $3, paid_with = $4, category = $5
     WHERE id = $6
     RETURNING id, description, amount, note, paid_with, category, created_at`,
    [description, amount, note || null, paidWith, category || guessExpenseCategory(description), id],
  );
  return rows[0];
}

export async function deleteExpense(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM expenses WHERE id = $1', [id]);
}

// ---------- Pérdidas de producto ----------

/** Descuenta el stock y guarda la pérdida valorizada al costo promedio de compra. */
export async function createStockLoss({ perfumeId, quantity, reason, note, occurredAt }) {
  await ensureSchema();
  if (!LOSS_REASONS[reason]) throw new Error('Elige el motivo de la pérdida.');
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: perfumeRows } = await client.query(
      'SELECT name, stock FROM perfumes WHERE id = $1 FOR UPDATE',
      [perfumeId],
    );
    const perfume = perfumeRows[0];
    if (!perfume) throw new Error('El perfume no existe.');
    if (perfume.stock < quantity) {
      throw new Error(`Solo tienes ${perfume.stock} unidad(es) de ${perfume.name} en stock.`);
    }
    const { rows: costRows } = await client.query(
      `SELECT COALESCE(SUM(quantity * unit_cost + freight_cost) / NULLIF(SUM(quantity), 0), 0) AS avg_cost
       FROM purchases WHERE perfume_id = $1 AND NOT not_received`,
      [perfumeId],
    );
    const unitCost = Math.round(Number(costRows[0].avg_cost) * 100) / 100;
    const { rows } = await client.query(
      `INSERT INTO stock_losses (perfume_id, quantity, unit_cost, reason, note, occurred_at)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6::timestamptz, now()))
       RETURNING id`,
      [perfumeId, quantity, unitCost, reason, note || null, occurredAt || null],
    );
    await client.query('UPDATE perfumes SET stock = stock - $1 WHERE id = $2', [quantity, perfumeId]);
    await client.query('COMMIT');
    return rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function listStockLosses() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT l.id, l.perfume_id, l.quantity, l.unit_cost, l.reason, l.note, l.occurred_at,
           f.name AS perfume_name, l.quantity * l.unit_cost AS total_cost
    FROM stock_losses l
    JOIN perfumes f ON f.id = l.perfume_id
    ORDER BY l.occurred_at DESC, l.id DESC
  `);
  return rows;
}

/** Elimina una pérdida registrada por error y devuelve las unidades al stock. */
export async function deleteStockLoss(id) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'DELETE FROM stock_losses WHERE id = $1 RETURNING perfume_id, quantity',
      [id],
    );
    if (rows[0]) {
      await client.query('UPDATE perfumes SET stock = stock + $1 WHERE id = $2', [
        rows[0].quantity,
        rows[0].perfume_id,
      ]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// ---------- Caja: aportes de capital y retiros ----------

export const CASH_KINDS = ['aporte', 'retiro'];

export async function createCashMovement({ kind, amount, note, occurredAt, purpose }) {
  await ensureSchema();
  if (!CASH_KINDS.includes(kind)) throw new Error('Tipo de movimiento no válido.');
  const { rows } = await getPool().query(
    `INSERT INTO cash_movements (kind, amount, note, occurred_at, purpose)
     VALUES ($1, $2, $3, COALESCE($4::timestamptz, now()), $5)
     RETURNING id, kind, amount, note, purpose, occurred_at, created_at`,
    [kind, amount, note || null, occurredAt || null, purpose || null],
  );
  return rows[0];
}

export async function listCashMovements() {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT id, kind, amount, note, purpose, occurred_at, created_at
     FROM cash_movements ORDER BY occurred_at DESC, id DESC`,
  );
  return rows;
}

export async function deleteCashMovement(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM cash_movements WHERE id = $1', [id]);
}

/**
 * Corrige un movimiento de tu dinero del tipo indicado: monto, para qué, nota y,
 * si se pasa, la fecha. Solo cambia uno de ese tipo: un «Puse dinero» no se
 * vuelve «Saqué para mí».
 */
export async function updateCashMovement(id, { kind, amount, note, purpose, occurredAt }) {
  await ensureSchema();
  if (!CASH_KINDS.includes(kind)) throw new Error('Tipo de movimiento no válido.');
  const { rows } = await getPool().query(
    `UPDATE cash_movements
     SET amount = $3, note = $4, purpose = $5, occurred_at = COALESCE($6::timestamptz, occurred_at)
     WHERE id = $1 AND kind = $2
     RETURNING id`,
    [id, kind, amount, note || null, purpose || null, occurredAt || null],
  );
  if (!rows[0]) throw new Error('Ese movimiento ya no existe.');
}

// ---------- Períodos (hora de Lima, UTC-5 sin horario de verano) ----------

export const PERIODS = {
  mes: 'Este mes',
  'mes-pasado': 'Mes pasado',
  todo: 'Todo',
};

function limaMonthStart(year, month) {
  return new Date(Date.UTC(year, month, 1, 5));
}

export function periodRange(period) {
  if (period === 'todo' || !PERIODS[period]) return { start: null, end: null };
  const limaNow = new Date(Date.now() - 5 * 3600 * 1000);
  const year = limaNow.getUTCFullYear();
  const month = limaNow.getUTCMonth();
  if (period === 'mes-pasado') {
    return { start: limaMonthStart(year, month - 1), end: limaMonthStart(year, month) };
  }
  return { start: limaMonthStart(year, month), end: limaMonthStart(year, month + 1) };
}

// Filtro de fecha reutilizable: $1 = inicio (o null), $2 = fin (o null).
function inRange(column) {
  return `($1::timestamptz IS NULL OR ${column} >= $1) AND ($2::timestamptz IS NULL OR ${column} < $2)`;
}

/**
 * Dinero que entró y salió del negocio en un rango de fechas. Cada sol se
 * cuenta una sola vez:
 * - Pandero: cuenta las cuotas a medida que se pagan (las de números ya
 *   cerrados y las pagadas que todavía no se usaron: esta semana y adelantadas). El cobro de la
 *   venta que se crea al entregar el perfume NO se suma: es el mismo dinero de
 *   esas cuotas. Por eso se excluyen todos los cobros de ventas tipo pandero.
 * - Abonos de crédito: solo los de ventas a crédito.
 * - Compras y gastos se separan según con qué se pagaron (paid_with): lo
 *   pagado con capital no se resta de lo que entró; lo pagado con ganancias
 *   (reinversión) sí.
 */
export async function getCashFlow({ start = null, end = null } = {}) {
  await ensureSchema();
  const pool = getPool();
  const range = [start, end];
  const allTime = !start && !end;
  const includesNow = !end || end > new Date();

  const [contado, creditPayments, closedRounds, legacyCuotas, paying, purchases, expenses, commissions, movements, debtPaid, pfOut, envOut] =
    await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS count, COALESCE(SUM(quantity * unit_price), 0) AS total FROM sales
         WHERE payment_type = 'contado' AND ${inRange('created_at')}`,
        range,
      ),
      pool.query(
        `SELECT COALESCE(SUM(cp.amount), 0) AS total
         FROM credit_payments cp JOIN sales s ON s.id = cp.sale_id
         WHERE s.payment_type = 'credito' AND ${inRange('cp.paid_at')}`,
        range,
      ),
      pool.query(
        `SELECT COUNT(DISTINCT COALESCE(round_entry_id::text, group_id || '#' || COALESCE(round_position::text, id::text)))::int AS count,
                COALESCE(SUM(amount), 0) AS total
         FROM pandero_round_payments WHERE ${inRange('created_at')}`,
        range,
      ),
      // Cuotas de números cerrados antes de existir el historial: no tienen fecha.
      allTime
        ? pool.query('SELECT COALESCE(SUM(cuotas_total), 0) AS total FROM pandero_groups')
        : Promise.resolve({ rows: [{ total: 0 }] }),
      // Cuotas cobradas que todavía no se usaron en un número cerrado (la de
      // esta semana y las adelantadas): ya se cobraron.
      includesNow
        ? pool.query('SELECT COALESCE(SUM(paid_ahead), 0)::int AS count FROM pandero_entries')
        : Promise.resolve({ rows: [{ count: 0 }] }),
      pool.query(
        `SELECT paid_with, COALESCE(SUM(quantity * unit_cost + freight_cost), 0) AS total FROM purchases
         WHERE ${inRange('created_at')} GROUP BY paid_with`,
        range,
      ),
      pool.query(
        `SELECT paid_with, COALESCE(SUM(amount), 0) AS total FROM expenses
         WHERE ${inRange('created_at')} GROUP BY paid_with`,
        range,
      ),
      // En "Todo" se usa lo pagado según cada venta (incluye pagos anteriores a
      // que se guardara la fecha); por período, solo los pagos con fecha.
      allTime
        ? pool.query('SELECT COALESCE(SUM(commission_paid_amount), 0) AS total FROM sales')
        : pool.query(
            `SELECT COALESCE(SUM(amount), 0) AS total FROM commission_payouts WHERE ${inRange('created_at')}`,
            range,
          ),
      pool.query(
        `SELECT kind, COALESCE(SUM(amount), 0) AS total FROM cash_movements
         WHERE ${inRange('occurred_at')} GROUP BY kind`,
        range,
      ),
      // Pagos de deudas, separados igual que compras y gastos por con qué se pagaron.
      pool.query(
        `SELECT paid_with, COALESCE(SUM(amount), 0) AS total FROM debt_payments
         WHERE ${inRange('paid_at')} GROUP BY paid_with`,
        range,
      ),
      // Salidas anotadas a mano en el Reparto (impuestos, ahorro de ganancia y
      // pagos de deuda antiguos): es dinero que salió de la cuenta del negocio.
      pool.query(
        `SELECT category, COALESCE(SUM(amount), 0) AS total FROM pf_outflows
         WHERE ${inRange('occurred_at')} GROUP BY category`,
        range,
      ),
      // Pagos de impuestos y usos de la reserva (sobres de la Distribución).
      pool.query(
        `SELECT envelope, COALESCE(SUM(amount), 0) AS total FROM envelope_movements
         WHERE ${inRange('occurred_at')} AND to_envelope IS NULL GROUP BY envelope`,
        range,
      ),
    ]);

  const byPaidWith = (result, source) =>
    Number(result.rows.find((r) => r.paid_with === source)?.total || 0);

  const contadoTotal = Number(contado.rows[0].total);
  const creditTotal = Number(creditPayments.rows[0].total);
  const panderoClosed = Number(closedRounds.rows[0].total) + Number(legacyCuotas.rows[0].total);
  const panderoThisWeek = paying.rows[0].count * PANDERO_CUOTA_AMOUNT;
  const capitalIn = Number(movements.rows.find((r) => r.kind === 'aporte')?.total || 0);
  const withdrawals = Number(movements.rows.find((r) => r.kind === 'retiro')?.total || 0);
  const purchasesCapital = byPaidWith(purchases, 'capital');
  const purchasesReinvested = byPaidWith(purchases, 'ganancias');
  const expensesCapital = byPaidWith(expenses, 'capital');
  const expensesFromEarnings = byPaidWith(expenses, 'ganancias');
  const commissionsPaid = Number(commissions.rows[0].total);
  const debtPaymentsCapital = byPaidWith(debtPaid, 'capital');
  const debtPaymentsFromEarnings = byPaidWith(debtPaid, 'ganancias');
  const pfOutflowsByCategory = Object.fromEntries(pfOut.rows.map((r) => [r.category, Number(r.total)]));
  const pfOutflows = pfOut.rows.reduce((sum, r) => sum + Number(r.total), 0);
  const taxesPaid = Number(envOut.rows.find((r) => r.envelope === 'impuestos')?.total || 0);
  const reserveUsed = Number(envOut.rows.find((r) => r.envelope === 'reserva')?.total || 0);

  const incomeTotal = contadoTotal + creditTotal + panderoClosed + panderoThisWeek;
  // Lo que se pagó con capital sale de tu bolsillo, no de lo que entró.
  const earningsOut =
    purchasesReinvested +
    expensesFromEarnings +
    commissionsPaid +
    withdrawals +
    debtPaymentsFromEarnings +
    pfOutflows +
    taxesPaid +
    reserveUsed;

  return {
    contado: contadoTotal,
    contadoCount: contado.rows[0].count,
    creditPayments: creditTotal,
    panderoClosed,
    panderoClosedCount: closedRounds.rows[0].count,
    panderoThisWeek,
    incomeTotal,
    purchases: purchasesCapital + purchasesReinvested,
    purchasesCapital,
    purchasesReinvested,
    expenses: expensesCapital + expensesFromEarnings,
    expensesCapital,
    expensesFromEarnings,
    commissionsPaid,
    withdrawals,
    debtPayments: debtPaymentsCapital + debtPaymentsFromEarnings,
    debtPaymentsCapital,
    debtPaymentsFromEarnings,
    // Las salidas antiguas del Reparto se muestran junto con las de los sobres.
    pfOutflows: pfOutflows + taxesPaid + reserveUsed,
    pfOutflowsByCategory,
    taxesPaid,
    reserveUsed,
    earningsLeft: incomeTotal - earningsOut,
    capitalIn,
    capitalPut: purchasesCapital + expensesCapital + debtPaymentsCapital + capitalIn,
    // Dinero del negocio en mano: lo que queda de las ganancias más el
    // efectivo que aportaste y no se gastó en una compra o gasto con capital.
    net: incomeTotal - earningsOut + capitalIn,
  };
}

/** Número del pandero que se está juntando esta semana, por grupo activo. */
export async function getPanderoInProgress() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT g.id, g.name,
           COUNT(e.id)::int AS size,
           COUNT(e.id) FILTER (WHERE e.paid_ahead > 0)::int AS paying,
           nxt.position AS next_position,
           nxt.customer_name AS next_customer
    FROM pandero_groups g
    JOIN pandero_entries e ON e.group_id = g.id
    JOIN LATERAL (
      SELECT position, customer_name FROM pandero_entries
      WHERE group_id = g.id AND NOT round_recorded
      ORDER BY position LIMIT 1
    ) nxt ON true
    GROUP BY g.id, g.name, nxt.position, nxt.customer_name
    ORDER BY g.id
  `);
  return rows.map((row) => ({
    ...row,
    collected: row.paying * PANDERO_CUOTA_AMOUNT,
    goal: row.size * PANDERO_CUOTA_AMOUNT,
  }));
}

// ---------- Reparto tipo "Profit First" ----------
// Lo que entra se reparte en categorías según porcentajes configurables. El
// reparto NO se guarda: se calcula sobre los mismos ingresos que ya muestran
// Caja y Resumen (getCashFlow), así que siempre coincide con ellos y se ajusta
// solo si editas o borras una venta o un abono.

const PF_SEED_DATE = '2000-01-01';

function limaToday() {
  return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
}

// 'YYYY-MM-DD' -> medianoche de Lima (UTC-5) como Date.
function limaMidnight(dateString) {
  const [year, month, day] = dateString.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, 5));
}

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

export async function listPfPlans() {
  await ensureSchema();
  const pool = getPool();

  const { rows: existing } = await pool.query('SELECT 1 FROM pf_plans LIMIT 1');
  if (existing.length === 0) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(7301)');
      const { rows: again } = await client.query('SELECT 1 FROM pf_plans LIMIT 1');
      if (again.length === 0) {
        const { rows } = await client.query(
          'INSERT INTO pf_plans (effective_from) VALUES ($1::date) RETURNING id',
          [PF_SEED_DATE],
        );
        for (const category of PF_CATEGORY_KEYS) {
          await client.query(
            'INSERT INTO pf_plan_items (plan_id, category, percent) VALUES ($1, $2, $3)',
            [rows[0].id, category, PF_DEFAULT_PERCENTS[category]],
          );
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  const { rows } = await pool.query(
    `SELECT p.id, to_char(p.effective_from, 'YYYY-MM-DD') AS effective_from, i.category, i.percent
     FROM pf_plans p JOIN pf_plan_items i ON i.plan_id = p.id
     ORDER BY p.effective_from ASC, p.id ASC`,
  );
  const byPlan = new Map();
  for (const row of rows) {
    if (!byPlan.has(row.id)) {
      byPlan.set(row.id, { id: row.id, effectiveFrom: row.effective_from, percents: {} });
    }
    byPlan.get(row.id).percents[row.category] = Number(row.percent);
  }
  return Array.from(byPlan.values());
}

/** Guarda un juego de porcentajes. mode 'hoy': rige desde hoy y lo anterior se
 * queda como estaba. mode 'todo': reemplaza todo el historial. */
export async function savePfPlan({ percents, mode }) {
  await ensureSchema();
  for (const category of PF_CATEGORY_KEYS) {
    const value = percents[category];
    if (typeof value !== 'number' || Number.isNaN(value) || value < 0 || value > 100) {
      throw new Error('Cada porcentaje debe estar entre 0 y 100.');
    }
  }
  const sumCents = PF_CATEGORY_KEYS.reduce((sum, key) => sum + Math.round(percents[key] * 100), 0);
  if (sumCents !== 10000) {
    throw new Error('Los porcentajes deben sumar exactamente 100%.');
  }

  // Asegura que exista el plan inicial antes de agregar uno nuevo con fecha.
  await listPfPlans();

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    if (mode === 'todo') await client.query('DELETE FROM pf_plans');

    const effectiveFrom = mode === 'todo' ? PF_SEED_DATE : limaToday();
    const { rows: same } = await client.query(
      'SELECT id FROM pf_plans WHERE effective_from = $1::date',
      [effectiveFrom],
    );
    let planId;
    if (same.length > 0) {
      planId = same[0].id;
      await client.query('DELETE FROM pf_plan_items WHERE plan_id = $1', [planId]);
    } else {
      const { rows } = await client.query(
        'INSERT INTO pf_plans (effective_from) VALUES ($1::date) RETURNING id',
        [effectiveFrom],
      );
      planId = rows[0].id;
    }
    for (const category of PF_CATEGORY_KEYS) {
      await client.query(
        'INSERT INTO pf_plan_items (plan_id, category, percent) VALUES ($1, $2, $3)',
        [planId, category, percents[category]],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function getPfBase() {
  await ensureSchema();
  const { rows } = await getPool().query("SELECT value FROM settings WHERE key = 'pf_base'");
  return rows[0]?.value === 'bruto' ? 'bruto' : 'neto';
}

export async function setPfBase(base) {
  await ensureSchema();
  if (!['neto', 'bruto'].includes(base)) throw new Error('Base de reparto no válida.');
  await getPool().query(
    `INSERT INTO settings (key, value) VALUES ('pf_base', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [base],
  );
}

export async function createPfOutflow({ category, amount, note, occurredAt }) {
  await ensureSchema();
  if (!PF_MANUAL_OUTFLOW_CATEGORIES.includes(category)) {
    throw new Error('Esa categoría no lleva salidas manuales.');
  }
  const { rows } = await getPool().query(
    `INSERT INTO pf_outflows (category, amount, note, occurred_at)
     VALUES ($1, $2, $3, COALESCE($4::timestamptz, now()))
     RETURNING id, category, amount, note, occurred_at`,
    [category, amount, note || null, occurredAt || null],
  );
  return rows[0];
}

export async function deletePfOutflow(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM pf_outflows WHERE id = $1', [id]);
}

/**
 * Regulariza una salida antigua del Reparto como "Saqué para mí · Mi sueldo":
 * misma fecha y monto, pero ahora sale del sobre Sueldo y no de la Reserva.
 */
export async function convertPfOutflowToSalary(id) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('DELETE FROM pf_outflows WHERE id = $1 RETURNING amount, note, occurred_at', [id]);
    if (!rows[0]) throw new Error('Esa salida ya no existe.');
    await client.query(
      `INSERT INTO cash_movements (kind, amount, note, occurred_at, purpose) VALUES ('retiro', $1, $2, $3, 'sueldo')`,
      [rows[0].amount, rows[0].note ? `${rows[0].note} · antes en el Reparto` : 'Antes en el Reparto', rows[0].occurred_at],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function listPfOutflows({ start = null, end = null } = {}) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT id, category, amount, note, occurred_at FROM pf_outflows
     WHERE ${inRange('occurred_at')} ORDER BY occurred_at DESC, id DESC`,
    [start, end],
  );
  return rows;
}

function pickMax(a, b) {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

function pickMin(a, b) {
  if (!a) return b;
  if (!b) return a;
  return a < b ? a : b;
}

function baseOf(flow, mode, extraIncome = 0) {
  const gross = flow.incomeTotal + extraIncome;
  return mode === 'neto' ? Math.max(gross - flow.purchasesReinvested, 0) : gross;
}

/**
 * Reparto de un período. Cada tramo de tiempo se reparte con los porcentajes
 * que regían en esa fecha; los ingresos salen de getCashFlow (misma definición
 * que Caja y Resumen). Los centavos de redondeo van a la última categoría para
 * que el reparto siempre sume la base exacta.
 */
export async function getProfitFirst({ period = 'mes' } = {}) {
  await ensureSchema();
  const { start, end } = periodRange(period);
  const [plans, mode] = await Promise.all([listPfPlans(), getPfBase()]);
  const isAllTime = !start && !end;

  const windows = plans
    .map((plan, index) => {
      const from = index === 0 ? null : limaMidnight(plan.effectiveFrom);
      const to = index + 1 < plans.length ? limaMidnight(plans[index + 1].effectiveFrom) : null;
      return { plan, start: pickMax(from, start), end: pickMin(to, end) };
    })
    .filter((window) => !(window.start && window.end && window.start >= window.end));

  // Las cuotas de pandero cerradas antes de existir el historial no tienen
  // fecha: getCashFlow solo las suma cuando el rango no tiene límites.
  const legacyMissing = isAllTime && windows.length > 1;
  const [flows, legacyRows] = await Promise.all([
    Promise.all(windows.map((window) => getCashFlow({ start: window.start, end: window.end }))),
    legacyMissing
      ? getPool().query('SELECT COALESCE(SUM(cuotas_total), 0) AS total FROM pandero_groups')
      : Promise.resolve({ rows: [{ total: 0 }] }),
  ]);
  const legacy = Number(legacyRows.rows[0].total);
  const totalFlow = windows.length === 1 ? flows[0] : await getCashFlow({ start, end });

  let gross = 0;
  let reinvested = 0;
  let baseTotal = 0;
  const raw = Object.fromEntries(PF_CATEGORY_KEYS.map((key) => [key, 0]));
  flows.forEach((flow, index) => {
    const extra = index === 0 ? legacy : 0;
    const base = baseOf(flow, mode, extra);
    gross += flow.incomeTotal + extra;
    reinvested += flow.purchasesReinvested;
    baseTotal += base;
    for (const key of PF_CATEGORY_KEYS) {
      raw[key] += (base * windows[index].plan.percents[key]) / 100;
    }
  });

  const allocated = {};
  let runningTotal = 0;
  PF_CATEGORY_KEYS.forEach((key, index) => {
    if (index < PF_CATEGORY_KEYS.length - 1) {
      allocated[key] = round2(raw[key]);
      runningTotal += allocated[key];
    } else {
      allocated[key] = round2(round2(baseTotal) - runningTotal);
    }
  });

  const { rows: manualRows } = await getPool().query(
    `SELECT category, COALESCE(SUM(amount), 0) AS total FROM pf_outflows
     WHERE ${inRange('occurred_at')} GROUP BY category`,
    [start, end],
  );
  const manual = (key) => Number(manualRows.find((row) => row.category === key)?.total || 0);
  const auto = {
    sueldo: totalFlow.withdrawals,
    operativos: totalFlow.expensesFromEarnings + totalFlow.commissionsPaid,
    // Los pagos registrados en Pagos → Deudas (con ganancias) cuentan solos.
    deuda: totalFlow.debtPaymentsFromEarnings,
  };

  const currentPercents = plans[plans.length - 1].percents;
  const categories = PF_CATEGORIES.map((category) => {
    const outAuto = round2(auto[category.key] || 0);
    const outManual = round2(manual(category.key));
    const outflows = round2(outAuto + outManual);
    return {
      ...category,
      percent: currentPercents[category.key],
      allocated: allocated[category.key],
      outAuto,
      outManual,
      outflows,
      balance: round2(allocated[category.key] - outflows),
    };
  });

  const insights = await buildPfInsights({
    mode,
    period,
    gross,
    reinvested,
    categories,
    currentPercents,
    percentsChanged: windows.length > 1,
  });

  return {
    period,
    mode,
    gross: round2(gross),
    reinvested: round2(reinvested),
    base: round2(baseTotal),
    percentsChanged: windows.length > 1,
    categories,
    totals: {
      allocated: round2(categories.reduce((sum, c) => sum + c.allocated, 0)),
      outflows: round2(categories.reduce((sum, c) => sum + c.outflows, 0)),
      balance: round2(categories.reduce((sum, c) => sum + c.balance, 0)),
    },
    insights,
  };
}

// Avisos automáticos con reglas simples sobre tus propios números (no es IA).
async function buildPfInsights({ mode, gross, reinvested, categories, currentPercents, percentsChanged }) {
  const insights = [];
  const money = (value) => `S/ ${round2(value).toFixed(2)}`;
  const byKey = Object.fromEntries(categories.map((c) => [c.key, c]));

  if (mode === 'neto' && reinvested > gross && gross > 0) {
    insights.push({
      tone: 'warn',
      text: `Reinvertiste ${money(reinvested)} en perfumes y solo entraron ${money(gross)}: este período no queda nada para repartir.`,
    });
  }

  const sueldo = byKey.sueldo;
  if (sueldo.outflows > sueldo.allocated) {
    insights.push({
      tone: 'bad',
      text: `Retiraste ${money(sueldo.outflows)} para ti y tu sueldo acumulado es ${money(sueldo.allocated)} (${sueldo.percent}%): te pasaste por ${money(sueldo.outflows - sueldo.allocated)}.`,
    });
  } else if (sueldo.allocated > 0) {
    insights.push({
      tone: 'good',
      text: `Puedes retirar hasta ${money(sueldo.balance)} más para ti sin pasarte de tu sueldo.`,
    });
  }

  const operativos = byKey.operativos;
  if (operativos.outflows > operativos.allocated) {
    insights.push({
      tone: 'bad',
      text: `Tus gastos y comisiones (${money(operativos.outflows)}) superan lo reservado para gastos operativos (${money(operativos.allocated)}) por ${money(operativos.outflows - operativos.allocated)}.`,
    });
  }

  for (const key of ['impuestos', 'deuda']) {
    const category = byKey[key];
    if (category.balance > 0) {
      insights.push({
        tone: 'info',
        text: `${category.label}: tienes ${money(category.balance)} acumulados sin usar. ${key === 'impuestos' ? 'Apártalos en una cuenta aparte.' : 'Úsalos para abonar a tu deuda.'}`,
      });
    }
  }

  // Tendencia: cómo gastaste de verdad en los últimos 3 meses completos frente
  // a lo que reservas, para sugerir ajustar porcentajes.
  const limaNow = new Date(Date.now() - 5 * 3600 * 1000);
  const year = limaNow.getUTCFullYear();
  const month = limaNow.getUTCMonth();
  const monthFlows = await Promise.all(
    [1, 2, 3].map((back) =>
      getCashFlow({ start: limaMonthStart(year, month - back), end: limaMonthStart(year, month - back + 1) }),
    ),
  );
  const monthsBase = monthFlows.reduce((sum, flow) => sum + baseOf(flow, mode), 0);
  if (monthsBase > 0) {
    const realOperativos =
      (monthFlows.reduce((sum, f) => sum + f.expensesFromEarnings + f.commissionsPaid, 0) / monthsBase) * 100;
    const realSueldo = (monthFlows.reduce((sum, f) => sum + f.withdrawals, 0) / monthsBase) * 100;
    const compare = [
      ['operativos', realOperativos, 'gastos operativos'],
      ['sueldo', realSueldo, 'sueldo'],
    ];
    for (const [key, real, label] of compare) {
      const planned = currentPercents[key];
      if (real - planned >= 5) {
        insights.push({
          tone: 'warn',
          text: `En los últimos 3 meses tus ${label} reales fueron ${real.toFixed(0)}% de la base y reservas ${planned}%. Considera subir ese porcentaje o reducir esos gastos.`,
        });
      } else if (planned - real >= 5 && real > 0) {
        insights.push({
          tone: 'info',
          text: `En los últimos 3 meses usaste solo ${real.toFixed(0)}% en ${label} y reservas ${planned}%. Podrías bajarlo y subir tu ganancia.`,
        });
      }
    }
  }

  if (percentsChanged) {
    insights.push({
      tone: 'info',
      text: 'Los porcentajes cambiaron dentro de este período: cada ingreso se repartió con los que regían en su fecha.',
    });
  }

  return insights;
}

// ---------- Ventas ----------

export async function createSale({
  perfumeId,
  quantity,
  unitPrice,
  paymentType,
  customerName,
  soldByRole,
  soldByName,
  delivered,
}) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: perfumeRows } = await client.query(
      'SELECT stock FROM perfumes WHERE id = $1 FOR UPDATE',
      [perfumeId],
    );
    if (perfumeRows.length === 0) {
      throw new Error('El perfume seleccionado no existe.');
    }
    if (perfumeRows[0].stock < quantity) {
      throw new Error(`No hay suficiente stock (disponible: ${perfumeRows[0].stock}).`);
    }

    let commissionAmount = null;
    if (soldByRole === 'vendedora') {
      const percent = await getCommissionPercent();
      commissionAmount = Math.round(quantity * unitPrice * percent) / 100;
    }

    const { rows } = await client.query(
      `INSERT INTO sales (perfume_id, quantity, unit_price, payment_type, customer_name, sold_by_role, sold_by_name, delivered, commission_amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, perfume_id, quantity, unit_price, payment_type, customer_name, sold_by_role,
                 sold_by_name, commission_amount, commission_paid, delivered, created_at`,
      [
        perfumeId,
        quantity,
        unitPrice,
        paymentType,
        customerName || null,
        soldByRole,
        soldByName || null,
        delivered,
        commissionAmount,
      ],
    );
    await client.query('UPDATE perfumes SET stock = stock - $1 WHERE id = $2', [quantity, perfumeId]);
    await writeBreakdown(client, rows[0].id);
    await client.query('COMMIT');
    return rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function setSaleDelivered(id, delivered) {
  await ensureSchema();
  const { rows } = await getPool().query(
    'UPDATE sales SET delivered = $1 WHERE id = $2 RETURNING id, delivered',
    [delivered, id],
  );
  return rows[0];
}

export async function listPendingDeliveries() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT s.id, s.perfume_id, s.quantity, s.unit_price, s.payment_type, s.customer_name,
           s.sold_by_role, s.sold_by_name, s.created_at,
           f.name || COALESCE(' · Decant ' || TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM s.decant_ml::text)) || ' ml', '') AS perfume_name,
           (s.quantity * s.unit_price) AS total,
           COALESCE(SUM(cp.amount), 0) AS paid_amount,
           (s.quantity * s.unit_price) - COALESCE(SUM(cp.amount), 0) AS balance,
           COALESCE(
             array_agg(cp.paid_at ORDER BY cp.paid_at) FILTER (WHERE cp.paid_at IS NOT NULL),
             '{}'
           ) AS payment_dates
    FROM sales s
    JOIN perfumes f ON f.id = s.perfume_id
    LEFT JOIN credit_payments cp ON cp.sale_id = s.id
    WHERE s.delivered = false
    GROUP BY s.id, f.name
    ORDER BY s.created_at ASC
  `);
  return rows;
}

export async function updateSale(id, { quantity, unitPrice, paymentType, customerName, soldByRole, soldByName }) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: existingRows } = await client.query(
      `SELECT perfume_id, quantity, unit_price, payment_type, commission_amount, commission_paid, decant_ml
       FROM sales WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (existingRows.length === 0) {
      throw new Error('La venta no existe.');
    }
    const existing = existingRows[0];
    const perfumeId = existing.perfume_id;

    const financialsChanged =
      Number(existing.quantity) !== quantity ||
      Number(existing.unit_price) !== unitPrice ||
      existing.payment_type !== paymentType;

    // Los abonos que el pandero registra solo al entregar un número no bloquean
    // la edición: se ajustan al nuevo total. Solo bloquean los abonos manuales.
    let hasAutoPayments = false;
    if (financialsChanged) {
      const { rows: paymentRows } = await client.query(
        `SELECT COUNT(*)::int AS count,
                COUNT(*) FILTER (WHERE note IS DISTINCT FROM $2)::int AS manual_count
         FROM credit_payments WHERE sale_id = $1`,
        [id, PANDERO_AUTO_PAYMENT_NOTE],
      );
      if (paymentRows[0].manual_count > 0) {
        throw new Error(
          'No puedes cambiar cantidad, precio o forma de pago: esta venta ya tiene abonos registrados.',
        );
      }
      hasAutoPayments = paymentRows[0].count > 0;

      // La comisión de la boutique y su stock dependen de la cantidad y el precio.
      const { rows: boutiqueRows } = await client.query(
        "SELECT 1 FROM consignment_moves WHERE sale_id = $1 AND kind = 'venta'",
        [id],
      );
      if (boutiqueRows.length > 0) {
        throw new Error('Es una venta de la boutique: anúlala en Ventas → Boutique y vuelve a registrarla.');
      }
    }

    if (Number(existing.quantity) !== quantity && existing.decant_ml != null) {
      // Decant: se devuelven los ml de antes y se toman los de la cantidad nueva.
      const decantMl = Number(existing.decant_ml);
      await returnDecantMl(client, { perfumeId, quantity: Number(existing.quantity), decantMl });
      await takeDecantMl(client, { perfumeId, quantity, decantMl });
    } else if (Number(existing.quantity) !== quantity) {
      const { rows: perfumeRows } = await client.query(
        'SELECT stock FROM perfumes WHERE id = $1 FOR UPDATE',
        [perfumeId],
      );
      const availableStock = perfumeRows[0].stock + Number(existing.quantity);
      if (availableStock < quantity) {
        throw new Error(`No hay suficiente stock para esa cantidad (disponible: ${availableStock}).`);
      }
      await client.query('UPDATE perfumes SET stock = stock + $1 WHERE id = $2', [
        Number(existing.quantity) - quantity,
        perfumeId,
      ]);
    }

    // La comisión ya pagada queda congelada (no se toca aunque cambie cantidad,
    // precio o quién vendió). Si todavía no se pagó, se recalcula con el % actual.
    let commissionAmount = existing.commission_amount;
    if (!existing.commission_paid) {
      if (soldByRole === 'vendedora') {
        const percent = await getCommissionPercent();
        commissionAmount = Math.round(quantity * unitPrice * percent) / 100;
      } else {
        commissionAmount = null;
      }
    }

    const { rows } = await client.query(
      `UPDATE sales
       SET quantity = $1, unit_price = $2, payment_type = $3, customer_name = $4, sold_by_role = $5,
           sold_by_name = $6, commission_amount = $7
       WHERE id = $8
       RETURNING id, perfume_id, quantity, unit_price, payment_type, customer_name, sold_by_role,
                 sold_by_name, commission_amount, commission_paid, delivered, created_at`,
      [quantity, unitPrice, paymentType, customerName || null, soldByRole, soldByName, commissionAmount, id],
    );

    if (hasAutoPayments) {
      if (paymentType === 'contado') {
        await client.query('DELETE FROM credit_payments WHERE sale_id = $1', [id]);
      } else {
        await client.query('UPDATE credit_payments SET amount = $1 WHERE sale_id = $2', [
          quantity * unitPrice,
          id,
        ]);
      }
    }

    // Corrige el desglose con los montos nuevos, pero con los porcentajes y el
    // costo que se guardaron al vender (no se recalcula con los de hoy).
    await writeBreakdown(client, id, { keep: true });

    await client.query('COMMIT');
    return rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteSale(id) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: paymentRows } = await client.query(
      `SELECT COUNT(*) FILTER (WHERE note IS DISTINCT FROM $2)::int AS manual_count
       FROM credit_payments WHERE sale_id = $1`,
      [id, PANDERO_AUTO_PAYMENT_NOTE],
    );
    if (paymentRows[0].manual_count > 0) {
      throw new Error('No puedes eliminar esta venta: ya tiene abonos de crédito registrados.');
    }

    const { rows: saleRows } = await client.query(
      'SELECT perfume_id, quantity, decant_ml FROM sales WHERE id = $1',
      [id],
    );
    if (saleRows.length === 0) {
      throw new Error('La venta no existe.');
    }
    // Venta de la boutique: al borrarla el perfume vuelve a la boutique (su
    // movimiento se borra en cascada), no a tu stock.
    const { rows: boutiqueRows } = await client.query(
      "SELECT 1 FROM consignment_moves WHERE sale_id = $1 AND kind = 'venta'",
      [id],
    );

    await client.query('DELETE FROM credit_payments WHERE sale_id = $1', [id]);
    await client.query('DELETE FROM sales WHERE id = $1', [id]);
    if (boutiqueRows.length > 0) {
      // Nada que devolver al stock.
    } else if (saleRows[0].decant_ml != null) {
      await returnDecantMl(client, {
        perfumeId: saleRows[0].perfume_id,
        quantity: saleRows[0].quantity,
        decantMl: saleRows[0].decant_ml,
      });
    } else {
      await client.query('UPDATE perfumes SET stock = stock + $1 WHERE id = $2', [
        saleRows[0].quantity,
        saleRows[0].perfume_id,
      ]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function listSales() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT s.id, s.perfume_id, s.quantity, s.unit_price, (s.quantity * s.unit_price) AS total,
           s.payment_type, s.customer_name, s.sold_by_role, s.sold_by_name, s.commission_amount,
           s.commission_paid, s.delivered, s.created_at, f.name || COALESCE(' · Decant ' || TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM s.decant_ml::text)) || ' ml', '') AS perfume_name,
           COALESCE(cp.paid, 0) AS paid_amount, b.margin_percent, b.low_margin, b.net_profit
    FROM sales s
    JOIN perfumes f ON f.id = s.perfume_id
    LEFT JOIN (SELECT sale_id, SUM(amount) AS paid FROM credit_payments GROUP BY sale_id) cp
      ON cp.sale_id = s.id
    LEFT JOIN sale_breakdowns b ON b.sale_id = s.id
    ORDER BY s.created_at DESC
  `);
  return rows;
}

/** Fracción de la venta ya cobrada (0 a 1). Al contado se considera cobrada
 * de inmediato; a crédito/pandero depende de los abonos registrados. */
function collectedFraction(paymentType, total, paidAmount) {
  if (paymentType === 'contado' || total <= 0) return 1;
  return Math.min(paidAmount / total, 1);
}

/** Comisión que ya se "ganó" según lo cobrado hasta ahora (no lo pagado a la
 * vendedora, sino lo disponible para pagarle). Redondeada a centavos. */
function commissionAvailable(commissionAmount, paymentType, total, paidAmount) {
  const fraction = collectedFraction(paymentType, total, paidAmount);
  return Math.round(Number(commissionAmount || 0) * fraction * 100) / 100;
}

function withCommissionAvailable(row) {
  const total = Number(row.total);
  const paidAmount = Number(row.paid_amount || 0);
  const available = commissionAvailable(row.commission_amount, row.payment_type, total, paidAmount);
  const paidOut = Number(row.commission_paid_amount || 0);
  return {
    ...row,
    commissionAvailable: available,
    commissionPayoutDue: Math.max(Math.round((available - paidOut) * 100) / 100, 0),
  };
}

export async function listSalesBySeller(role) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT s.id, s.perfume_id, s.quantity, s.unit_price, (s.quantity * s.unit_price) AS total,
            s.payment_type, s.customer_name, s.sold_by_role, s.sold_by_name, s.commission_amount,
            s.commission_paid, s.commission_paid_amount, s.delivered, s.created_at, f.name || COALESCE(' · Decant ' || TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM s.decant_ml::text)) || ' ml', '') AS perfume_name,
            COALESCE(SUM(cp.amount), 0) AS paid_amount,
            (s.quantity * s.unit_price) - COALESCE(SUM(cp.amount), 0) AS balance
     FROM sales s
     JOIN perfumes f ON f.id = s.perfume_id
     LEFT JOIN credit_payments cp ON cp.sale_id = s.id
     WHERE s.sold_by_role = $1
     GROUP BY s.id, f.name
     ORDER BY s.created_at DESC`,
    [role],
  );
  return rows.map(withCommissionAvailable);
}

const DEFAULT_COMMISSION_PERCENT = 10;

export async function getCommissionPercent() {
  await ensureSchema();
  const { rows } = await getPool().query("SELECT value FROM settings WHERE key = 'commission_percent'");
  return rows.length > 0 ? Number(rows[0].value) : DEFAULT_COMMISSION_PERCENT;
}

export async function setCommissionPercent(percent) {
  await ensureSchema();
  await getPool().query(
    `INSERT INTO settings (key, value) VALUES ('commission_percent', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [String(percent)],
  );
}

/** Recalcula con el % dado todas las comisiones de vendedora que todavía no
 * se pagaron (las ya pagadas quedan como están, para no alterar el historial). */
export async function recalculateCommissions(percent) {
  await ensureSchema();
  await getPool().query(
    `UPDATE sales
     SET commission_amount = ROUND(quantity * unit_price * $1 / 100, 2)
     WHERE sold_by_role = 'vendedora' AND commission_paid = false`,
    [percent],
  );
}

/** Paga la parte de la comisión que ya está disponible según lo que el
 * cliente lleva pagado (al contado, el 100% de inmediato; a crédito/pandero,
 * proporcional a los abonos registrados). Se puede llamar varias veces a
 * medida que el cliente va abonando: cada vez libera solo el incremento
 * nuevo, nunca más de lo ya cobrado. */
export async function payAvailableCommission(saleId) {
  await ensureSchema();
  const { rows: saleRows } = await getPool().query(
    `SELECT s.payment_type, s.commission_amount, s.commission_paid_amount,
            (s.quantity * s.unit_price) AS total, COALESCE(SUM(cp.amount), 0) AS paid_amount
     FROM sales s
     LEFT JOIN credit_payments cp ON cp.sale_id = s.id
     WHERE s.id = $1
     GROUP BY s.id`,
    [saleId],
  );
  if (saleRows.length === 0) {
    throw new Error('La venta no existe.');
  }
  const sale = saleRows[0];
  const total = Number(sale.total);
  const available = commissionAvailable(sale.commission_amount, sale.payment_type, total, Number(sale.paid_amount));
  const alreadyPaid = Number(sale.commission_paid_amount);

  if (available <= alreadyPaid) {
    throw new Error('Todavía no hay comisión nueva disponible: el cliente no ha pagado lo suficiente.');
  }

  const commissionAmount = Number(sale.commission_amount || 0);
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE sales SET commission_paid_amount = $1, commission_paid = $2
       WHERE id = $3
       RETURNING id, commission_amount, commission_paid_amount, commission_paid`,
      [available, available >= commissionAmount, saleId],
    );
    // Cada pago queda con su fecha para poder sumarlo por período en la caja.
    await client.query('INSERT INTO commission_payouts (sale_id, amount) VALUES ($1, $2)', [
      saleId,
      Math.round((available - alreadyPaid) * 100) / 100,
    ]);
    await client.query('COMMIT');
    return rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Deshace los pagos de comisión de una venta (por si se marcó por error). */
export async function resetCommissionPayment(saleId) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE sales SET commission_paid_amount = 0, commission_paid = false
       WHERE id = $1
       RETURNING id, commission_amount, commission_paid_amount, commission_paid`,
      [saleId],
    );
    await client.query('DELETE FROM commission_payouts WHERE sale_id = $1', [saleId]);
    await client.query('COMMIT');
    return rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// ---------- Crédito / pandero ----------

export async function listCreditSales() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT s.id, s.perfume_id, s.quantity, s.unit_price, s.payment_type, s.customer_name,
           s.sold_by_role, s.delivered, s.created_at,
           f.name || COALESCE(' · Decant ' || TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM s.decant_ml::text)) || ' ml', '') AS perfume_name,
           (s.quantity * s.unit_price) AS total,
           COALESCE(SUM(cp.amount), 0) AS paid_amount,
           (s.quantity * s.unit_price) - COALESCE(SUM(cp.amount), 0) AS balance
    FROM sales s
    JOIN perfumes f ON f.id = s.perfume_id
    LEFT JOIN credit_payments cp ON cp.sale_id = s.id
    WHERE s.payment_type IN ('credito', 'pandero')
    GROUP BY s.id, f.name
    ORDER BY s.customer_name ASC, s.created_at DESC
  `);
  return rows;
}

/** Abonos de una venta (los automáticos del pandero no se muestran: no se tocan a mano). */
export async function listSalePayments(saleId) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT id, amount, note, paid_at FROM credit_payments
     WHERE sale_id = $1 AND note IS DISTINCT FROM $2 ORDER BY paid_at ASC, id ASC`,
    [saleId, PANDERO_AUTO_PAYMENT_NOTE],
  );
  return rows.map((r) => ({ id: r.id, amount: Number(r.amount), note: r.note, paidAt: r.paid_at.toISOString() }));
}

/**
 * Quita un abono registrado por error (p. ej. se marcó pagado y el cliente no
 * depositó). No se permite si ya se le pagó comisión a la vendedora por esa
 * venta: el pago de comisión se calculó con ese abono.
 */
export async function deleteCreditPayment(id) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT id, sale_id, note FROM credit_payments WHERE id = $1 FOR UPDATE',
      [id],
    );
    const payment = rows[0];
    if (!payment) throw new Error('Ese abono ya no existe.');
    if (payment.note === PANDERO_AUTO_PAYMENT_NOTE) {
      throw new Error('Este cobro es automático del pandero: se corrige deshaciendo la entrega en Panderos.');
    }
    const { rows: payouts } = await client.query(
      'SELECT COALESCE(SUM(amount), 0) AS paid FROM commission_payouts WHERE sale_id = $1',
      [payment.sale_id],
    );
    if (Number(payouts[0].paid) > 0) {
      throw new Error('Ya pagaste la comisión de esta venta a la vendedora: no se puede quitar el abono automáticamente.');
    }
    await client.query('DELETE FROM credit_payments WHERE id = $1', [id]);
    await client.query('COMMIT');
    return payment.sale_id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function addCreditPayment({ saleId, amount, note }) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: saleRows } = await client.query(
      `SELECT (s.quantity * s.unit_price) AS total, COALESCE(SUM(cp.amount), 0) AS paid
       FROM sales s
       LEFT JOIN credit_payments cp ON cp.sale_id = s.id
       WHERE s.id = $1 AND s.payment_type IN ('credito', 'pandero')
       GROUP BY s.id`,
      [saleId],
    );
    if (saleRows.length === 0) {
      throw new Error('La venta a crédito o pandero no existe.');
    }
    const balance = Number(saleRows[0].total) - Number(saleRows[0].paid);
    if (amount > balance) {
      throw new Error(`El abono no puede superar el saldo pendiente (S/ ${balance.toFixed(2)}).`);
    }

    const { rows } = await client.query(
      `INSERT INTO credit_payments (sale_id, amount, note)
       VALUES ($1, $2, $3)
       RETURNING id, sale_id, amount, note, paid_at`,
      [saleId, amount, note || null],
    );
    await client.query('COMMIT');
    return rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// ---------- Resumen ----------

export async function getSummary(role, period = 'mes') {
  await ensureSchema();
  const pool = getPool();

  if (role === 'vendedora') {
    const { rows } = await pool.query(`
      SELECT
        COUNT(*)::int AS sales_count,
        COALESCE(SUM(s.quantity * s.unit_price), 0) AS sales_total,
        COALESCE(SUM(
          CASE WHEN s.payment_type = 'contado' OR (s.quantity * s.unit_price) <= 0
            THEN COALESCE(s.commission_amount, 0)
            ELSE COALESCE(s.commission_amount, 0)
                 * LEAST(COALESCE(cp.paid_amount, 0) / (s.quantity * s.unit_price), 1)
          END
        ), 0) AS commission_available_total,
        COALESCE(SUM(s.commission_paid_amount), 0) AS commission_paid_total
      FROM sales s
      LEFT JOIN (
        SELECT sale_id, SUM(amount) AS paid_amount FROM credit_payments GROUP BY sale_id
      ) cp ON cp.sale_id = s.id
      WHERE s.sold_by_role = 'vendedora'
    `);
    const commissionAvailableTotal = Number(rows[0].commission_available_total);
    const commissionPaidTotal = Number(rows[0].commission_paid_total);
    return {
      role,
      salesCount: rows[0].sales_count,
      salesTotal: rows[0].sales_total,
      commissionPending: Math.max(commissionAvailableTotal - commissionPaidTotal, 0),
      commissionPaidTotal,
    };
  }

  const { start, end } = periodRange(period);
  const range = [start, end];

  const [saleStats, breakdown, creditPending, commissionPending, lowStock, pendingDeliveries, flow, panderoInProgress, losses] =
    await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS count, COALESCE(SUM(quantity * unit_price), 0) AS total
         FROM sales WHERE ${inRange('created_at')}`,
        range,
      ),
      // Desglose guardado de cada venta (lib/distribucion.mjs), igual que en
      // Distribución y Plan: capital (costo al momento de vender), comisión y
      // envíos, y la ganancia. También cuánto de esas ventas falta cobrar.
      pool.query(
        `SELECT COALESCE(SUM(b.cost), 0) AS cost,
                COALESCE(SUM(b.commission + b.logistics + b.other_costs + b.tax), 0) AS sale_costs,
                COALESCE(SUM(b.net_profit), 0) AS net,
                COUNT(*) FILTER (WHERE b.cost_unknown)::int AS cost_unknown,
                COALESCE(SUM(CASE WHEN s.payment_type = 'contado' THEN 0
                                  ELSE GREATEST(b.price - COALESCE(cp.paid, 0), 0) END), 0) AS pending
         FROM sale_breakdowns b
         JOIN sales s ON s.id = b.sale_id
         LEFT JOIN (SELECT sale_id, SUM(amount) AS paid FROM credit_payments GROUP BY sale_id) cp ON cp.sale_id = s.id
         WHERE ${inRange('s.created_at')}`,
        range,
      ),
      pool.query(`
        SELECT COALESCE(SUM(s.quantity * s.unit_price - COALESCE(cp.paid, 0)), 0) AS total
        FROM sales s
        LEFT JOIN (SELECT sale_id, SUM(amount) AS paid FROM credit_payments GROUP BY sale_id) cp
          ON cp.sale_id = s.id
        WHERE s.payment_type IN ('credito', 'pandero')
      `),
      pool.query(`
        SELECT
          COALESCE(SUM(
            CASE WHEN s.payment_type = 'contado' OR (s.quantity * s.unit_price) <= 0
              THEN COALESCE(s.commission_amount, 0)
              ELSE COALESCE(s.commission_amount, 0)
                   * LEAST(COALESCE(cp.paid_amount, 0) / (s.quantity * s.unit_price), 1)
            END
          ), 0) AS available_total,
          COALESCE(SUM(s.commission_paid_amount), 0) AS paid_total
        FROM sales s
        LEFT JOIN (
          SELECT sale_id, SUM(amount) AS paid_amount FROM credit_payments GROUP BY sale_id
        ) cp ON cp.sale_id = s.id
      `),
      pool.query('SELECT COUNT(*)::int AS count FROM perfumes WHERE stock <= 3 AND price > 0'),
      pool.query('SELECT COUNT(*)::int AS count FROM sales WHERE delivered = false'),
      getCashFlow({ start, end }),
      getPanderoInProgress(),
      // Pérdidas: productos rotos/perdidos y compras que nunca llegaron (estafa).
      pool.query(
        `SELECT COUNT(*)::int AS count, COALESCE(SUM(total), 0) AS total FROM (
           SELECT quantity * unit_cost AS total FROM stock_losses WHERE ${inRange('occurred_at')}
           UNION ALL
           SELECT quantity * unit_cost + freight_cost FROM purchases
           WHERE not_received AND ${inRange('created_at')}
         ) l`,
        range,
      ),
    ]);

  const salesTotal = Number(saleStats.rows[0].total);
  const b = breakdown.rows[0];
  // Lo vendido = capital (lo que costaron) + comisión y envíos + ganancia. Un
  // perfume vendido sin compra registrada no aporta capital (costUnknownCount).
  const netProfit = Number(b.net);
  // Las pérdidas no son dinero nuevo que sale (se pagó al comprar), pero sí
  // reducen la ganancia: ese perfume ya no se va a vender.
  const lossesTotal = Number(losses.rows[0].total);

  return {
    role,
    period,
    flow,
    salesCount: saleStats.rows[0].count,
    salesTotal,
    capitalSold: Number(b.cost),
    saleCosts: Number(b.sale_costs),
    netProfit,
    costUnknownCount: b.cost_unknown,
    salesPending: Number(b.pending),
    lossesTotal,
    lossesCount: losses.rows[0].count,
    profit: netProfit - lossesTotal,
    panderoInProgress,
    creditPending: Number(creditPending.rows[0].total),
    commissionPending: Math.max(
      Number(commissionPending.rows[0].available_total) - Number(commissionPending.rows[0].paid_total),
      0,
    ),
    lowStockCount: lowStock.rows[0].count,
    pendingDeliveriesCount: pendingDeliveries.rows[0].count,
  };
}

// ---------- Usuarios (solo admin) ----------

export async function createUser({ username, passwordHash, name, role }) {
  await ensureSchema();
  try {
    const { rows } = await getPool().query(
      `INSERT INTO users (username, password_hash, name, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, username, name, role, active, created_at`,
      [username, passwordHash, name, role],
    );
    return rows[0];
  } catch (error) {
    if (error.code === '23505') {
      throw new Error('Ese nombre de usuario ya existe.');
    }
    throw error;
  }
}

export async function listUsers() {
  await ensureSchema();
  const { rows } = await getPool().query(
    'SELECT id, username, name, role, active, created_at FROM users ORDER BY created_at ASC',
  );
  return rows;
}

export async function findUserByUsername(username) {
  await ensureSchema();
  const { rows } = await getPool().query(
    'SELECT id, username, password_hash, name, role, active FROM users WHERE username = $1',
    [username],
  );
  return rows[0] || null;
}

/** Rol y estado actual de un usuario (para cortar al instante la sesión de uno desactivado). */
export async function getUserStatus(id) {
  await ensureSchema();
  const { rows } = await getPool().query('SELECT role, active FROM users WHERE id = $1', [id]);
  return rows[0] || null;
}

// ---------- Intentos de inicio de sesión (contra adivinar claves) ----------

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCK_MINUTES = 15;

/** Cuántos intentos fallidos tiene la clave más castigada (`keys`: usuario e IP) en los últimos minutos. */
export async function countRecentLoginFailures(keys) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT COALESCE(MAX(c), 0)::int AS failures FROM (
       SELECT COUNT(*) AS c FROM login_attempts
       WHERE key = ANY($1::text[]) AND attempted_at > now() - make_interval(mins => $2)
       GROUP BY key
     ) t`,
    [keys, LOGIN_LOCK_MINUTES],
  );
  return rows[0].failures;
}

export async function recordLoginFailure(keys) {
  await ensureSchema();
  const pool = getPool();
  await pool.query('INSERT INTO login_attempts (key) SELECT unnest($1::text[])', [keys]);
  // Limpieza: los intentos de hace más de un día ya no sirven.
  await pool.query("DELETE FROM login_attempts WHERE attempted_at < now() - interval '1 day'");
}

export async function clearLoginFailures(keys) {
  await ensureSchema();
  await getPool().query('DELETE FROM login_attempts WHERE key = ANY($1::text[])', [keys]);
}

export async function setUserActive(id, active) {
  await ensureSchema();
  const { rows } = await getPool().query(
    'UPDATE users SET active = $1 WHERE id = $2 RETURNING id, active',
    [active, id],
  );
  return rows[0];
}

export async function resetUserPassword(id, passwordHash) {
  await ensureSchema();
  const { rows } = await getPool().query('UPDATE users SET password_hash = $1 WHERE id = $2 RETURNING id', [
    passwordHash,
    id,
  ]);
  return rows[0];
}

// ---------- Pedidos (compromisos de clientes por productos sin stock aún) ----------

/** Crea un pedido con uno o varios perfumes a la vez (un cliente puede pedir
 * varias cosas en un solo encargo). Todas las líneas comparten un mismo
 * código autocorrelativo (ej. PED-0001) para poder identificar el pedido
 * completo aunque tenga varios perfumes. */
export async function createOrderBatch({ customerName, note, items }) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: codeRows } = await client.query(
      `SELECT 'PED-' || LPAD(nextval('order_code_seq')::text, 4, '0') AS code`,
    );
    const orderCode = codeRows[0].code;

    const created = [];
    for (const item of items) {
      const { rows } = await client.query(
        `INSERT INTO orders (perfume_id, customer_name, quantity, note, order_code)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, perfume_id, customer_name, quantity, note, order_code, fulfilled, created_at`,
        [item.perfumeId, customerName, item.quantity, note || null, orderCode],
      );
      created.push(rows[0]);
    }

    await client.query('COMMIT');
    return { orderCode, orders: created };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function updateOrder(id, { perfumeId, customerName, quantity, note }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `UPDATE orders SET perfume_id = $1, customer_name = $2, quantity = $3, note = $4
     WHERE id = $5
     RETURNING id, perfume_id, customer_name, quantity, note, order_code, fulfilled, created_at`,
    [perfumeId, customerName, quantity, note || null, id],
  );
  return rows[0];
}

export async function listOrders() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT o.id, o.perfume_id, o.customer_name, o.quantity, o.note, o.order_code, o.fulfilled, o.stocked,
           o.created_at, f.name AS perfume_name, f.stock AS perfume_stock,
           best.supplier_name AS best_supplier_name,
           best.tier_label AS best_tier_label,
           best.price AS best_price
    FROM orders o
    JOIN perfumes f ON f.id = o.perfume_id
    LEFT JOIN LATERAL (
      SELECT s.name AS supplier_name, sp.tier_label, sp.price
      FROM supplier_prices sp
      JOIN suppliers s ON s.id = sp.supplier_id
      WHERE sp.perfume_id = f.id
      ORDER BY sp.price ASC
      LIMIT 1
    ) best ON true
    ORDER BY o.fulfilled ASC, o.created_at ASC
  `);
  return rows;
}

/** Ingresa a stock lo que ya se compró de los pedidos, sin pasar por Compras:
 * por cada pedido registra una compra (con su costo unitario, para no perder
 * el costo en Resumen/ganancias), suma la cantidad al stock del perfume y
 * marca el pedido como ingresado para no sumarlo dos veces. */
export async function receiveOrdersToStock(lines, paidWith) {
  await ensureSchema();
  const client = await getPool().connect();
  const perfumeIds = [];
  try {
    await client.query('BEGIN');
    for (const line of lines) {
      const { rows } = await client.query(
        `SELECT id, perfume_id, quantity, customer_name, order_code, stocked
         FROM orders WHERE id = $1 FOR UPDATE`,
        [line.orderId],
      );
      const order = rows[0];
      if (!order) throw new Error('Uno de los pedidos ya no existe.');
      if (order.stocked) throw new Error('Uno de los pedidos ya se había ingresado a stock.');

      const note = `Pedido ${order.order_code || `#${order.id}`} · ${order.customer_name}`;
      await client.query(
        `INSERT INTO purchases (perfume_id, quantity, unit_cost, freight_cost, note, paid_with)
         VALUES ($1, $2, $3, 0, $4, $5)`,
        [order.perfume_id, order.quantity, line.unitCost, note, paidWith],
      );
      await client.query('UPDATE perfumes SET stock = stock + $1 WHERE id = $2', [
        order.quantity,
        order.perfume_id,
      ]);
      await client.query('UPDATE orders SET stocked = true WHERE id = $1', [order.id]);
      perfumeIds.push(order.perfume_id);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  // Cada pedido ingresado es una compra: el precio automático se revisa.
  await autoPriceAfterCostChange(perfumeIds);
  return { count: lines.length };
}

/** Por cada perfume con pedidos pendientes, cuánto se pidió en total, cuánto
 * stock hay ahora (más lo que ya viene en camino), y cuánto falta comprar
 * para cubrir todos esos pedidos. */
export async function listOrderShortfalls() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT f.id AS perfume_id, f.name AS perfume_name, f.stock AS perfume_stock,
           COALESCE(t.units, 0)::int AS in_transit,
           SUM(o.quantity)::int AS ordered_quantity,
           GREATEST(SUM(o.quantity) - f.stock - COALESCE(t.units, 0), 0)::int AS shortfall,
           best.supplier_name AS best_supplier_name,
           best.tier_label AS best_tier_label,
           best.price AS best_price
    FROM orders o
    JOIN perfumes f ON f.id = o.perfume_id
    LEFT JOIN LATERAL (
      SELECT s.name AS supplier_name, sp.tier_label, sp.price
      FROM supplier_prices sp
      JOIN suppliers s ON s.id = sp.supplier_id
      WHERE sp.perfume_id = f.id
      ORDER BY sp.price ASC
      LIMIT 1
    ) best ON true
    LEFT JOIN (
      SELECT perfume_id, SUM(quantity) AS units FROM purchases WHERE in_transit GROUP BY perfume_id
    ) t ON t.perfume_id = f.id
    WHERE o.fulfilled = false
    GROUP BY f.id, f.name, f.stock, t.units, best.supplier_name, best.tier_label, best.price
    HAVING GREATEST(SUM(o.quantity) - f.stock - COALESCE(t.units, 0), 0) > 0
    ORDER BY shortfall DESC
  `);
  return rows;
}

export async function setOrderFulfilled(id, fulfilled) {
  await ensureSchema();
  const { rows } = await getPool().query(
    'UPDATE orders SET fulfilled = $1 WHERE id = $2 RETURNING id, fulfilled',
    [fulfilled, id],
  );
  return rows[0];
}

export async function deleteOrder(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM orders WHERE id = $1', [id]);
}

// ---------- Panderos (rondas numeradas: quién recibe qué y cuándo) ----------

export async function createPanderoGroup({ name, startDate, intervalDays }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `INSERT INTO pandero_groups (name, start_date, interval_days)
     VALUES ($1, $2, $3)
     RETURNING id, name, start_date, interval_days, created_at`,
    [name, startDate, intervalDays],
  );
  return rows[0];
}

export async function deletePanderoGroup(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM pandero_groups WHERE id = $1', [id]);
}

export async function addPanderoEntry({ groupId, customerName, perfumeId }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `INSERT INTO pandero_entries (group_id, position, customer_name, perfume_id)
     VALUES (
       $1,
       COALESCE((SELECT MAX(position) FROM pandero_entries WHERE group_id = $1), 0) + 1,
       $2,
       $3
     )
     RETURNING id, group_id, position, customer_name, perfume_id, fulfilled, created_at`,
    [groupId, customerName, perfumeId],
  );
  return rows[0];
}

// Los números de un pandero se cierran en orden (lib/pandero-turns.mjs): el de
// esta semana es el primero sin cerrar. Cerrar un número guarda quiénes pagaron
// su cuota y empieza la semana siguiente. Entregar el perfume del número de esta
// semana lo cierra; entregar el de uno que viene después (adelantado) no.

/** Bloquea el pandero mientras se entrega o se cierra una semana (dos a la vez no se pisan). */
async function lockPanderoGroup(client, groupId) {
  await client.query('SELECT id FROM pandero_groups WHERE id = $1 FOR UPDATE', [groupId]);
}

/** El turno, ya con su pandero bloqueado. */
async function lockPanderoEntry(client, id) {
  const { rows } = await client.query('SELECT group_id FROM pandero_entries WHERE id = $1', [id]);
  if (!rows[0]) throw new Error('Ese turno ya no está en el pandero.');
  await lockPanderoGroup(client, rows[0].group_id);
  const { rows: locked } = await client.query(
    `SELECT id, group_id, position, perfume_id, customer_name, fulfilled, round_recorded, sale_id
     FROM pandero_entries WHERE id = $1 FOR UPDATE`,
    [id],
  );
  return locked[0];
}

/** El número de esta semana de un pandero: el primero que todavía no se cerró. */
async function currentPanderoNumber(client, groupId) {
  const { rows } = await client.query(
    `SELECT id, group_id, position, customer_name, fulfilled, round_recorded
     FROM pandero_entries WHERE group_id = $1 AND NOT round_recorded
     ORDER BY position LIMIT 1`,
    [groupId],
  );
  return rows[0] || null;
}

/**
 * Cierra la semana de un número: quienes tienen una cuota pagada quedan como
 * los que pagaron en ese número (historial + Resumen) y cada uno usa una. Quien
 * pagó adelantado sigue en «Pagó» la semana nueva; los demás vuelven a «Sin pagar».
 */
async function closePanderoNumber(client, entry) {
  await client.query(
    `INSERT INTO pandero_round_payments (group_id, round_entry_id, payer_entry_id, payer_name, amount)
     SELECT group_id, $1, id, customer_name, $2
     FROM pandero_entries WHERE group_id = $3 AND paid_ahead > 0`,
    [entry.id, PANDERO_CUOTA_AMOUNT, entry.group_id],
  );
  await client.query(
    `UPDATE pandero_entries SET paid_ahead = paid_ahead - 1, paying = paid_ahead > 1
     WHERE group_id = $1 AND paid_ahead > 0`,
    [entry.group_id],
  );
  await client.query('UPDATE pandero_entries SET round_recorded = true WHERE id = $1', [entry.id]);
}

/**
 * Entregar el perfume del pandero es, en la práctica, una venta más: se
 * registra como venta (payment_type 'pandero') para que la vendedora gane su
 * comisión, igual que en cualquier otra venta. El valor de la venta es el total
 * que junta el pandero en cada número (participantes × cuota semanal, ej.
 * 10 × S/ 20 = S/ 200), no el precio de catálogo del perfume. Como se cobra con
 * las cuotas semanales (no con abonos de crédito normales), se registra de una
 * vez como cobrada al 100% para que la comisión quede disponible desde ya.
 */
async function recordPanderoSale(client, entry, { soldByRole, soldByName }) {
  // No se puede entregar un perfume que no está en stock.
  const { rows: stockRows } = await client.query('SELECT name, stock FROM perfumes WHERE id = $1 FOR UPDATE', [
    entry.perfume_id,
  ]);
  const perfume = stockRows[0];
  if (!perfume || perfume.stock < 1) {
    throw new Error(
      `No hay stock de "${perfume?.name || 'este perfume'}" para entregarlo. Ingresa stock primero (Compras o Pedidos).`,
    );
  }
  const { rows: sizeRows } = await client.query(
    'SELECT COUNT(*)::int AS count FROM pandero_entries WHERE group_id = $1',
    [entry.group_id],
  );
  const potValue = sizeRows[0].count * PANDERO_CUOTA_AMOUNT;

  let commissionAmount = null;
  if (soldByRole === 'vendedora') {
    const percent = await getCommissionPercent();
    commissionAmount = Math.round(potValue * percent) / 100;
  }
  const { rows: saleRows } = await client.query(
    `INSERT INTO sales (perfume_id, quantity, unit_price, payment_type, customer_name, sold_by_role, sold_by_name, delivered, commission_amount)
     VALUES ($1, 1, $2, 'pandero', $3, $4, $5, true, $6)
     RETURNING id`,
    [entry.perfume_id, potValue, entry.customer_name, soldByRole || 'admin', soldByName || null, commissionAmount],
  );
  await client.query('INSERT INTO credit_payments (sale_id, amount, note) VALUES ($1, $2, $3)', [
    saleRows[0].id,
    potValue,
    PANDERO_AUTO_PAYMENT_NOTE,
  ]);
  await client.query('UPDATE perfumes SET stock = stock - 1 WHERE id = $1', [entry.perfume_id]);
  await client.query('UPDATE pandero_entries SET sale_id = $1 WHERE id = $2', [saleRows[0].id, entry.id]);
  await writeBreakdown(client, saleRows[0].id);
}

/**
 * Entregar el perfume de un turno: descuenta 1 del stock y registra la venta.
 * Si es el número de esta semana, además cierra la semana. Si es un número que
 * viene después (entrega adelantada), su número no se mueve y las cuotas de
 * esta semana siguen abiertas: su semana se cierra cuando le toque.
 */
export async function deliverPanderoEntry(id, seller = {}) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const entry = await lockPanderoEntry(client, id);
    if (entry.fulfilled) throw new Error('Este turno ya se entregó.');
    const current = await currentPanderoNumber(client, entry.group_id);
    // La venta se registra una sola vez (un turno que ya tenía su semana
    // cerrada, de antes, ya la tiene).
    if (!entry.sale_id && !entry.round_recorded) await recordPanderoSale(client, entry, seller);
    await client.query('UPDATE pandero_entries SET fulfilled = true WHERE id = $1', [entry.id]);
    const closesWeek = current?.id === entry.id;
    if (closesWeek) await closePanderoNumber(client, entry);
    await client.query('COMMIT');
    return { early: !closesWeek && !entry.round_recorded };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Cerrar la semana del número en curso cuando su perfume ya se entregó
 * adelantado: guarda quiénes pagaron y pasa al número siguiente.
 */
export async function closePanderoWeek(groupId) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await lockPanderoGroup(client, groupId);
    const current = await currentPanderoNumber(client, groupId);
    if (!current) throw new Error('Este pandero ya no tiene semanas por cerrar.');
    if (!current.fulfilled) {
      throw new Error(
        `El perfume del número ${current.position} todavía no se entregó: márcalo como entregado y la semana se cierra sola.`,
      );
    }
    await closePanderoNumber(client, current);
    await client.query('COMMIT');
    return { position: current.position };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Deshace una entrega marcada por error: el perfume vuelve al stock y se borra
 * la venta. Si con esa entrega se cerró su semana, también se deshace el
 * cierre: quienes pagaron recuperan su cuota. Una entrega adelantada se puede
 * deshacer siempre; una con su semana cerrada, solo la del último número
 * cerrado, para no desordenar las semanas siguientes.
 */
export async function undoPanderoDelivery(id) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const entry = await lockPanderoEntry(client, id);
    if (!entry.fulfilled && !entry.round_recorded) throw new Error('Este turno todavía no se entregó.');

    if (entry.round_recorded) {
      const { rows: laterClosed } = await client.query(
        'SELECT 1 FROM pandero_entries WHERE group_id = $1 AND round_recorded AND position > $2 LIMIT 1',
        [entry.group_id, entry.position],
      );
      if (laterClosed.length) {
        throw new Error('Solo puedes deshacer la última entrega del pandero. Deshaz primero las que vinieron después.');
      }
    }

    // La venta de la entrega: la guardada, o (entregas antiguas) la venta pandero de ese perfume y cliente.
    let saleId = entry.sale_id;
    if (!saleId && entry.round_recorded) {
      const { rows: found } = await client.query(
        `SELECT s.id FROM sales s JOIN credit_payments cp ON cp.sale_id = s.id AND cp.note = $3
         WHERE s.payment_type = 'pandero' AND s.perfume_id = $1 AND s.customer_name = $2
         ORDER BY s.created_at DESC LIMIT 1`,
        [entry.perfume_id, entry.customer_name, PANDERO_AUTO_PAYMENT_NOTE],
      );
      saleId = found[0]?.id || null;
    }
    if (saleId) {
      const { rows: payouts } = await client.query(
        'SELECT COUNT(*)::int AS count FROM commission_payouts WHERE sale_id = $1',
        [saleId],
      );
      if (payouts[0].count > 0) {
        throw new Error(
          'Ya le pagaste la comisión de esta entrega a la vendedora: no se puede deshacer automáticamente.',
        );
      }
      await client.query('DELETE FROM credit_payments WHERE sale_id = $1', [saleId]);
      await client.query('DELETE FROM sales WHERE id = $1', [saleId]);
      await client.query('UPDATE perfumes SET stock = stock + 1 WHERE id = $1', [entry.perfume_id]);
    }

    // Si su semana estaba cerrada, quienes pagaron esa semana recuperan su cuota.
    let payerIds = [];
    if (entry.round_recorded) {
      const { rows: payers } = await client.query(
        'DELETE FROM pandero_round_payments WHERE round_entry_id = $1 RETURNING payer_entry_id',
        [entry.id],
      );
      payerIds = payers.map((p) => p.payer_entry_id).filter(Boolean);
      if (payerIds.length) {
        await client.query(
          'UPDATE pandero_entries SET paid_ahead = paid_ahead + 1, paying = true WHERE id = ANY($1::int[])',
          [payerIds],
        );
      }
    }
    await client.query(
      'UPDATE pandero_entries SET fulfilled = false, round_recorded = false, sale_id = NULL WHERE id = $1',
      [entry.id],
    );
    await client.query('COMMIT');
    return { restoredStock: Boolean(saleId), payers: payerIds.length };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Cuántas cuotas tiene pagadas un participante y sin usar, contando la de esta
 * semana: 0 = sin pagar, 1 = pagó esta semana, 3 = esta y las 2 siguientes.
 * No puede pasar de las semanas que le quedan al pandero.
 */
export async function setPanderoEntryPaidAhead(id, count) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const entry = await lockPanderoEntry(client, id);
    const { rows } = await client.query(
      'SELECT COUNT(*)::int AS open FROM pandero_entries WHERE group_id = $1 AND NOT round_recorded',
      [entry.group_id],
    );
    const paidAhead = checkPaidAhead(count, rows[0].open);
    await client.query('UPDATE pandero_entries SET paid_ahead = $1, paying = $1 > 0 WHERE id = $2', [
      paidAhead,
      entry.id,
    ]);
    await client.query('COMMIT');
    return { paidAhead };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Corrige (o completa) quiénes pagaron en un número ya cerrado. Reemplaza
 * los pagos guardados de los participantes actuales por los marcados; los de
 * participantes que ya no están en la lista se conservan. */
export async function setPanderoRoundPayers(roundEntryId, payerEntryIds) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: roundRows } = await client.query(
      'SELECT id, group_id, round_recorded FROM pandero_entries WHERE id = $1 FOR UPDATE',
      [roundEntryId],
    );
    const round = roundRows[0];
    if (!round) throw new Error('El número no existe.');
    if (!round.round_recorded) throw new Error('La semana de ese número todavía no se cerró.');

    await client.query(
      'DELETE FROM pandero_round_payments WHERE round_entry_id = $1 AND payer_entry_id IS NOT NULL',
      [round.id],
    );
    await client.query(
      `INSERT INTO pandero_round_payments (group_id, round_entry_id, payer_entry_id, payer_name, amount)
       SELECT group_id, $1, id, customer_name, $2
       FROM pandero_entries WHERE group_id = $3 AND id = ANY($4::int[])`,
      [round.id, PANDERO_CUOTA_AMOUNT, round.group_id, payerEntryIds],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function updatePanderoEntry(id, { customerName, perfumeId }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `UPDATE pandero_entries SET customer_name = $1, perfume_id = $2 WHERE id = $3
     RETURNING id, customer_name, perfume_id`,
    [customerName, perfumeId, id],
  );
  return rows[0];
}

/**
 * Quita un número del pandero. Si es el número de esta semana y `closeWeek`,
 * las cuotas ya cobradas eran para él: se guardan como cobradas de su semana
 * (igual que al cerrarla) y el número siguiente empieza sin esas cuotas. Si no,
 * las cuotas pasan al número siguiente. Los pagos de su semana no se pierden:
 * quedan con su número y nombre.
 */
export async function deletePanderoEntry(id, { closeWeek = false } = {}) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const entry = await lockPanderoEntry(client, id);
    if (closeWeek) {
      const current = await currentPanderoNumber(client, entry.group_id);
      if (current?.id === entry.id) await closePanderoNumber(client, entry);
    }
    await client.query(
      'UPDATE pandero_round_payments SET round_position = $2, round_name = $3 WHERE round_entry_id = $1',
      [entry.id, entry.position, entry.customer_name],
    );
    await client.query('DELETE FROM pandero_entries WHERE id = $1', [entry.id]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function listPanderoGroups() {
  await ensureSchema();
  const { rows: groups } = await getPool().query(
    'SELECT id, name, start_date, interval_days, created_at FROM pandero_groups ORDER BY start_date DESC',
  );
  const { rows: entries } = await getPool().query(`
    SELECT e.id, e.group_id, e.position, e.customer_name, e.perfume_id, e.fulfilled, e.paying,
           e.paid_ahead, e.round_recorded, e.created_at,
           COALESCE(
             (SELECT json_agg(
                json_build_object('payer_entry_id', rp.payer_entry_id, 'payer_name', rp.payer_name, 'amount', rp.amount)
                ORDER BY rp.id)
              FROM pandero_round_payments rp WHERE rp.round_entry_id = e.id),
             '[]'::json
           ) AS round_payments,
           f.name AS perfume_name, f.stock AS perfume_stock,
           (g.start_date + (e.position - 1) * g.interval_days * INTERVAL '1 day')::date AS turn_date
    FROM pandero_entries e
    JOIN perfumes f ON f.id = e.perfume_id
    JOIN pandero_groups g ON g.id = e.group_id
    ORDER BY e.group_id, e.position ASC
  `);
  // Semanas de números que se quitaron del pandero: sus pagos siguen contando.
  const { rows: removedRounds } = await getPool().query(`
    SELECT rp.group_id, rp.round_position AS position, MAX(rp.round_name) AS customer_name,
           (g.start_date + (rp.round_position - 1) * g.interval_days * INTERVAL '1 day')::date AS turn_date,
           json_agg(
             json_build_object('payer_entry_id', rp.payer_entry_id, 'payer_name', rp.payer_name, 'amount', rp.amount)
             ORDER BY rp.id
           ) AS round_payments
    FROM pandero_round_payments rp
    JOIN pandero_groups g ON g.id = rp.group_id
    WHERE rp.round_entry_id IS NULL AND rp.round_position IS NOT NULL
    GROUP BY rp.group_id, rp.round_position, g.start_date, g.interval_days
    ORDER BY rp.round_position
  `);
  return groups.map((group) => ({
    ...group,
    entries: entries.filter((entry) => entry.group_id === group.id),
    removed_rounds: removedRounds.filter((round) => round.group_id === group.id),
  }));
}

// ---------- Proveedores (comparar precios de compra) ----------

export async function createSupplier({ name, note }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `INSERT INTO suppliers (name, note) VALUES ($1, $2)
     RETURNING id, name, note, created_at`,
    [name, note || null],
  );
  return rows[0];
}

export async function deleteSupplier(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM suppliers WHERE id = $1', [id]);
}

export async function listSuppliers() {
  await ensureSchema();
  const { rows } = await getPool().query(
    'SELECT id, name, note, created_at FROM suppliers ORDER BY name ASC',
  );
  return rows;
}

export async function upsertSupplierPrice({ supplierId, perfumeId, tierLabel, price }) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `INSERT INTO supplier_prices (supplier_id, perfume_id, tier_label, price)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (supplier_id, perfume_id, tier_label) DO UPDATE SET price = EXCLUDED.price
     RETURNING id, supplier_id, perfume_id, tier_label, price, created_at`,
    [supplierId, perfumeId, tierLabel, price],
  );
  return rows[0];
}

export async function deleteSupplierPrice(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM supplier_prices WHERE id = $1', [id]);
}

/** Guarda el precio de un producto que el proveedor sí vende pero que todavía
 * no existe en tu catálogo (no se puede vincular a un perfume_id). Se
 * identifica por su nombre tal cual lo escribió el proveedor. */
async function upsertUnlinkedSupplierPrice({ supplierId, productName, tierLabel, price }) {
  const { rows: existing } = await getPool().query(
    `SELECT id FROM supplier_prices
     WHERE supplier_id = $1 AND perfume_id IS NULL AND tier_label = $2 AND lower(product_name) = lower($3)`,
    [supplierId, tierLabel, productName],
  );
  if (existing.length > 0) {
    const { rows } = await getPool().query(
      `UPDATE supplier_prices SET price = $1 WHERE id = $2
       RETURNING id, supplier_id, perfume_id, product_name, tier_label, price, created_at`,
      [price, existing[0].id],
    );
    return rows[0];
  }
  const { rows } = await getPool().query(
    `INSERT INTO supplier_prices (supplier_id, perfume_id, product_name, tier_label, price)
     VALUES ($1, NULL, $2, $3, $4)
     RETURNING id, supplier_id, perfume_id, product_name, tier_label, price, created_at`,
    [supplierId, productName, tierLabel, price],
  );
  return rows[0];
}

// Normaliza un nombre de producto para poder emparejar "HAWAS ICE RASASI 100 ML"
// con el "Hawas Ice" que ya existe en el catálogo, ignorando tamaño/formulación
// y mayúsculas. Ojo: NO se quita "for him"/"for her"/"women" porque en muchos
// perfumes eso es parte real del nombre (ej. "Hawas For Him" es un producto
// distinto de "Hawas Ice", no un simple sufijo genérico).
function normalizeProductName(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\d+\s*(ml|k)\b/gi, ' ')
    .replace(/\b(edp|edt|extrait|eau de parfum|eau de toilette)\b/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Igual que normalizeProductName pero conservando mayúsculas/minúsculas
// originales, para usar como nombre para mostrar cuando un producto de un
// proveedor no existe todavía en el catálogo (sin ml/edp de por medio).
function cleanProductLabel(text) {
  return String(text || '')
    .replace(/\d+\s*(ml|k)\b/gi, ' ')
    .replace(/\b(edp|edt|extrait|eau de parfum|eau de toilette)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchPerfumeByName(perfumes, rawName) {
  const normalized = normalizeProductName(rawName);
  if (!normalized) return { match: null, ambiguous: false };

  const exact = perfumes.find((p) => normalizeProductName(p.name) === normalized);
  if (exact) return { match: exact, ambiguous: false };

  const contained = perfumes.filter((p) => {
    const pName = normalizeProductName(p.name);
    return pName && (normalized.includes(pName) || pName.includes(normalized));
  });
  if (contained.length === 1) return { match: contained[0], ambiguous: false };
  if (contained.length === 0) {
    // Respaldo: alguien tipeó "9PM" sin espacio y el catálogo tiene "9 PM".
    // Se repite la comparación ignorando espacios antes de rendirse.
    const tight = normalized.replace(/\s+/g, '');
    const tightExact = perfumes.find((p) => normalizeProductName(p.name).replace(/\s+/g, '') === tight);
    if (tightExact) return { match: tightExact, ambiguous: false };
  }
  if (contained.length > 1) return { match: null, ambiguous: true };
  return { match: null, ambiguous: false };
}

/** Separa una línea pegada en "producto" + "precio". Si viene de pegar celdas
 * de una hoja de cálculo, las columnas llegan separadas por tab (se usa la
 * última celda como precio). Si no, se busca el último número de la línea
 * (con "S/" opcional adelante) y todo lo anterior es el nombre del producto. */
function splitProductAndPrice(line) {
  if (line.includes('\t')) {
    const cells = line
      .split('\t')
      .map((cell) => cell.trim())
      .filter(Boolean);
    if (cells.length >= 2) {
      return { productRaw: cells.slice(0, -1).join(' '), priceRaw: cells[cells.length - 1] };
    }
  }

  const match = line.match(/^(.*?)[\s:,–—-]+(?:s\/\.?\s*)?(\d+(?:[.,]\d{1,2})?)\s*$/i);
  if (!match) return null;
  return { productRaw: match[1].trim(), priceRaw: match[2] };
}

/** Pega varias líneas "Producto: Precio" (o separadas por tab, como al copiar
 * de una hoja de cálculo) de una sola vez para un proveedor + nivel de
 * precio, emparejando cada producto contra el catálogo ya existente. Si un
 * producto no existe en el catálogo igual se guarda (sin vincular a ningún
 * perfume) para que aparezca en la comparación de precios como algo que el
 * proveedor sí ofrece pero que tú todavía no vendes. Solo queda sin guardar
 * lo que no se pudo leer (falta el precio) o lo que es ambiguo (coincide con
 * más de un perfume del catálogo). */
export async function bulkUpsertSupplierPrices({ supplierId, tierLabel, rawText }) {
  await ensureSchema();
  const perfumes = await listPerfumes();

  const lines = String(rawText || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const matched = [];
  const unlinked = [];
  const ambiguous = [];
  const failed = [];

  for (const line of lines) {
    const split = splitProductAndPrice(line);
    if (!split) {
      failed.push({ line, reason: 'No se encontró un precio en la línea.' });
      continue;
    }
    const { productRaw } = split;
    const price = Number(String(split.priceRaw).replace(',', '.').replace(/[^\d.]/g, ''));
    if (!productRaw || Number.isNaN(price) || price <= 0) {
      failed.push({ line, reason: 'No se pudo leer el producto o el precio.' });
      continue;
    }

    const { match, ambiguous: isAmbiguous } = matchPerfumeByName(perfumes, productRaw);
    if (isAmbiguous) {
      ambiguous.push({ line, productRaw });
      continue;
    }
    if (!match) {
      const cleanName = cleanProductLabel(productRaw) || productRaw;
      const saved = await upsertUnlinkedSupplierPrice({ supplierId, productName: cleanName, tierLabel, price });
      unlinked.push({ line, perfumeName: cleanName, price: saved.price });
      continue;
    }

    const saved = await upsertSupplierPrice({ supplierId, perfumeId: match.id, tierLabel, price });
    matched.push({ line, perfumeId: match.id, perfumeName: match.name, price: saved.price });
  }

  return { matched, unlinked, ambiguous, failed };
}

/**
 * Vuelve a vincular con el catálogo los precios de proveedor que quedaron
 * "Sin catálogo" porque, al pegarlos, el perfume todavía no existía (o tenía
 * otro nombre). Solo acepta nombres iguales una vez normalizados (sin
 * mayúsculas, ml, EDP ni espacios): nunca une por parecido, para no mezclar
 * variantes como "Eclaire" y "Eclaire Banofi". Si ese proveedor ya tenía un
 * precio vinculado en el mismo nivel, el suelto sobra y se borra.
 */
export async function relinkSupplierPrices() {
  await ensureSchema();
  const pool = getPool();
  const { rows: unlinked } = await pool.query(
    'SELECT id, supplier_id, product_name, tier_label FROM supplier_prices WHERE perfume_id IS NULL',
  );
  if (unlinked.length === 0) return 0;

  const tight = (text) => normalizeProductName(text).replace(/\s+/g, '');
  const { rows: perfumes } = await pool.query('SELECT id, name FROM perfumes');
  const byName = new Map();
  const byInfoKey = new Map();
  for (const perfume of perfumes) {
    const key = tight(perfume.name);
    // Dos perfumes con el mismo nombre normalizado: ambiguo, no se vincula.
    byName.set(key, byName.has(key) ? null : perfume.id);
    const infoKey = perfumeInfoKey(perfume.name);
    byInfoKey.set(infoKey, byInfoKey.has(infoKey) ? null : perfume.id);
  }
  // Mismo perfume escrito distinto (ver NAME_ALIASES), ej. "Eclaire Banofi" = "Eclaire Bonoffi".
  const aliasMatch = (name) => {
    const target = NAME_ALIASES.get(perfumeInfoKey(name));
    return target ? byInfoKey.get(target) : undefined;
  };

  let linked = 0;
  for (const row of unlinked) {
    const perfumeId = byName.get(tight(row.product_name)) || aliasMatch(row.product_name);
    if (!perfumeId) continue;
    const { rows: existing } = await pool.query(
      'SELECT id FROM supplier_prices WHERE supplier_id = $1 AND perfume_id = $2 AND tier_label = $3',
      [row.supplier_id, perfumeId, row.tier_label],
    );
    if (existing.length > 0) {
      await pool.query('DELETE FROM supplier_prices WHERE id = $1', [row.id]);
    } else {
      await pool.query('UPDATE supplier_prices SET perfume_id = $1 WHERE id = $2', [perfumeId, row.id]);
    }
    linked += 1;
  }
  return linked;
}

/** Proveedores con cuántos productos y niveles de precio tienen cargados. */
export async function listSupplierSummaries() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT s.id, s.name, s.note,
           COUNT(DISTINCT COALESCE(sp.perfume_id::text, lower(sp.product_name)))::int AS product_count,
           COUNT(DISTINCT sp.tier_label)::int AS tier_count
    FROM suppliers s
    LEFT JOIN supplier_prices sp ON sp.supplier_id = s.id
    GROUP BY s.id
    ORDER BY s.name ASC
  `);
  return rows;
}

export async function listSupplierPrices(supplierId) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT sp.id, sp.perfume_id, sp.tier_label, sp.price, sp.created_at,
            COALESCE(f.name, sp.product_name) AS perfume_name,
            (sp.perfume_id IS NULL) AS unlinked
     FROM supplier_prices sp
     LEFT JOIN perfumes f ON f.id = sp.perfume_id
     WHERE sp.supplier_id = $1
     ORDER BY perfume_name ASC, sp.price ASC`,
    [supplierId],
  );
  return rows;
}

/** Por cada perfume con al menos un precio de proveedor registrado, todas las
 * opciones (proveedor + nivel + precio) ordenadas de más barata a más cara. */
export async function listPriceComparison() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT sp.perfume_id, COALESCE(f.name, sp.product_name) AS perfume_name, sp.id, sp.tier_label, sp.price,
           s.id AS supplier_id, s.name AS supplier_name
    FROM supplier_prices sp
    LEFT JOIN perfumes f ON f.id = sp.perfume_id
    JOIN suppliers s ON s.id = sp.supplier_id
    ORDER BY COALESCE(f.name, sp.product_name) ASC, sp.price ASC
  `);

  // Los perfumes del catálogo se agrupan por perfume_id. Los que un proveedor
  // ofrece pero que todavía no están en el catálogo (perfume_id NULL) se
  // agrupan por nombre normalizado, para no perderlos de la comparación.
  const byGroup = new Map();
  for (const row of rows) {
    const isLinked = row.perfume_id != null;
    const groupKey = isLinked ? `p${row.perfume_id}` : `u${normalizeProductName(row.perfume_name)}`;
    if (!byGroup.has(groupKey)) {
      byGroup.set(groupKey, {
        perfumeId: row.perfume_id,
        perfumeName: row.perfume_name,
        unlinked: !isLinked,
        options: [],
      });
    }
    byGroup.get(groupKey).options.push({
      id: row.id,
      supplierId: row.supplier_id,
      supplierName: row.supplier_name,
      tierLabel: row.tier_label,
      price: row.price,
    });
  }
  return Array.from(byGroup.values());
}

/** Tu regla de precios lista para calcular (lib/pricing.mjs): margen, redondeo, comisión e impuesto. */
export async function getPricingRule() {
  const [config, commissionPercent, distribution] = await Promise.all([
    getPricingConfig(),
    getCommissionPercent(),
    getDistributionConfig(),
  ]);
  return {
    marginPercent: config.marginPercent,
    rounding: config.rounding,
    commissionPercent: Number(commissionPercent),
    taxPercent: distribution.taxPercent,
    configured: config.configured,
  };
}

/**
 * Agrega al catálogo, de una vez, los perfumes que tus proveedores ofrecen y
 * que todavía no tienes. Precio de venta desde el mejor precio por mayor entre
 * los proveedores (ver lib/supplier-pricing.js): con `useRule`, el de tu regla
 * de precios (margen limpio %, lib/pricing.mjs); si no, costo + `margin` soles.
 * Se crean sin imagen: la tienda no los muestra hasta que les subas su foto.
 * Con `updateExisting`, también recalcula el precio de los que ya están en el
 * catálogo (menos los de precio fijo). Todo en una sola transacción.
 */
export async function addMissingSupplierProductsToCatalog({ margin, updateExisting = false, useRule = false }) {
  await ensureSchema();
  const [comparison, { rows: currentPrices }, rule] = await Promise.all([
    listPriceComparison(),
    getPool().query('SELECT id, price, price_locked FROM perfumes'),
    useRule ? getPricingRule() : Promise.resolve(null),
  ]);
  const priceById = new Map(currentPrices.map((p) => [p.id, Number(p.price)]));
  const lockedIds = new Set(currentPrices.filter((p) => p.price_locked).map((p) => p.id));
  const toCreate = [];
  const toUpdate = [];
  const toComplete = [];
  for (const row of comparison) {
    const best = bestWholesaleOption(row.options, 'mayor');
    if (!best) continue;
    const price = rule ? suggestPrice(best.price, rule) : salePrice(best.price, margin);
    if (price == null) continue;
    // Ficha del perfume (categoría, marca, notas, descripción) si se conoce.
    const info = findPerfumeInfo(row.perfumeName) || {};
    if (row.unlinked) {
      toCreate.push({ name: catalogName(row.perfumeName), price, info });
    } else {
      if (updateExisting && !lockedIds.has(row.perfumeId) && priceById.get(row.perfumeId) !== price) {
        toUpdate.push({ id: row.perfumeId, price });
      }
      if (info.brand) toComplete.push({ id: row.perfumeId, info });
    }
  }

  const client = await getPool().connect();
  let completed = 0;
  try {
    await client.query('BEGIN');
    for (const { name, price, info } of toCreate) {
      await client.query(
        `INSERT INTO perfumes (name, price, image_url, category, brand, notes, description)
         VALUES ($1, $2, '', $3, $4, $5, $6)`,
        [name, price, info.category || null, info.brand || null, info.notes || null, info.description || null],
      );
    }
    for (const item of toUpdate) {
      if (rule) {
        // Con tu regla, el precio "antes" mantiene el mismo % de descuento.
        const { rows } = await client.query('SELECT price, compare_price FROM perfumes WHERE id = $1 FOR UPDATE', [item.id]);
        const compare = scaleComparePrice(rows[0]?.compare_price, rows[0]?.price, item.price, rule.rounding);
        await client.query('UPDATE perfumes SET price = $1, compare_price = $2 WHERE id = $3', [item.price, compare, item.id]);
      } else {
        await client.query('UPDATE perfumes SET price = $1 WHERE id = $2', [item.price, item.id]);
      }
    }
    // A los que ya estaban en el catálogo solo se les completan los datos vacíos:
    // nunca se reemplaza lo que escribiste a mano.
    for (const { id, info } of toComplete) {
      const { rowCount } = await client.query(
        `UPDATE perfumes
         SET category = COALESCE(NULLIF(category, ''), $2),
             brand = COALESCE(NULLIF(brand, ''), $3),
             notes = COALESCE(NULLIF(notes, ''), $4),
             description = COALESCE(NULLIF(description, ''), $5)
         WHERE id = $1
           AND ((COALESCE(category, '') = '' AND $2::text IS NOT NULL)
             OR (COALESCE(brand, '') = '' AND $3::text IS NOT NULL)
             OR (COALESCE(notes, '') = '' AND $4::text IS NOT NULL)
             OR (COALESCE(description, '') = '' AND $5::text IS NOT NULL))`,
        [id, info.category || null, info.brand || null, info.notes || null, info.description || null],
      );
      completed += rowCount;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  // Los precios de proveedor que estaban "Sin catálogo" quedan unidos a los
  // perfumes recién creados (mismo nombre).
  await relinkSupplierPrices();
  return {
    created: toCreate.length,
    updated: toUpdate.length,
    completed,
    withoutInfo: toCreate.filter((item) => !item.info.notes).map((item) => item.name),
  };
}

// ---------- Deudas (con saldo) ----------

/**
 * Un DATE de la base como 'YYYY-MM-DD'. pg lo entrega como Date a medianoche
 * local, así que se leen las partes locales para no correr el día.
 */
function isoDay(value) {
  if (!value) return null;
  if (!(value instanceof Date)) return String(value).slice(0, 10);
  const pad = (n) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/**
 * Deudas con lo pagado, el saldo y su historial de pagos. Primero las que tienen saldo.
 * Los préstamos en cuotas traen además `loan`: en qué cuota vas, la próxima fecha y cuánto pagar.
 */
export async function listDebts() {
  await ensureSchema();
  const pool = getPool();
  const [{ rows: debts }, { rows: payments }] = await Promise.all([
    pool.query(`
      SELECT d.id, d.creditor, d.description, d.total, d.due_date, d.created_at,
             d.principal, d.installments, d.installment_amount, d.first_due_date, d.funds_investment,
             COALESCE(SUM(p.amount), 0) AS paid
      FROM debts d LEFT JOIN debt_payments p ON p.debt_id = d.id
      GROUP BY d.id
    `),
    pool.query(
      'SELECT id, debt_id, amount, paid_with, note, paid_at FROM debt_payments ORDER BY paid_at DESC, id DESC',
    ),
  ]);
  return debts
    .map((debt) => {
      const total = Number(debt.total);
      const paid = Math.round(Number(debt.paid) * 100) / 100;
      const installmentAmount = debt.installment_amount == null ? null : Number(debt.installment_amount);
      const firstDueDate = isoDay(debt.first_due_date);
      const isLoan = debt.installments > 0 && installmentAmount > 0 && Boolean(firstDueDate);
      return {
        ...debt,
        due_date: isoDay(debt.due_date),
        first_due_date: firstDueDate,
        total,
        paid,
        balance: Math.max(Math.round((total - paid) * 100) / 100, 0),
        principal: debt.principal == null ? null : Number(debt.principal),
        installment_amount: installmentAmount,
        loan: isLoan
          ? loanStatus({ installments: debt.installments, installmentAmount, firstDueDate, paid })
          : null,
        payments: payments.filter((p) => p.debt_id === debt.id),
      };
    })
    .sort((a, b) => Number(b.balance > 0) - Number(a.balance > 0) || new Date(b.created_at) - new Date(a.created_at));
}

const DEBT_COLUMNS = [
  'creditor',
  'description',
  'total',
  'due_date',
  'principal',
  'installments',
  'installment_amount',
  'first_due_date',
  'funds_investment',
];

function debtValues(debt) {
  return [
    debt.creditor,
    debt.description || null,
    debt.total,
    debt.dueDate || null,
    debt.principal ?? null,
    debt.installments ?? null,
    debt.installmentAmount ?? null,
    debt.firstDueDate || null,
    Boolean(debt.fundsInvestment),
  ];
}

/** `debt`: creditor, description, total, dueDate y, si es préstamo en cuotas, principal, installments, installmentAmount, firstDueDate. */
export async function createDebt(debt) {
  await ensureSchema();
  await getPool().query(
    `INSERT INTO debts (${DEBT_COLUMNS.join(', ')}) VALUES (${DEBT_COLUMNS.map((_, i) => `$${i + 1}`).join(', ')})`,
    debtValues(debt),
  );
}

export async function updateDebt(id, debt) {
  await ensureSchema();
  const { rows } = await getPool().query(
    'SELECT COALESCE(SUM(amount), 0) AS paid FROM debt_payments WHERE debt_id = $1',
    [id],
  );
  if (debt.total < Number(rows[0].paid)) {
    throw new Error(`El total no puede ser menor a lo que ya pagaste (S/ ${Number(rows[0].paid).toFixed(2)}).`);
  }
  await getPool().query(
    `UPDATE debts SET ${DEBT_COLUMNS.map((column, i) => `${column} = $${i + 1}`).join(', ')}
     WHERE id = $${DEBT_COLUMNS.length + 1}`,
    [...debtValues(debt), id],
  );
}

/** Borra la deuda y sus pagos (dejan de contar como salida de dinero). */
export async function deleteDebt(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM debts WHERE id = $1', [id]);
}

export async function addDebtPayment({ debtId, amount, paidWith, note, paidAt }) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    // Bloquea la deuda para que dos pagos a la vez no superen el saldo.
    const { rows } = await client.query('SELECT total FROM debts WHERE id = $1 FOR UPDATE', [debtId]);
    if (!rows[0]) throw new Error('La deuda no existe.');
    const { rows: paidRows } = await client.query(
      'SELECT COALESCE(SUM(amount), 0) AS paid FROM debt_payments WHERE debt_id = $1',
      [debtId],
    );
    const balance = Math.round((Number(rows[0].total) - Number(paidRows[0].paid)) * 100) / 100;
    if (amount > balance) {
      throw new Error(`El pago no puede ser mayor al saldo (S/ ${balance.toFixed(2)}).`);
    }
    await client.query(
      `INSERT INTO debt_payments (debt_id, amount, paid_with, note, paid_at)
       VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, now()))`,
      [debtId, amount, paidWith, note || null, paidAt || null],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteDebtPayment(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM debt_payments WHERE id = $1', [id]);
}

/**
 * Paga de una vez a la vendedora toda la comisión ya disponible (la de ventas
 * que el cliente ya pagó). Usa la misma regla que el botón de cada venta en
 * Comisiones. Devuelve cuánto se pagó en total.
 */
export async function payAllAvailableCommissions() {
  await ensureSchema();
  const { rows } = await getPool().query(`
    SELECT s.id
    FROM sales s
    LEFT JOIN (SELECT sale_id, SUM(amount) AS paid FROM credit_payments GROUP BY sale_id) cp ON cp.sale_id = s.id
    WHERE s.commission_amount IS NOT NULL
      AND ROUND(
            CASE WHEN s.payment_type = 'contado' OR s.quantity * s.unit_price <= 0
              THEN s.commission_amount
              ELSE s.commission_amount * LEAST(COALESCE(cp.paid, 0) / (s.quantity * s.unit_price), 1)
            END, 2) > s.commission_paid_amount + 0.004
  `);
  let total = 0;
  for (const { id } of rows) {
    const before = await getPool().query('SELECT commission_paid_amount FROM sales WHERE id = $1', [id]);
    const after = await payAvailableCommission(id);
    total += Number(after.commission_paid_amount) - Number(before.rows[0].commission_paid_amount);
  }
  return Math.round(total * 100) / 100;
}

// ---------- Venta rápida (varios perfumes en una sola venta) ----------

/**
 * Registra una venta de uno o varios perfumes en una sola transacción: si
 * falta stock de alguno, no se guarda nada. Cada perfume queda como una venta
 * (así funcionan stock, comisiones y Por cobrar). Si es a crédito y el cliente
 * dejó algo a cuenta, el abono se reparte en orden entre los perfumes.
 */
export async function createSalesBatch({
  items,
  paymentType,
  customerName,
  soldByRole,
  soldByName,
  delivered,
  initialPayment = 0,
  logistics = 0,
  otherCosts = 0,
}) {
  await ensureSchema();
  const percent = soldByRole === 'vendedora' ? await getCommissionPercent() : null;
  const config = await getDistributionConfig();
  // El envío y otros gastos de la venta se reparten entre los perfumes según su total.
  const weights = items.map((item) => item.quantity * item.unitPrice);
  const logisticsShares = splitProportionally(logistics, weights);
  const otherShares = splitProportionally(otherCosts, weights);
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const saleIds = [];
    let remaining = paymentType === 'credito' ? Math.max(Number(initialPayment) || 0, 0) : 0;
    for (const [index, item] of items.entries()) {
      const { rows: perfumeRows } = await client.query(
        'SELECT name, stock FROM perfumes WHERE id = $1 FOR UPDATE',
        [item.perfumeId],
      );
      const perfume = perfumeRows[0];
      if (!perfume) throw new Error('Uno de los perfumes ya no existe.');
      // Un decant sale de los ml abiertos; un frasco, del stock.
      const decantMl = item.decantMl ? Number(item.decantMl) : null;
      let decantUnitCostValue = null;
      if (decantMl) {
        decantUnitCostValue = await takeDecantMl(client, { perfumeId: item.perfumeId, quantity: item.quantity, decantMl });
      } else if (perfume.stock < item.quantity) {
        throw new Error(
          `No hay suficiente stock de ${perfume.name} (tienes ${perfume.stock}). Registra la compra primero.`,
        );
      }
      const total = Math.round(item.quantity * item.unitPrice * 100) / 100;
      const commissionAmount = percent == null ? null : Math.round(total * percent) / 100;
      const logisticsCost = logisticsShares[index] || 0;
      const otherCost = otherShares[index] || 0;
      const { rows } = await client.query(
        `INSERT INTO sales (perfume_id, quantity, unit_price, payment_type, customer_name, sold_by_role, sold_by_name,
           delivered, commission_amount, logistics_cost, other_costs, decant_ml, decant_unit_cost)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [
          item.perfumeId,
          item.quantity,
          item.unitPrice,
          paymentType,
          customerName || null,
          soldByRole,
          soldByName || null,
          delivered,
          commissionAmount,
          logisticsCost,
          otherCost,
          decantMl,
          decantUnitCostValue,
        ],
      );
      const saleId = rows[0].id;
      if (!decantMl) {
        await client.query('UPDATE perfumes SET stock = stock - $1 WHERE id = $2', [item.quantity, item.perfumeId]);
      }
      saleIds.push(saleId);

      // El envío y los otros gastos son dinero que salió: quedan como gasto de la Caja,
      // vinculados a esta venta (no se vuelven a descontar de la Reserva).
      const who = customerName ? ` · ${customerName}` : '';
      if (logisticsCost > 0) {
        await client.query(
          `INSERT INTO expenses (description, amount, paid_with, category, sale_id)
           VALUES ($1, $2, 'ganancias', 'fletes', $3)`,
          [`Envío de la venta: ${perfume.name}${who}`, logisticsCost, saleId],
        );
      }
      if (otherCost > 0) {
        await client.query(
          `INSERT INTO expenses (description, amount, paid_with, category, sale_id)
           VALUES ($1, $2, 'ganancias', 'otros', $3)`,
          [`Otro gasto de la venta: ${perfume.name}${who}`, otherCost, saleId],
        );
      }

      if (remaining > 0) {
        const applied = Math.min(remaining, total);
        await client.query(
          `INSERT INTO credit_payments (sale_id, amount, note) VALUES ($1, $2, 'A cuenta al vender')`,
          [saleId, applied],
        );
        remaining = Math.round((remaining - applied) * 100) / 100;
      }
      await writeBreakdown(client, saleId, { config });
    }
    if (remaining > 0) throw new Error('Lo que dejó a cuenta es más que el total de la venta.');
    await client.query('COMMIT');
    return saleIds;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Nombres de clientes usados antes (para sugerirlos al vender). */
export async function listCustomerNames(limit = 300) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT customer_name AS name, MAX(created_at) AS last
     FROM sales WHERE COALESCE(customer_name, '') <> '' AND customer_name NOT LIKE '%(web %'
     GROUP BY customer_name ORDER BY last DESC LIMIT $1`,
    [limit],
  );
  return rows.map((r) => r.name);
}

// ---------- Precios automáticos (lib/pricing.mjs) ----------

const PRICING_KEY = 'pricing_config';

/** Regla de precios guardada. `configured` es false si nunca la guardaste (y entonces no hay nada automático). */
export async function getPricingConfig() {
  await ensureSchema();
  const { rows } = await getPool().query('SELECT value FROM settings WHERE key = $1', [PRICING_KEY]);
  try {
    return { ...normalizePricingConfig(rows[0] ? JSON.parse(rows[0].value) : {}), configured: Boolean(rows[0]) };
  } catch (error) {
    return { ...normalizePricingConfig({}), configured: false };
  }
}

export async function savePricingConfig(input) {
  await ensureSchema();
  const config = normalizePricingConfig(input);
  await getPool().query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [PRICING_KEY, JSON.stringify(config)],
  );
  return { ...config, configured: true };
}

/**
 * Cada perfume con el costo que usa la regla de precios y su precio sugerido:
 * el costo promedio de tus compras (con flete, el mismo de tus reportes) o, si
 * nunca lo compraste, el precio por mayor más barato de tus proveedores. Del
 * precio se descuentan la comisión de la vendedora y el impuesto.
 */
export async function getPricingPlan(config = null) {
  await ensureSchema();
  const [rule, commissionPercent, distribution, comparison, { rows }] = await Promise.all([
    config ? Promise.resolve(config) : getPricingConfig(),
    getCommissionPercent(),
    getDistributionConfig(),
    listPriceComparison(),
    getPool().query(`
      SELECT f.id, f.name, f.price, f.compare_price, f.stock, f.price_locked, f.image_url,
             pc.avg_cost, COALESCE(pc.units, 0)::int AS purchased_units
      FROM perfumes f
      LEFT JOIN (
        SELECT perfume_id, SUM(quantity * unit_cost + freight_cost) / NULLIF(SUM(quantity), 0) AS avg_cost,
               SUM(quantity) AS units
        FROM purchases WHERE NOT not_received GROUP BY perfume_id
      ) pc ON pc.perfume_id = f.id
      ORDER BY f.name
    `),
  ]);
  const supplierBest = new Map();
  for (const row of comparison) {
    if (row.unlinked || row.perfumeId == null) continue;
    const best = bestWholesaleOption(row.options, 'mayor');
    if (best) supplierBest.set(row.perfumeId, best);
  }
  const rates = { commissionPercent: Number(commissionPercent), taxPercent: distribution.taxPercent };
  const items = rows.map((r) => {
    const avgCost = r.avg_cost == null ? null : Math.round(Number(r.avg_cost) * 100) / 100;
    const supplier = supplierBest.get(r.id);
    return {
      id: r.id,
      name: r.name,
      price: Number(r.price) || 0,
      comparePrice: r.compare_price == null ? null : Number(r.compare_price),
      stock: Number(r.stock) || 0,
      locked: r.price_locked,
      hasImage: Boolean(r.image_url),
      avgCost,
      purchasedUnits: r.purchased_units,
      cost: avgCost ?? (supplier ? Number(supplier.price) : null),
      costSource: avgCost != null ? 'compras' : supplier ? `${supplier.supplierName} · ${supplier.tierLabel}` : null,
    };
  });
  return { config: rule, rates, items: planPrices(items, rule, rates) };
}

/**
 * Cambia el precio de varios perfumes en una transacción. Si tenían un precio
 * "antes" (descuento), se ajusta para mantener el mismo % de descuento.
 * `updates`: [{ id, price }]. Devuelve cuántos precios cambiaron.
 */
export async function setPerfumePrices(updates, rounding) {
  await ensureSchema();
  if (!updates.length) return 0;
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    let changed = 0;
    for (const { id, price } of updates) {
      const { rows } = await client.query('SELECT price, compare_price FROM perfumes WHERE id = $1 FOR UPDATE', [id]);
      if (!rows[0] || Number(rows[0].price) === Number(price)) continue;
      const compare = scaleComparePrice(rows[0].compare_price, rows[0].price, price, rounding);
      await client.query('UPDATE perfumes SET price = $1, compare_price = $2 WHERE id = $3', [price, compare, id]);
      changed += 1;
    }
    await client.query('COMMIT');
    return changed;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Precio fijo: la automatización no lo cambia (para promociones o precios especiales). */
export async function setPriceLocked(id, locked) {
  await ensureSchema();
  await getPool().query('UPDATE perfumes SET price_locked = $1 WHERE id = $2', [Boolean(locked), id]);
}

/**
 * Si tu regla está en automático, sube al precio de tu margen los perfumes
 * (de `perfumeIds`, o todos) que quedaron por debajo. Nunca baja precios ni
 * toca los de precio fijo. Devuelve los que cambiaron: [{ id, name, from, to }].
 */
export async function syncAutoPrices({ perfumeIds = null } = {}) {
  const config = await getPricingConfig();
  if (!config.auto) return [];
  const { items } = await getPricingPlan(config);
  const ids = perfumeIds ? new Set(perfumeIds.map(Number)) : null;
  const targets = items.filter((item) => item.status === 'subir' && (!ids || ids.has(item.id)));
  if (targets.length === 0) return [];
  await setPerfumePrices(
    targets.map((t) => ({ id: t.id, price: t.suggested })),
    config.rounding,
  );
  return targets.map((t) => ({ id: t.id, name: t.name, from: t.price, to: t.suggested }));
}

/**
 * Después de algo que cambia el costo (una compra, un precio de proveedor):
 * aplica el precio automático. Nunca hace fallar lo que ya se guardó.
 * Devuelve el nuevo precio del primer perfume, o null si no cambió.
 */
export async function autoPriceAfterCostChange(perfumeIds) {
  try {
    const changed = await syncAutoPrices({ perfumeIds });
    return changed[0]?.to ?? null;
  } catch (error) {
    console.error('No se pudo aplicar el precio automático:', error);
    return null;
  }
}

// ---------- Decants (lib/decants.mjs) ----------

const DECANT_KEY = 'decant_config';

export async function getDecantConfig() {
  await ensureSchema();
  const { rows } = await getPool().query('SELECT value FROM settings WHERE key = $1', [DECANT_KEY]);
  try {
    return normalizeDecantConfig(rows[0] ? JSON.parse(rows[0].value) : {});
  } catch (error) {
    return normalizeDecantConfig({});
  }
}

export async function saveDecantConfig(input) {
  await ensureSchema();
  const config = normalizeDecantConfig(input);
  await getPool().query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [DECANT_KEY, JSON.stringify(config)],
  );
  return config;
}

/**
 * Cada perfume con lo necesario para vender decants: ml del frasco, ml ya
 * abiertos, costo por ml (el de los frascos abiertos; si no queda nada abierto,
 * el del frasco: costo promedio de compra o precio del proveedor ÷ ml) y el
 * precio de cada tamaño con el margen de decants y el redondeo de tu regla.
 */
export async function listDecantCatalog() {
  await ensureSchema();
  const [config, plan, { rows }] = await Promise.all([
    getDecantConfig(),
    getPricingPlan(),
    getPool().query('SELECT id, volume_ml, decant_ml, decant_cost_per_ml, decants_enabled FROM perfumes'),
  ]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const rates = { ...plan.rates, rounding: plan.config.rounding };
  const items = plan.items.map((item) => {
    const d = byId.get(item.id) || {};
    const volumeMl = Number(d.volume_ml) || DEFAULT_BOTTLE_ML;
    const poolMl = Math.round((Number(d.decant_ml) || 0) * 100) / 100;
    const poolPerMl = d.decant_cost_per_ml == null ? null : Number(d.decant_cost_per_ml);
    const perMl = poolMl > 0 && poolPerMl != null ? poolPerMl : costPerMl(item.cost, volumeMl);
    return {
      id: item.id,
      name: item.name,
      stock: item.stock,
      price: item.price,
      hasImage: item.hasImage,
      bottleCost: item.cost,
      costSource: item.costSource,
      volumeMl,
      poolMl,
      perMl,
      enabled: Boolean(d.decants_enabled),
      sizes: decantPrices(perMl, config, rates),
    };
  });
  return { config, rates, items };
}

/** Tamaños con precio de los perfumes que venden decants: Map(id → [{ ml, price }]). */
export async function getDecantOffers() {
  const { items } = await listDecantCatalog();
  const offers = new Map();
  for (const item of items) {
    if (!item.enabled) continue;
    const sizes = item.sizes.filter((s) => s.price != null).map((s) => ({ ml: s.ml, price: s.price }));
    if (sizes.length) offers.set(item.id, sizes);
  }
  return offers;
}

/** Ajustes de decants de un perfume: ml del frasco y si se venden en la tienda. */
export async function updatePerfumeDecantSettings(id, { volumeMl, enabled }) {
  await ensureSchema();
  await getPool().query('UPDATE perfumes SET volume_ml = $1, decants_enabled = $2 WHERE id = $3', [
    volumeMl,
    Boolean(enabled),
    id,
  ]);
}

/**
 * Abre un frasco para decants: sale 1 del stock y sus ml pasan a la reserva de
 * decants, con su costo (promedio de compra o precio del proveedor).
 */
export async function openBottleForDecants(id) {
  await ensureSchema();
  const plan = await getPricingPlan();
  const item = plan.items.find((p) => p.id === id);
  if (!item) throw new Error('El perfume no existe.');
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT name, stock, volume_ml, decant_ml, decant_cost_per_ml FROM perfumes WHERE id = $1 FOR UPDATE',
      [id],
    );
    const p = rows[0];
    if (Number(p.stock) < 1) throw new Error(`No tienes frascos de ${p.name} en stock: registra la compra primero.`);
    const next = openBottle({
      poolMl: Number(p.decant_ml),
      poolPerMl: p.decant_cost_per_ml == null ? null : Number(p.decant_cost_per_ml),
      bottleMl: Number(p.volume_ml) || DEFAULT_BOTTLE_ML,
      bottleCost: item.avgCost ?? item.cost,
    });
    await client.query(
      'UPDATE perfumes SET stock = stock - 1, decant_ml = $1, decant_cost_per_ml = $2 WHERE id = $3',
      [next.ml, next.perMl, id],
    );
    await client.query('COMMIT');
    return next;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Corrige los ml que quedan para decants (lo usado en probadores, lo derramado…). */
export async function setDecantMl(id, ml) {
  await ensureSchema();
  await getPool().query('UPDATE perfumes SET decant_ml = $1 WHERE id = $2', [ml, id]);
}

/**
 * Dentro de una transacción: descuenta los ml de `quantity` decants de
 * `decantMl` ml. Devuelve el costo de cada decant (ml × costo por ml + envase).
 */
export async function takeDecantMl(client, { perfumeId, quantity, decantMl }) {
  const { rows } = await client.query(
    'SELECT name, decant_ml, decant_cost_per_ml FROM perfumes WHERE id = $1 FOR UPDATE',
    [perfumeId],
  );
  const p = rows[0];
  if (!p) throw new Error('Uno de los perfumes ya no existe.');
  const needed = Math.round(Number(quantity) * Number(decantMl) * 100) / 100;
  if (Number(p.decant_ml) < needed) {
    throw new Error(
      `No hay ml suficientes de ${p.name} para ${quantity} decant${quantity === 1 ? '' : 's'} de ${Number(decantMl)} ml (quedan ${Number(p.decant_ml)} ml). Abre un frasco en Catálogo → Decants.`,
    );
  }
  await client.query('UPDATE perfumes SET decant_ml = decant_ml - $1 WHERE id = $2', [needed, perfumeId]);
  const config = await getDecantConfig();
  const size = config.sizes.find((s) => s.ml === Number(decantMl));
  return decantUnitCost(
    decantMl,
    p.decant_cost_per_ml == null ? null : Number(p.decant_cost_per_ml),
    size?.packaging ?? 0,
  );
}

/** Devuelve a la reserva los ml de decants vendidos (al borrar o achicar una venta). */
export async function returnDecantMl(client, { perfumeId, quantity, decantMl }) {
  const ml = Math.round(Number(quantity) * Number(decantMl) * 100) / 100;
  await client.query('UPDATE perfumes SET decant_ml = decant_ml + $1 WHERE id = $2', [ml, perfumeId]);
}

// ---------- Distribución de ganancias ----------

const DISTRIBUTION_KEY = 'distribution_config';

export async function getDistributionConfig() {
  await ensureSchema();
  const { rows } = await getPool().query('SELECT value FROM settings WHERE key = $1', [DISTRIBUTION_KEY]);
  try {
    return normalizeConfig(rows[0] ? JSON.parse(rows[0].value) : {});
  } catch (error) {
    return { ...DEFAULT_DISTRIBUTION_CONFIG };
  }
}

export async function saveDistributionConfig(input) {
  await ensureSchema();
  const config = normalizeConfig(input);
  await getPool().query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [DISTRIBUTION_KEY, JSON.stringify(config)],
  );
  return config;
}

/**
 * Guarda (o actualiza) el desglose de una venta, dentro de la transacción
 * `db` (un client o el pool).
 * - Venta nueva: usa los porcentajes actuales y el costo promedio de compra de hoy.
 * - `keep: true` (al editar la venta): conserva los porcentajes y el costo
 *   unitario que se guardaron al vender; solo recalcula con los montos nuevos.
 */
async function writeBreakdown(db, saleId, { config, keep = false } = {}) {
  const { rows } = await db.query(
    `SELECT s.quantity, s.unit_price, s.commission_amount, s.logistics_cost, s.other_costs, s.decant_unit_cost,
            pc.avg_cost, b.unit_cost AS kept_unit_cost, b.cost_unknown AS kept_cost_unknown,
            b.tax_percent, b.reinvest_percent, b.salary_percent, b.reserve_percent
     FROM sales s
     LEFT JOIN (
       SELECT perfume_id, SUM(quantity * unit_cost + freight_cost) / NULLIF(SUM(quantity), 0) AS avg_cost
       FROM purchases WHERE NOT not_received GROUP BY perfume_id
     ) pc ON pc.perfume_id = s.perfume_id
     LEFT JOIN sale_breakdowns b ON b.sale_id = s.id
     WHERE s.id = $1`,
    [saleId],
  );
  const sale = rows[0];
  if (!sale) return null;

  const current = config || (await getDistributionConfig());
  const useKept = keep && sale.reinvest_percent != null;
  const percents = useKept
    ? {
        ...current,
        taxPercent: Number(sale.tax_percent),
        reinvestPercent: Number(sale.reinvest_percent),
        salaryPercent: Number(sale.salary_percent),
        reservePercent: Number(sale.reserve_percent),
      }
    : current;
  // Un decant tiene su propio costo (ml × costo por ml + envase), guardado al venderlo.
  const isDecant = sale.decant_unit_cost != null;
  const unitCost = useKept
    ? Number(sale.kept_unit_cost)
    : isDecant
      ? Number(sale.decant_unit_cost)
      : Number(sale.avg_cost || 0);
  const costUnknown = useKept ? Boolean(sale.kept_cost_unknown) : !isDecant && sale.avg_cost == null;
  const quantity = Number(sale.quantity);
  const result = computeBreakdown(
    {
      price: quantity * Number(sale.unit_price),
      cost: quantity * unitCost,
      commission: Number(sale.commission_amount || 0),
      logistics: Number(sale.logistics_cost || 0),
      otherCosts: Number(sale.other_costs || 0),
    },
    percents,
  );
  await db.query(
    `INSERT INTO sale_breakdowns (sale_id, unit_cost, price, cost, commission, logistics, other_costs, tax,
       net_profit, reinvest, salary, reserve, margin_percent, low_margin, cost_unknown,
       tax_percent, reinvest_percent, salary_percent, reserve_percent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
     ON CONFLICT (sale_id) DO UPDATE SET
       unit_cost = EXCLUDED.unit_cost, price = EXCLUDED.price, cost = EXCLUDED.cost,
       commission = EXCLUDED.commission, logistics = EXCLUDED.logistics, other_costs = EXCLUDED.other_costs,
       tax = EXCLUDED.tax, net_profit = EXCLUDED.net_profit, reinvest = EXCLUDED.reinvest,
       salary = EXCLUDED.salary, reserve = EXCLUDED.reserve, margin_percent = EXCLUDED.margin_percent,
       low_margin = EXCLUDED.low_margin, cost_unknown = EXCLUDED.cost_unknown,
       tax_percent = EXCLUDED.tax_percent, reinvest_percent = EXCLUDED.reinvest_percent,
       salary_percent = EXCLUDED.salary_percent, reserve_percent = EXCLUDED.reserve_percent`,
    [
      saleId,
      Math.round(unitCost * 100) / 100,
      result.price,
      result.cost,
      result.commission,
      result.logistics,
      result.otherCosts,
      result.tax,
      result.netProfit,
      result.reinvest,
      result.salary,
      result.reserve,
      result.marginPercent,
      result.lowMargin,
      costUnknown,
      percents.taxPercent,
      percents.reinvestPercent,
      percents.salaryPercent,
      percents.reservePercent,
    ],
  );
  return result;
}

/** Desglose de las ventas que todavía no lo tienen (ventas anteriores al módulo). */
export async function backfillBreakdowns() {
  await ensureSchema();
  const { rows } = await getPool().query(
    'SELECT s.id FROM sales s LEFT JOIN sale_breakdowns b ON b.sale_id = s.id WHERE b.sale_id IS NULL ORDER BY s.id',
  );
  if (rows.length === 0) return 0;
  const config = await getDistributionConfig();
  for (const { id } of rows) await writeBreakdown(getPool(), id, { config });
  return rows.length;
}

/** Salidas de un sobre sin sección propia: pago de impuestos o uso de la reserva. */
export const ENVELOPE_MOVEMENT_KINDS = { impuestos: 'Pagué impuestos', reserva: 'Usé la reserva' };

export async function createEnvelopeMovement({ envelope, amount, note, occurredAt }) {
  await ensureSchema();
  if (!ENVELOPE_MOVEMENT_KINDS[envelope]) throw new Error('Sobre no válido.');
  await getPool().query(
    `INSERT INTO envelope_movements (envelope, amount, note, occurred_at)
     VALUES ($1, $2, $3, COALESCE($4::timestamptz, now()))`,
    [envelope, amount, note || null, occurredAt || null],
  );
}

// Sobres entre los que se puede pasar dinero (comisiones y reposición tienen dueño fijo).
export const TRANSFER_ENVELOPES = { sueldo: 'Tu sueldo', reserva: 'Colchón', reinversion: 'Para crecer', impuestos: 'Impuestos' };

/** Pasa dinero de un sobre a otro (ej. el sueldo que no sacaste, a la Reserva). No toca la Caja. */
export async function createEnvelopeTransfer({ from, to, amount, note }) {
  await ensureSchema();
  if (!TRANSFER_ENVELOPES[from] || !TRANSFER_ENVELOPES[to] || from === to) throw new Error('Elige dos sobres distintos.');
  const { envelopes } = await getEnvelopes();
  const available = envelopes.find((e) => e.key === from)?.balance || 0;
  if (amount > available + 0.005) {
    throw new Error(`En ${TRANSFER_ENVELOPES[from]} solo hay S/ ${available.toFixed(2)}.`);
  }
  await getPool().query(
    `INSERT INTO envelope_movements (envelope, to_envelope, amount, note) VALUES ($1, $2, $3, $4)`,
    [from, to, amount, note || null],
  );
}

export async function listEnvelopeTransfers() {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT id, envelope, to_envelope, amount, note, occurred_at FROM envelope_movements
     WHERE to_envelope IS NOT NULL ORDER BY occurred_at DESC LIMIT 20`,
  );
  return rows.map((r) => ({ ...r, amount: Number(r.amount), occurred_at: r.occurred_at.toISOString() }));
}

export async function deleteEnvelopeMovement(id) {
  await ensureSchema();
  await getPool().query('DELETE FROM envelope_movements WHERE id = $1', [id]);
}

/**
 * Saldo de cada sobre hoy. Los sobres se llenan con lo YA COBRADO de cada
 * venta (contado: todo; crédito/pandero: en proporción a los abonos) y se
 * vacían con lo que pagas desde la Caja:
 * - Comisiones: comisión ganada − pagada a la vendedora.
 * - Impuestos: apartado − "Pagué impuestos".
 * - Reposición: costo de lo vendido − compras de perfumes y cuotas de préstamos
 *   con los que invertiste (lo que pase va a Reinversión).
 * - Reinversión: su % − compras y cuotas que superan la Reposición.
 * - Sueldo: su % − lo que sacaste para ti.
 * - Reserva: su % − gastos generales, pagos de otras deudas, "Usé la reserva" y salidas antiguas del Reparto.
 * Lo que pagaste con dinero que pusiste tú ("Puse dinero" con ese fin) no sale de los sobres.
 */
export async function getEnvelopes() {
  await ensureSchema();
  const pool = getPool();
  const [assigned, commission, purchases, aportes, expenses, debts, retiros, movements, pf] = await Promise.all([
    pool.query(`
      SELECT COALESCE(SUM(b.cost * f.k), 0) AS cost, COALESCE(SUM(b.tax * f.k), 0) AS tax,
             COALESCE(SUM(b.reinvest * f.k), 0) AS reinvest, COALESCE(SUM(b.salary * f.k), 0) AS salary,
             COALESCE(SUM(b.reserve * f.k), 0) AS reserve
      FROM sale_breakdowns b
      JOIN (
        SELECT s.id,
               CASE WHEN s.payment_type = 'contado' OR s.quantity * s.unit_price <= 0 THEN 1
                    ELSE LEAST(COALESCE(cp.paid, 0) / (s.quantity * s.unit_price), 1) END AS k
        FROM sales s
        LEFT JOIN (SELECT sale_id, SUM(amount) AS paid FROM credit_payments GROUP BY sale_id) cp ON cp.sale_id = s.id
      ) f ON f.id = b.sale_id
    `),
    pool.query(`
      SELECT COALESCE(SUM(
               CASE WHEN s.payment_type = 'contado' OR s.quantity * s.unit_price <= 0
                 THEN COALESCE(s.commission_amount, 0)
                 ELSE COALESCE(s.commission_amount, 0) * LEAST(COALESCE(cp.paid, 0) / (s.quantity * s.unit_price), 1)
               END), 0) AS earned,
             COALESCE(SUM(s.commission_paid_amount), 0) AS paid
      FROM sales s
      LEFT JOIN (SELECT sale_id, SUM(amount) AS paid FROM credit_payments GROUP BY sale_id) cp ON cp.sale_id = s.id
      WHERE s.commission_amount IS NOT NULL
    `),
    pool.query(
      `SELECT COALESCE(SUM(quantity * unit_cost + freight_cost), 0) AS total FROM purchases WHERE paid_with = 'ganancias'`,
    ),
    pool.query(
      `SELECT COALESCE(purpose, 'otro') AS purpose, COALESCE(SUM(amount), 0) AS total
       FROM cash_movements WHERE kind = 'aporte' GROUP BY 1`,
    ),
    pool.query(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE paid_with = 'ganancias' AND sale_id IS NULL`,
    ),
    pool.query(`
      SELECT COALESCE(SUM(p.amount) FILTER (WHERE d.funds_investment), 0) AS loans,
             COALESCE(SUM(p.amount) FILTER (WHERE NOT d.funds_investment), 0) AS other
      FROM debt_payments p JOIN debts d ON d.id = p.debt_id
      WHERE p.paid_with = 'ganancias'
    `),
    pool.query(`SELECT COALESCE(SUM(amount), 0) AS total FROM cash_movements WHERE kind = 'retiro'`),
    pool.query(
      'SELECT envelope, to_envelope, COALESCE(SUM(amount), 0) AS total FROM envelope_movements GROUP BY envelope, to_envelope',
    ),
    pool.query('SELECT COALESCE(SUM(amount), 0) AS total FROM pf_outflows'),
  ]);

  const n = (value) => Math.round(Number(value || 0) * 100) / 100;
  const a = assigned.rows[0];
  const aporte = (purpose) => n(aportes.rows.find((r) => r.purpose === purpose)?.total);
  const sumWhere = (test) => n(movements.rows.filter(test).reduce((s, r) => s + Number(r.total), 0));
  const moved = (envelope) => sumWhere((r) => r.envelope === envelope && !r.to_envelope);
  // Traspasos entre sobres: salen de uno y entran al otro, sin tocar la Caja.
  const transferOut = (envelope) => sumWhere((r) => r.envelope === envelope && r.to_envelope);
  const transferIn = (envelope) => sumWhere((r) => r.to_envelope === envelope);

  // "Puse dinero" para deudas cubre primero las deudas comunes y luego los préstamos para invertir.
  const debtsPaid = debts.rows[0];
  const debtPayments = Math.max(n(debtsPaid.other) - aporte('deuda'), 0);
  const loanPayments = Math.max(n(debtsPaid.loans) - Math.max(aporte('deuda') - n(debtsPaid.other), 0), 0);

  // Compras, y cuotas de préstamos con los que compraste (es pagar mercadería):
  // primero salen de la Reposición; lo que pase, de la Reinversión.
  const purchasesFromEnvelopes = Math.max(n(purchases.rows[0].total) - aporte('mercaderia'), 0) + loanPayments;
  const fromReposition = Math.min(purchasesFromEnvelopes, n(a.cost));
  const fromReinvest = n(purchasesFromEnvelopes - fromReposition);

  const generalExpenses = Math.max(n(expenses.rows[0].total) - aporte('gastos'), 0);
  const reserveOut = n(generalExpenses + debtPayments + moved('reserva') + n(pf.rows[0].total));
  const reserveIn = n(n(a.reserve) + aporte('caja') + aporte('otro'));

  const envelopes = [
    {
      key: 'comisiones',
      label: 'Comisión de la vendedora',
      hint: 'Es de ella: lo que le debes por ventas ya cobradas.',
      in: n(commission.rows[0].earned),
      out: n(commission.rows[0].paid),
    },
    { key: 'impuestos', label: 'Impuestos', hint: 'Para pagar a la SUNAT.', in: n(a.tax), out: moved('impuestos') },
    {
      key: 'reposicion',
      label: 'Para reponer',
      hint: 'Lo que costó lo vendido: para volver a comprarlo.',
      in: n(a.cost),
      out: fromReposition,
    },
    {
      key: 'reinversion',
      label: 'Para crecer',
      hint:
        loanPayments > 0
          ? 'Para comprar más stock y pagar las cuotas del préstamo con el que compraste.'
          : 'Para comprar más stock.',
      in: n(a.reinvest),
      out: fromReinvest,
    },
    { key: 'sueldo', label: 'Tu sueldo', hint: 'Lo que puedes sacar para ti.', in: n(a.salary), out: n(retiros.rows[0].total) },
    {
      key: 'reserva',
      label: 'Colchón',
      hint: 'Para gastos, deudas e imprevistos.',
      in: reserveIn,
      out: reserveOut,
    },
  ]
    .map((e) => ({ ...e, in: n(e.in + transferIn(e.key)), out: n(e.out + transferOut(e.key)) }))
    .map((e) => ({ ...e, balance: n(e.in - e.out) }));

  return { envelopes, total: n(envelopes.reduce((sum, e) => sum + e.balance, 0)) };
}

// Nombre de una venta en los listados: el perfume y, si es decant, su tamaño.
const SALE_NAME_SQL =
  "f.name || COALESCE(' · Decant ' || TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM s.decant_ml::text)) || ' ml', '')";

// Qué llena y qué vacía cada sobre (lo mismo que calcula getEnvelopes), en palabras.
const ENVELOPE_EXPLAIN = {
  comisiones: {
    in: 'La comisión de cada venta de la vendedora, a medida que el cliente paga.',
    out: 'Lo que ya le pagaste a la vendedora.',
  },
  impuestos: {
    in: 'El % de impuesto de cada venta, a medida que se cobra.',
    out: 'Lo que registraste como «Pagué impuestos».',
  },
  reposicion: {
    in: 'El costo de cada perfume vendido, a medida que se cobra: es la plata para volver a comprarlo.',
    out: 'Compras de perfumes y cuotas de préstamos con los que compraste. Salen primero de aquí y lo que pasa, de la Reinversión.',
  },
  reinversion: {
    in: 'El % de reinversión de la utilidad de cada venta, a medida que se cobra.',
    out: 'La parte de las compras y cuotas que la Reposición no alcanzó a cubrir.',
  },
  sueldo: {
    in: 'Tu % de sueldo de la utilidad de cada venta, a medida que se cobra.',
    out: 'Lo que sacaste para ti («Saqué para mí»).',
  },
  reserva: {
    in: 'El % de reserva de la utilidad de cada venta y lo que pusiste con «Puse dinero» para tener caja u otro.',
    out: 'Gastos generales, pagos de deudas comunes, «Usé la reserva» y las salidas antiguas del Reparto.',
  },
};

/**
 * Detalle de un sobre: cada movimiento que forma su "Entró" y su "Salió".
 * Cuadra con la tarjeta de getEnvelopes(): los ajustes (lo pagado con "Puse
 * dinero" o lo que pasa entre Reposición y Reinversión) van como líneas aparte.
 */
export async function getEnvelopeDetail(key) {
  await ensureSchema();
  const pool = getPool();
  const { envelopes } = await getEnvelopes();
  const card = envelopes.find((e) => e.key === key);
  if (!card) return null;
  const n = (value) => Math.round(Number(value || 0) * 100) / 100;
  const row = (date, concept, detail, amount, href, extra = {}) => ({ date, concept, detail, amount: Number(amount), href, ...extra });

  const [sales, aportes] = await Promise.all([
    pool.query(`
      SELECT s.id, s.created_at, s.customer_name, s.payment_type, s.quantity, s.commission_amount,
             ${SALE_NAME_SQL} AS perfume,
             b.cost, b.tax, b.reinvest, b.salary, b.reserve,
             CASE WHEN s.payment_type = 'contado' OR s.quantity * s.unit_price <= 0 THEN 1
                  ELSE LEAST(COALESCE(cp.paid, 0) / (s.quantity * s.unit_price), 1) END AS k
      FROM sales s
      JOIN perfumes f ON f.id = s.perfume_id
      LEFT JOIN sale_breakdowns b ON b.sale_id = s.id
      LEFT JOIN (SELECT sale_id, SUM(amount) AS paid FROM credit_payments GROUP BY sale_id) cp ON cp.sale_id = s.id
      ORDER BY s.created_at DESC
    `),
    pool.query(`
      SELECT id, occurred_at, COALESCE(purpose, 'otro') AS purpose, note, amount
      FROM cash_movements WHERE kind = 'aporte' ORDER BY occurred_at DESC
    `),
  ]);
  const aporteTotal = (purpose) => n(aportes.rows.filter((a) => a.purpose === purpose).reduce((s, a) => s + Number(a.amount), 0));

  // ----- Entró: la parte de cada venta que le toca a este sobre (según lo cobrado) -----
  const field = { comisiones: 'commission_amount', impuestos: 'tax', reposicion: 'cost', reinversion: 'reinvest', sueldo: 'salary', reserva: 'reserve' }[key];
  const inRows = [];
  for (const s of sales.rows) {
    const full = Number(s[field] || 0);
    if (!(full > 0)) continue;
    const k = Number(s.k);
    const customer = s.customer_name ? ` · ${s.customer_name}` : '';
    inRows.push(
      row(s.created_at, 'Venta', `${s.perfume} × ${s.quantity}${customer}`, full * k, '/admin/ventas', {
        full,
        collectedPercent: Math.round(k * 100),
      }),
    );
  }
  if (key === 'reserva') {
    for (const a of aportes.rows.filter((x) => x.purpose === 'caja' || x.purpose === 'otro')) {
      inRows.push(row(a.occurred_at, 'Puse dinero', a.note || 'Sin nota', a.amount, '/admin/tu-dinero'));
    }
  }

  // ----- Salió -----
  const outRows = [];
  const adjustments = [];
  if (key === 'comisiones') {
    const { rows } = await pool.query(`
      SELECT co.created_at, co.amount, ${SALE_NAME_SQL} AS perfume, s.customer_name,
             COALESCE(NULLIF(s.sold_by_name, ''), 'Vendedora') AS seller
      FROM commission_payouts co JOIN sales s ON s.id = co.sale_id JOIN perfumes f ON f.id = s.perfume_id
      WHERE s.commission_amount IS NOT NULL ORDER BY co.created_at DESC
    `);
    for (const r of rows) {
      outRows.push(row(r.created_at, 'Pago a la vendedora', `${r.seller} · ${r.perfume}${r.customer_name ? ` · ${r.customer_name}` : ''}`, r.amount, '/admin/comisiones'));
    }
    const detailed = n(rows.reduce((s, r) => s + Number(r.amount), 0));
    if (Math.abs(card.out - detailed) >= 0.01) {
      adjustments.push({ label: 'Pagos antiguos marcados en las ventas (sin fecha de pago)', amount: n(card.out - detailed) });
    }
  } else if (key === 'impuestos' || key === 'reserva') {
    const { rows } = await pool.query(
      `SELECT occurred_at, amount, note FROM envelope_movements
       WHERE envelope = $1 AND to_envelope IS NULL ORDER BY occurred_at DESC`,
      [key],
    );
    for (const r of rows) {
      outRows.push(row(r.occurred_at, key === 'impuestos' ? 'Pagué impuestos' : 'Usé la reserva', r.note || 'Sin nota', r.amount, '/admin/caja'));
    }
  }
  if (key === 'sueldo') {
    const { rows } = await pool.query(
      `SELECT occurred_at, amount, purpose, note FROM cash_movements WHERE kind = 'retiro' ORDER BY occurred_at DESC`,
    );
    const purposeLabel = { sueldo: 'Mi sueldo', personal: 'Gasto personal', ahorro: 'Ahorro', otro: 'Otro' };
    for (const r of rows) {
      outRows.push(row(r.occurred_at, `Saqué para mí · ${purposeLabel[r.purpose] || 'Mi sueldo'}`, r.note || 'Sin nota', r.amount, '/admin/caja'));
    }
  }
  if (key === 'reposicion' || key === 'reinversion') {
    const [purchases, loanPays, otherDebt] = await Promise.all([
      pool.query(`
        SELECT p.created_at, p.quantity * p.unit_cost + p.freight_cost AS amount, f.name, p.quantity, p.note, p.not_received,
               p.in_transit
        FROM purchases p JOIN perfumes f ON f.id = p.perfume_id
        WHERE p.paid_with = 'ganancias' ORDER BY p.created_at DESC
      `),
      pool.query(`
        SELECT p.paid_at, p.amount, d.creditor, p.note
        FROM debt_payments p JOIN debts d ON d.id = p.debt_id
        WHERE p.paid_with = 'ganancias' AND d.funds_investment ORDER BY p.paid_at DESC
      `),
      pool.query(`
        SELECT COALESCE(SUM(p.amount), 0) AS total FROM debt_payments p JOIN debts d ON d.id = p.debt_id
        WHERE p.paid_with = 'ganancias' AND NOT d.funds_investment
      `),
    ]);
    for (const r of purchases.rows) {
      const extra = `${r.note ? ` · ${r.note}` : ''}${r.not_received ? ' · no llegó (pérdida)' : ''}${r.in_transit ? ' · en camino' : ''}`;
      outRows.push(row(r.created_at, 'Compra de perfumes', `${r.name} × ${r.quantity}${extra}`, r.amount, '/admin/compras'));
    }
    for (const r of loanPays.rows) {
      outRows.push(row(r.paid_at, 'Cuota de préstamo', `${r.creditor}${r.note ? ` · ${r.note}` : ''}`, r.amount, '/admin/deudas'));
    }
    // Lo pagado con "Puse dinero" no sale de los sobres (mismas reglas que getEnvelopes).
    const purchasesTotal = n(purchases.rows.reduce((s, r) => s + Number(r.amount), 0));
    const loansTotal = n(loanPays.rows.reduce((s, r) => s + Number(r.amount), 0));
    const offsetMerc = Math.min(aporteTotal('mercaderia'), purchasesTotal);
    const offsetLoan = Math.min(loansTotal, Math.max(aporteTotal('deuda') - n(otherDebt.rows[0].total), 0));
    if (offsetMerc > 0) adjustments.push({ label: 'Pagado con «Puse dinero» para mercadería', amount: -offsetMerc });
    if (offsetLoan > 0) adjustments.push({ label: 'Cuotas pagadas con «Puse dinero» para deudas', amount: -offsetLoan });
    const reposicion = envelopes.find((e) => e.key === 'reposicion');
    const reinversion = envelopes.find((e) => e.key === 'reinversion');
    if (key === 'reposicion' && reinversion.out > 0) {
      adjustments.push({ label: 'Lo que pasó a la Reinversión (la Reposición no alcanzó)', amount: -reinversion.out });
    }
    if (key === 'reinversion' && reposicion.out > 0) {
      adjustments.push({ label: 'Lo que cubrió la Reposición', amount: -reposicion.out });
    }
  }
  if (key === 'reserva') {
    const [expenses, debtPays, pf] = await Promise.all([
      pool.query(`
        SELECT created_at, amount, description, category FROM expenses
        WHERE paid_with = 'ganancias' AND sale_id IS NULL ORDER BY created_at DESC
      `),
      pool.query(`
        SELECT p.paid_at, p.amount, d.creditor, p.note
        FROM debt_payments p JOIN debts d ON d.id = p.debt_id
        WHERE p.paid_with = 'ganancias' AND NOT d.funds_investment ORDER BY p.paid_at DESC
      `),
      pool.query('SELECT occurred_at, amount, category, note FROM pf_outflows ORDER BY occurred_at DESC'),
    ]);
    for (const r of expenses.rows) outRows.push(row(r.created_at, 'Gasto del negocio', r.description, r.amount, '/admin/gastos'));
    for (const r of debtPays.rows) {
      outRows.push(row(r.paid_at, 'Pago de deuda', `${r.creditor}${r.note ? ` · ${r.note}` : ''}`, r.amount, '/admin/deudas'));
    }
    const pfLabel = { impuestos: 'Impuestos', ganancia: 'Ahorro de ganancia', deuda: 'Pago de deuda' };
    for (const r of pf.rows) {
      outRows.push(
        row(r.occurred_at, `Salida antigua del Reparto · ${pfLabel[r.category] || r.category}`, r.note || 'Sin nota', r.amount, '/admin/caja'),
      );
    }
    const expensesTotal = n(expenses.rows.reduce((s, r) => s + Number(r.amount), 0));
    const debtTotal = n(debtPays.rows.reduce((s, r) => s + Number(r.amount), 0));
    const offsetGastos = Math.min(aporteTotal('gastos'), expensesTotal);
    const offsetDeuda = Math.min(aporteTotal('deuda'), debtTotal);
    if (offsetGastos > 0) adjustments.push({ label: 'Gastos pagados con «Puse dinero» para gastos', amount: -offsetGastos });
    if (offsetDeuda > 0) adjustments.push({ label: 'Deudas pagadas con «Puse dinero» para deudas', amount: -offsetDeuda });
  }

  // Traspasos entre sobres (ej. sueldo que no sacaste pasado a la Reserva).
  const { rows: transfers } = await pool.query(
    `SELECT occurred_at, envelope, to_envelope, amount, note FROM envelope_movements
     WHERE to_envelope IS NOT NULL AND (envelope = $1 OR to_envelope = $1)`,
    [key],
  );
  for (const t of transfers) {
    const note = t.note || 'Sin nota';
    if (t.to_envelope === key) {
      inRows.push(row(t.occurred_at, `Pasado desde ${TRANSFER_ENVELOPES[t.envelope] || t.envelope}`, note, t.amount, '/admin/distribucion'));
    } else {
      outRows.push(row(t.occurred_at, `Pasado a ${TRANSFER_ENVELOPES[t.to_envelope] || t.to_envelope}`, note, t.amount, '/admin/distribucion'));
    }
  }

  const byDate = (a, b) => new Date(b.date) - new Date(a.date);
  return {
    ...card,
    explain: ENVELOPE_EXPLAIN[key],
    inRows: inRows.sort(byDate),
    outRows: outRows.sort(byDate),
    adjustments,
  };
}

/** Resumen de ventas y su desglose en un rango de fechas (por fecha de venta). */
export async function getDistributionReport({ start = null, end = null } = {}) {
  await ensureSchema();
  const { rows } = await getPool().query(
    `SELECT s.id, s.created_at, s.quantity, s.payment_type, s.customer_name, f.name AS perfume_name,
            b.price, b.cost, b.commission, b.logistics, b.other_costs, b.tax, b.net_profit,
            b.reinvest, b.salary, b.reserve, b.margin_percent, b.low_margin, b.cost_unknown
     FROM sale_breakdowns b
     JOIN sales s ON s.id = b.sale_id
     JOIN perfumes f ON f.id = s.perfume_id
     WHERE ${inRange('s.created_at')}
     ORDER BY s.created_at DESC`,
    [start, end],
  );
  const n = (value) => Math.round(Number(value || 0) * 100) / 100;
  const sales = rows.map((r) => ({
    ...r,
    price: n(r.price),
    cost: n(r.cost),
    commission: n(r.commission),
    logistics: n(r.logistics),
    other_costs: n(r.other_costs),
    tax: n(r.tax),
    net_profit: n(r.net_profit),
    reinvest: n(r.reinvest),
    salary: n(r.salary),
    reserve: n(r.reserve),
    margin_percent: Number(r.margin_percent),
  }));
  const sum = (key) => n(sales.reduce((s, r) => s + r[key], 0));
  const totals = {
    count: sales.length,
    price: sum('price'),
    cost: sum('cost'),
    commission: sum('commission'),
    logistics: sum('logistics'),
    otherCosts: sum('other_costs'),
    tax: sum('tax'),
    netProfit: sum('net_profit'),
    reinvest: sum('reinvest'),
    salary: sum('salary'),
    reserve: sum('reserve'),
  };
  totals.margin = totals.price > 0 ? Math.round((totals.netProfit / totals.price) * 10000) / 100 : 0;
  return {
    totals,
    sales,
    lowMargin: sales.filter((r) => r.low_margin),
    costUnknown: sales.filter((r) => r.cost_unknown).length,
  };
}

/** Guarda el desglose de una venta dentro de una transacción ajena (pedidos web). */
export async function recordSaleBreakdown(db, saleId) {
  return writeBreakdown(db, saleId);
}

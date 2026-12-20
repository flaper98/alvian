import { getCurrentRole } from '@/lib/session';
import { listCustomers } from '@/lib/customers-db';
import { formatMoney } from '@/lib/store-config';
import CustomerActions from './CustomerActions';

export const dynamic = 'force-dynamic';

/** Cuentas que los clientes crean en la tienda (/cuenta) antes de comprar. */
export default async function ClientesPage({ searchParams }) {
  const role = await getCurrentRole();
  if (role !== 'admin') {
    return <p className="admin-no-access">No tienes permiso para ver esta sección.</p>;
  }
  const { q = '' } = await searchParams;
  let customers;
  try {
    customers = await listCustomers({ search: String(q).slice(0, 80) });
  } catch (error) {
    return (
      <section className="admin-section">
        <h1>Clientes de la tienda</h1>
        <p className="form-error">{error.message}</p>
      </section>
    );
  }
  const fmt = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeZone: 'America/Lima' });

  return (
    <section className="admin-section">
      <div className="admin-header">
        <h1>Clientes de la tienda</h1>
      </div>
      <p className="hint">
        Las cuentas que crean tus clientes al comprar en la web. Si alguien olvidó su contraseña, toca{' '}
        <strong>Nueva contraseña</strong> y mándasela por WhatsApp: al ingresar la puede cambiar en «Mi cuenta».
        Para pedir o no la cuenta antes de comprar, ve a Tienda online → Ajustes.
      </p>
      <form className="customers-search" role="search">
        <input name="q" defaultValue={q} placeholder="Buscar por nombre, correo o celular" aria-label="Buscar cliente" />
        <button type="submit" className="btn-secondary">
          Buscar
        </button>
      </form>
      {customers.length === 0 ? (
        <p className="empty-state">{q ? 'Nadie coincide con esa búsqueda.' : 'Todavía nadie creó su cuenta.'}</p>
      ) : (
        <ul className="customers-list">
          {customers.map((c) => (
            <li key={c.id} className={`customer-row${c.active ? '' : ' is-off'}`}>
              <div className="customer-main">
                <strong>{c.name}</strong>
                {c.active ? null : <span className="badge">Desactivada</span>}
                <span className="small">
                  {c.email} · {c.phone}
                  {c.doc ? ` · DNI ${c.doc}` : ''}
                </span>
                <span className="small muted">
                  Desde {fmt.format(new Date(c.created_at))} · {c.orders} pedido{c.orders === 1 ? '' : 's'}
                  {Number(c.paid_total) > 0 ? ` · ${formatMoney(c.paid_total)} pagados` : ''}
                </span>
              </div>
              <CustomerActions customer={{ id: c.id, name: c.name, phone: c.phone, active: c.active }} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

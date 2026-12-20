'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { saveStoreConfigAction } from '@/lib/store-actions';
import { ImageField } from '../catalogo/AddPerfumeForm';
import { SHIP_TYPES } from '@/lib/shipping.mjs';

function Save() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary" disabled={pending}>
      {pending ? 'Guardando…' : 'Guardar ajustes de la tienda'}
    </button>
  );
}

function Check({ name, label, defaultChecked, hint }) {
  return (
    <label className="checkbox-row">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} />
      <span>
        {label}
        {hint ? <small className="hint"> — {hint}</small> : null}
      </span>
    </label>
  );
}

let shipKeys = 0;

/** Una forma de entrega nueva (empieza como «A domicilio», activa). */
function newShip(count) {
  shipKeys += 1;
  return {
    key: `nuevo-${shipKeys}`,
    id: `envio-${count + 1}-${shipKeys}`,
    type: 'domicilio',
    active: true,
    title: '',
    name: '',
    detail: '',
    price: 0,
    daysMin: 0,
    daysMax: 1,
    department: '',
    province: '',
    districts: [],
    courier: '',
    agenciesUrl: '',
    askDoc: false,
    pickup: '',
  };
}

/**
 * Una forma de entrega del checkout (lib/shipping.mjs). Los campos de los
 * otros tipos quedan ocultos pero se guardan, por si vuelves a cambiar el tipo.
 */
function ShipEditor({ ship, index, last, onType, onMove, onRemove }) {
  const n = (field) => `ship_${index}_${field}`;
  const type = ship.type;
  return (
    <div className="ship-editor">
      <input type="hidden" name={n('id')} value={ship.id} />
      <div className="ship-editor-head">
        <label className="checkbox-row">
          <input type="checkbox" name={n('active')} defaultChecked={ship.active} />
          <span>Activa (se ofrece al comprar)</span>
        </label>
        <label className="ship-editor-type">
          <span className="sr-only">Tipo de entrega</span>
          <select name={n('type')} value={type} onChange={(event) => onType(event.target.value)}>
            {Object.entries(SHIP_TYPES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <span className="ship-editor-tools">
          <button type="button" className="btn-secondary" onClick={() => onMove(-1)} disabled={index === 0} aria-label="Subir">
            ↑
          </button>
          <button type="button" className="btn-secondary" onClick={() => onMove(1)} disabled={last} aria-label="Bajar">
            ↓
          </button>
          <button type="button" className="btn-danger" onClick={onRemove} aria-label="Quitar">
            ×
          </button>
        </span>
      </div>
      <div className="grid-2">
        <label>
          Título en la tarjeta
          <input name={n('title')} defaultValue={ship.title} maxLength={60} placeholder="Ej.: Pucallpa · Otra ciudad del Perú" />
        </label>
        <label>
          Nombre del envío (resumen, pedido y WhatsApp)
          <input name={n('name')} defaultValue={ship.name} maxLength={80} placeholder="Ej.: Delivery en Pucallpa" />
        </label>
      </div>
      <label>
        Descripción
        <input
          name={n('detail')}
          defaultValue={ship.detail}
          maxLength={160}
          placeholder="Ej.: Te lo llevamos a domicilio."
        />
      </label>
      <div className="ship-editor-nums">
        <label>
          Precio (S/) — 0 = gratis
          <input name={n('price')} type="number" min="0" step="0.5" defaultValue={ship.price} />
        </label>
        <label>
          Llega en (días), desde
          <input name={n('daysMin')} type="number" min="0" max="60" step="1" defaultValue={ship.daysMin} />
        </label>
        <label>
          hasta
          <input name={n('daysMax')} type="number" min="0" max="60" step="1" defaultValue={ship.daysMax} />
        </label>
      </div>
      <p className="hint ship-editor-note">0 a 0 = «el mismo día» · 0 a 1 = «el mismo día o al día siguiente» · 2 a 5 = «en 2 a 5 días hábiles».</p>

      <div className="ship-editor-type-fields" hidden={type !== 'domicilio'}>
        <div className="grid-2">
          <label>
            Departamento
            <input name={n('department')} defaultValue={ship.department} placeholder="Ej.: Ucayali" />
          </label>
          <label>
            Provincia
            <input name={n('province')} defaultValue={ship.province} placeholder="Ej.: Coronel Portillo" />
          </label>
        </div>
        <label>
          Distritos donde llevas (separados por coma)
          <input
            name={n('districts')}
            defaultValue={(ship.districts || []).join(', ')}
            placeholder="Ej.: Callería, Yarinacocha, Manantay"
          />
          <small className="hint">El cliente elige uno. Si lo dejas vacío, lo escribe él.</small>
        </label>
      </div>

      <div className="ship-editor-type-fields" hidden={type !== 'agencia'}>
        <div className="grid-2">
          <label>
            Empresa de envíos
            <input name={n('courier')} defaultValue={ship.courier} maxLength={40} placeholder="Ej.: Shalom" />
          </label>
          <label>
            Página con el mapa de agencias (opcional)
            <input name={n('agenciesUrl')} defaultValue={ship.agenciesUrl} placeholder="https://shalom.com.pe/agencias" />
          </label>
        </div>
        <label className="checkbox-row">
          <input type="checkbox" name={n('askDoc')} defaultChecked={ship.askDoc} />
          <span>Pedir el DNI de quien recoge</span>
        </label>
        <p className="hint ship-editor-note">El cliente elige su departamento, provincia y distrito, y escribe la agencia donde lo recoge.</p>
      </div>

      <div className="ship-editor-type-fields" hidden={type !== 'recojo'}>
        <label>
          Cómo y dónde se recoge
          <input
            name={n('pickup')}
            defaultValue={ship.pickup}
            maxLength={200}
            placeholder="Ej.: Coordinamos por WhatsApp el punto y la hora de recojo."
          />
        </label>
      </div>
    </div>
  );
}

export default function StoreSettingsForm({ config }) {
  const [state, formAction] = useActionState(saveStoreConfigAction, { error: null });
  const [ships, setShips] = useState(() => config.shipping.options.map((o) => ({ ...o, key: o.id })));
  const [banks, setBanks] = useState(config.payment.banks.length ? config.payment.banks : [{}]);
  const p = config.payment;
  const b = config.business;
  const m = config.marketing;

  return (
    <form action={formAction} className="perfume-form store-settings">
      <fieldset className="store-fields">
        <legend>Barra de anuncio (arriba de la tienda)</legend>
        <Check name="announceEnabled" label="Mostrar barra" defaultChecked={config.announce.enabled} />
        <label>
          Texto
          <input name="announceText" defaultValue={config.announce.text} maxLength={160} />
        </label>
      </fieldset>

      <fieldset className="store-fields">
        <legend>Pagos</legend>
        <p className="hint">
          Al final de la compra el cliente elige cómo pagar entre lo que actives aquí: Yape / Plin (con tu QR y
          número), cada cuenta para transferencia, contra entrega (en entregas a domicilio y recojo, no por agencia)
          y coordinar por WhatsApp. Con Yape o transferencia ve tus datos, paga y sube su comprobante. Lo marcado
          aquí también sale en la ficha de cada perfume.
        </p>
        <Check name="yapeEnabled" label="Aceptar Yape / Plin" defaultChecked={p.yapeEnabled} />
        <div className="grid-2">
          <label>
            Número Yape / Plin
            <input name="yapeNumber" defaultValue={p.yapeNumber} />
          </label>
          <label>
            Titular (como aparece en Yape)
            <input name="yapeName" defaultValue={p.yapeName} />
          </label>
        </div>
        <ImageField name="yapeQr" label="QR de Yape (opcional)" defaultValue={p.yapeQr} required={false} />

        <Check
          name="cashOnDeliveryEnabled"
          label="Aceptar pago contra entrega"
          hint="a domicilio y recojo"
          defaultChecked={p.cashOnDeliveryEnabled}
        />
        <Check
          name="whatsappEnabled"
          label="Ofrecer «Coordinar el pago por WhatsApp»"
          hint="el pedido se cierra por chat"
          defaultChecked={p.whatsappEnabled !== false}
        />
        <Check name="transferEnabled" label="Aceptar transferencia bancaria" defaultChecked={p.transferEnabled} />
        <input type="hidden" name="bank__count" value={banks.length} />
        {banks.map((bank, i) => (
          <div className="repeater-row" key={i}>
            <input name={`bank_${i}_bank`} placeholder="Banco" defaultValue={bank.bank} />
            <input name={`bank_${i}_account`} placeholder="N.° de cuenta" defaultValue={bank.account} />
            <input name={`bank_${i}_cci`} placeholder="CCI" defaultValue={bank.cci} />
            <input name={`bank_${i}_holder`} placeholder="Titular" defaultValue={bank.holder} />
            <button type="button" className="btn-danger" onClick={() => setBanks(banks.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
        ))}
        <button type="button" className="btn-secondary" onClick={() => setBanks([...banks, {}])}>
          + Agregar cuenta
        </button>
      </fieldset>

      <fieldset className="store-fields">
        <legend>Envíos (primer paso de la compra)</legend>
        <p className="hint">
          Estas son las opciones de «¿Dónde recibes tu pedido?» al comprar, en este orden. Lo que escribas aquí sale
          en la compra, en el carrito, en la ficha de cada perfume y en Google. El precio se suma al total del pedido.
        </p>
        <input type="hidden" name="ship__count" value={ships.length} />
        {ships.map((ship, i) => (
          <ShipEditor
            key={ship.key}
            ship={ship}
            index={i}
            last={i === ships.length - 1}
            onType={(type) => setShips(ships.map((s) => (s.key === ship.key ? { ...s, type } : s)))}
            onMove={(step) => {
              const next = [...ships];
              const [item] = next.splice(i, 1);
              next.splice(i + step, 0, item);
              setShips(next);
            }}
            onRemove={() => setShips(ships.filter((s) => s.key !== ship.key))}
          />
        ))}
        <button type="button" className="btn-secondary" onClick={() => setShips([...ships, newShip(ships.length)])}>
          + Agregar forma de entrega
        </button>
        <label>
          Envío gratis desde (S/) — 0 = desactivado
          <input name="freeFrom" type="number" min="0" step="1" defaultValue={config.shipping.freeFrom} />
          <small className="hint">Si la compra llega a este monto, el envío no se cobra en ninguna opción.</small>
        </label>
      </fieldset>

      <fieldset className="store-fields">
        <legend>Cuentas de clientes</legend>
        <Check
          name="accountsRequired"
          label="Pedir que el cliente cree su cuenta (o ingrese) antes de comprar"
          hint="nombre, correo, celular, DNI y contraseña"
          defaultChecked={config.accounts?.required !== false}
        />
        <p className="hint">
          Con la cuenta, el cliente ve sus pedidos en «Mi cuenta» y no vuelve a escribir sus datos. Mira quién se
          registró, y da una contraseña temporal a quien la olvidó, en <a href="/admin/clientes">Clientes</a>.
        </p>
      </fieldset>

      <fieldset className="store-fields">
        <legend>Perfumes agotados</legend>
        <p className="hint">
          Un perfume sin stock en el almacén sale como <strong>Agotado</strong> en la tienda.
        </p>
        <Check
          name="reserveEnabled"
          label="Dejar que el cliente lo reserve"
          hint="paga el total y sube su comprobante; tú lo pides al proveedor"
          defaultChecked={config.reserve?.enabled !== false}
        />
        <div className="grid-2">
          <label>
            Una reserva llega en (días, desde)
            <input name="reserveDaysMin" type="number" min="0" max="90" step="1" defaultValue={config.reserve?.daysMin} />
          </label>
          <label>
            Hasta (días)
            <input name="reserveDaysMax" type="number" min="0" max="90" step="1" defaultValue={config.reserve?.daysMax} />
          </label>
        </div>
        <p className="hint">
          El cliente ve «Llega en {config.reserve?.daysMin ?? 7} a {config.reserve?.daysMax ?? 15} días». En{' '}
          <a href="/admin/pedidos-web">Pedidos web</a> cada reserva sale marcada «Pedir al proveedor».
        </p>
      </fieldset>

      <fieldset className="store-fields">
        <legend>Datos del negocio (pie de página y Libro de Reclamaciones)</legend>
        <div className="grid-2">
          <label>
            Razón social / nombre comercial
            <input name="razonSocial" defaultValue={b.razonSocial} placeholder="Alvian Perfumes" />
          </label>
          <label>
            RUC
            <input name="ruc" defaultValue={b.ruc} inputMode="numeric" maxLength={11} />
          </label>
          <label>
            Dirección
            <input name="businessAddress" defaultValue={b.address} />
          </label>
          <label>
            Correo (para reclamos)
            <input name="businessEmail" type="email" defaultValue={b.email} />
          </label>
          <label>
            Horario de atención
            <input name="hours" defaultValue={b.hours} />
          </label>
        </div>
      </fieldset>

      <fieldset className="store-fields">
        <legend>Marketing</legend>
        <label>
          ID del Pixel de Meta (Facebook / Instagram Ads)
          <input
            name="metaPixelId"
            inputMode="numeric"
            placeholder="Ej: 1098750579283252"
            defaultValue={m.metaPixelId}
          />
        </label>
        <p className="hint">
          Lo encuentras en Meta: Administrador de eventos → tu Pixel → engranaje de Configuración.
          Con esto se avisa a Meta cada vez que alguien ve una página (PageView) y cada vez que se
          confirma una compra (Purchase, con el monto real), para que tus anuncios se optimicen
          mejor. Déjalo vacío para desactivarlo.
        </p>
      </fieldset>

      {state?.error ? <p className="form-error">{state.error}</p> : null}
      {state?.success ? <p className="form-ok">Ajustes guardados. Ya se ven en la tienda.</p> : null}
      <Save />
    </form>
  );
}

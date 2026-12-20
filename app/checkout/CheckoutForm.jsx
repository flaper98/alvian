'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { placeOrderAction } from '@/lib/store-actions';
import { formatMoney } from '@/lib/store-config';
import {
  CHECKOUT_STEP_FIELDS,
  checkOrderForm,
  departmentsOf,
  districtsOf,
  firstStepWithErrors,
  formatPhone,
  provincesOf,
} from '@/lib/checkout-whatsapp.mjs';
import { PAYMENT_GROUPS, paymentOptions } from '@/lib/checkout-payment.mjs';
import { agencyLabel, arrivalText, findShippingOption, shippingCost } from '@/lib/shipping.mjs';
import { normalizeReserve, reserveDaysText, reserveNote, reservedUnits, stockProblem } from '@/lib/reserve.mjs';
import { optimizedUrl } from '../SiteImage';
import { cartKey, useCart } from '../_store/CartProvider';
import { CheckoutStepBar, IconChatBubble } from './CheckoutChrome';
import PayMark from './PayMark';

function IconPin() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </svg>
  );
}

function IconTruck() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 6.5h11v9.5h-11z" />
      <path d="M13.5 9.5h4l3 3.2v3.3h-7" />
      <circle cx="6.5" cy="17.5" r="1.6" />
      <circle cx="17" cy="17.5" r="1.6" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h16" />
      <path d="M9 7V4h6v3" />
      <path d="M6 7l1 13h10l1-13" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}

function IconInfo() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#11694a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 7.5v.5" />
    </svg>
  );
}

function IconStore() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 9.5 5.5 4h13L20 9.5" />
      <path d="M4 9.5h16v1a2.7 2.7 0 0 1-5.3 0 2.7 2.7 0 0 1-5.4 0 2.7 2.7 0 0 1-5.3 0z" />
      <path d="M5.5 13v7h13v-7" />
      <path d="M10 20v-4h4v4" />
    </svg>
  );
}

/** Ícono de cada tipo de entrega (Tienda → Envíos). */
const SHIP_ICONS = { domicilio: IconPin, agencia: IconTruck, recojo: IconStore };

/** "Gratis" o "S/ 20.00". */
function priceLabel(cost) {
  return cost > 0 ? formatMoney(cost) : 'Gratis';
}

const LAST_STEP = CHECKOUT_STEP_FIELDS.length - 1;

const EMPTY_FORM = {
  ship: '',
  department: '',
  province: '',
  district: '',
  address: '',
  reference: '',
  agency: '',
  name: '',
  phone: '',
  doc: '',
  terms: false,
};

/** Lleva el foco al campo (cada uno tiene id «chk-<campo>»). */
function focusField(field) {
  const target = field ? document.getElementById(`chk-${field}`) : null;
  if (target && typeof target.focus === 'function') target.focus();
}

/**
 * Productos del carrito: foto, nombre, cantidad (− / +) y eliminar.
 * `noteFor(item)`: aviso de la línea ({ text, error }) o null, p. ej.
 * «Reserva · llega en 7 a 15 días» si no hay stock en el almacén.
 */
function CartItems({ items, setQty, noteFor = () => null }) {
  return (
    <ul className="chk-items" aria-label="Tus productos">
      {items.map((item) => {
        const key = cartKey(item);
        return (
          <li className="chk-item" key={key}>
            <span className="chk-item-photo" aria-hidden="true">
              {item.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={optimizedUrl(item.image, 128)} alt="" width={52} height={52} loading="lazy" />
              ) : null}
            </span>
            <span className="chk-item-info">
              <p className="chk-item-name">{item.name}</p>
              {noteFor(item) ? (
                <span className={`chk-item-reserve${noteFor(item).error ? ' is-error' : ''}`}>{noteFor(item).text}</span>
              ) : null}
              <span className="chk-item-row">
                <span className="chk-qty" role="group" aria-label={`Cantidad de ${item.name}`}>
                  <button
                    type="button"
                    onClick={() => setQty(key, item.qty - 1)}
                    disabled={item.qty <= 1}
                    aria-label={`Quitar uno de ${item.name}`}
                  >
                    −
                  </button>
                  <span aria-live="polite">{item.qty}</span>
                  <button
                    type="button"
                    onClick={() => setQty(key, item.qty + 1)}
                    disabled={item.qty >= 20}
                    aria-label={`Agregar uno de ${item.name}`}
                  >
                    +
                  </button>
                </span>
                <span className="chk-item-price">{formatMoney(item.price * item.qty)}</span>
              </span>
            </span>
            <button
              type="button"
              className="chk-remove"
              onClick={() => setQty(key, 0)}
              aria-label={`Eliminar ${item.name}`}
            >
              <IconTrash />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function GeoSelect({ label, field, value, options, disabled, invalid, onChange }) {
  return (
    <label className="chk-field">
      <span>{label}</span>
      <select
        id={`chk-${field}`}
        className="chk-select"
        value={value}
        disabled={disabled}
        aria-invalid={invalid}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Elige</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

function TextField({ label, field, value, invalid, onChange, hint, multiline = false, ...rest }) {
  const Tag = multiline ? 'textarea' : 'input';
  return (
    <label className="chk-field is-wide">
      <span>{label}</span>
      <Tag
        id={`chk-${field}`}
        className={`chk-input${multiline ? ' chk-textarea' : ''}`}
        value={value}
        aria-invalid={invalid}
        onChange={(event) => onChange(event.target.value)}
        {...rest}
      />
      {hint ? <small className="chk-hint">{hint}</small> : null}
    </label>
  );
}

/**
 * Checkout por pasos: 1) dónde lo recibe (las formas de entrega activas en
 * /admin/tienda → Envíos), 2) la dirección (a domicilio), la agencia donde lo
 * recoge (por agencia) o cómo es el recojo, 3) sus datos y 4) el resumen. Al
 * final elige cómo pagar (Yape/Plin, transferencia… lo que esté activo en
 * /admin/tienda → Pagos). La web no cobra con tarjeta: el servidor guarda el
 * pedido y lleva a los datos para pagar y subir el comprobante, o abre WhatsApp.
 */
export default function CheckoutForm({
  payment,
  shippingOptions = [],
  freeFrom = 0,
  customer = null,
  reserve: rawReserve,
  stockById = {},
}) {
  const { items, subtotal, ready, setQty } = useCart();
  const [state, formAction, pending] = useActionState(placeOrderAction, { error: null });
  // Con una sola forma de entrega ya va elegida; con cuenta, sus datos ya van llenos.
  const [form, setForm] = useState(() => ({
    ...EMPTY_FORM,
    ...(customer ? { name: customer.name || '', phone: formatPhone(customer.phone || ''), doc: customer.doc || '' } : {}),
    ...(shippingOptions.length === 1 ? { ship: shippingOptions[0].id } : {}),
  }));
  const [step, setStep] = useState(0);
  // Pasos en los que ya tocó «Continuar»: recién ahí se marcan los errores.
  const [tried, setTried] = useState([]);
  const [ubigeo, setUbigeo] = useState(null);
  const [pay, setPay] = useState('');
  const headingRef = useRef(null);
  const alertRef = useRef(null);
  const dialogRef = useRef(null);
  const shownStep = useRef(step);

  // La forma de entrega elegida (o null).
  const delivery = findShippingOption(shippingOptions, form.ship);
  const shipType = delivery?.type || '';
  const byAgency = shipType === 'agencia';

  // La lista de distritos del Perú (≈26 KB) se carga solo si es por agencia.
  useEffect(() => {
    if (!byAgency || ubigeo) return;
    let alive = true;
    import('@/lib/ubigeo-peru.json').then((module) => {
      if (alive) setUbigeo(module.default);
    });
    return () => {
      alive = false;
    };
  }, [byAgency, ubigeo]);

  // Al cambiar de paso: arriba de la página y el foco en el título del paso.
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    window.scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  // Error del servidor (p. ej. un perfume ya no está): el aviso se lee en voz alta y se enfoca.
  useEffect(() => {
    if (state?.error) alertRef.current?.focus();
  }, [state]);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const checkWith = { options: shippingOptions, ubigeo };
  const stepCheck = checkOrderForm(form, { ...checkWith, fields: CHECKOUT_STEP_FIELDS[step] });
  const showErrors = tried.includes(step) && !stepCheck.ok;
  const invalid = (field) => (showErrors && stepCheck.invalid[field] ? 'true' : 'false');
  // Los errores del servidor (p. ej. un perfume ya no está) salen en el selector de pago.
  const alertText = showErrors ? stepCheck.message : '';
  const count = items.reduce((sum, item) => sum + item.qty, 0);
  const cartJson = JSON.stringify(items.map((i) => ({ id: i.id, qty: i.qty, ml: i.ml || null })));
  const shipPrice = delivery ? shippingCost(delivery, subtotal, freeFrom) : 0;
  const total = subtotal + shipPrice;
  const options = paymentOptions(payment, shipType);
  const chosen = options.find((item) => item.id === pay) || null;
  const courier = delivery?.courier || '';
  // Perfumes sin stock en el almacén (stock de ahora, no el del carrito guardado).
  const reserve = normalizeReserve(rawReserve);
  const reserveDays = reserveDaysText(reserve);
  const availableOf = (item) => (item.ml ? undefined : (stockById[item.id] ?? item.available));
  const noteFor = (item) => {
    const available = availableOf(item);
    if (available === undefined) return null;
    if (!reserve.enabled) {
      const problem = stockProblem(item.name, available, item.qty, reserve);
      return problem ? { text: problem, error: true } : null;
    }
    const text = reserveNote(available, item.qty, reserveDays);
    return text ? { text, error: false } : null;
  };
  const hasReserve =
    reserve.enabled &&
    items.some((item) => availableOf(item) !== undefined && reservedUnits(availableOf(item), item.qty) > 0);
  const reserveInfo = hasReserve ? (
    <p className="chk-note is-amber chk-reserve-note">
      <strong>Tu pedido tiene perfumes en reserva:</strong> los pedimos para ti y llegan en {reserveDays}. Te lo
      enviamos cuando lleguen.
    </p>
  ) : null;

  function markTried(index) {
    setTried((current) => (current.includes(index) ? current : [...current, index]));
  }

  function goTo(index) {
    setStep(Math.max(0, Math.min(LAST_STEP, index)));
  }

  function chooseShip(id) {
    if (id === form.ship) return;
    // Cambia de ciudad: el distrito de antes ya no sirve.
    set({ ship: id, department: '', province: '', district: '' });
  }

  function next() {
    if (!stepCheck.ok) {
      markTried(step);
      focusField(CHECKOUT_STEP_FIELDS[step].find((field) => stepCheck.invalid[field]));
      return;
    }
    goTo(step + 1);
  }

  /** Revisa todo el formulario; si falta algo, lleva al paso y al campo. */
  function checkAll() {
    const full = checkOrderForm(form, checkWith);
    if (full.ok) return true;
    dialogRef.current?.close();
    const target = firstStepWithErrors(full.invalid);
    markTried(target);
    if (target === step) focusField(CHECKOUT_STEP_FIELDS[step].find((field) => full.invalid[field]));
    else goTo(target);
    return false;
  }

  function openPayment() {
    if (checkAll()) dialogRef.current?.showModal();
  }

  function onSubmit(event) {
    // «Continuar» (o Enter) en los primeros pasos solo avanza.
    if (step < LAST_STEP) {
      event.preventDefault();
      next();
      return;
    }
    // En el resumen solo se envía desde el selector de pago, con un medio elegido.
    if (!chosen || !checkAll()) event.preventDefault();
  }

  if (ready && items.length === 0) {
    return (
      <section className="chk-card chk-empty">
        <h1 className="chk-h2">Tu carrito está vacío</h1>
        <p>Agrega tus fragancias favoritas para hacer tu pedido.</p>
        <Link href="/#catalogo" className="chk-btn">
          Ver perfumes
        </Link>
      </section>
    );
  }

  const heading = (title, lead) => (
    <header className="chk-step-head">
      <h2 className="chk-h2" id="chk-step-title" tabIndex={-1} ref={headingRef}>
        {title}
      </h2>
      {lead ? <p className="chk-step-lead">{lead}</p> : null}
    </header>
  );

  const alert = alertText ? (
    <p className="chk-alert" role="alert">
      {alertText}
    </p>
  ) : null;

  const backButton =
    step > 0 ? (
      <button type="button" className="chk-btn chk-btn-outline chk-btn-back" onClick={() => goTo(step - 1)}>
        Atrás
      </button>
    ) : null;

  const place = byAgency
    ? [form.district, form.province, form.department].filter(Boolean).join(', ')
    : form.district;
  const agency = agencyLabel(courier);

  return (
    <>
      <CheckoutStepBar current={step} />
      <form className="chk-layout" action={formAction} onSubmit={onSubmit} noValidate>
        <h1 className="sr-only">Finalizar pedido</h1>
        <input type="hidden" name="cart" value={cartJson} />
        <input type="hidden" name="ship" value={form.ship} />
        <input type="hidden" name="name" value={form.name} />
        <input type="hidden" name="phone" value={form.phone} />
        <input type="hidden" name="terms" value={form.terms ? 'on' : ''} />
        {shipType === 'domicilio' ? (
          <>
            <input type="hidden" name="district" value={form.district} />
            <input type="hidden" name="address" value={form.address} />
            <input type="hidden" name="reference" value={form.reference} />
          </>
        ) : null}
        {byAgency ? (
          <>
            <input type="hidden" name="department" value={form.department} />
            <input type="hidden" name="province" value={form.province} />
            <input type="hidden" name="district" value={form.district} />
            <input type="hidden" name="agency" value={form.agency} />
            {delivery.askDoc ? <input type="hidden" name="doc" value={form.doc} /> : null}
          </>
        ) : null}
        <input type="text" name="website" className="chk-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" />

        <div className="chk-col-main">
          <section className="chk-card chk-step-card" aria-labelledby="chk-step-title">
            {step === 0 ? (
              <>
                {heading('¿Dónde recibes tu pedido?', 'Elige una opción y te decimos cómo te llega.')}
                <fieldset className={`chk-options${invalid('ship') === 'true' ? ' is-invalid' : ''}`}>
                  <legend className="sr-only">Dónde recibes tu pedido</legend>
                  {shippingOptions.map((item, index) => {
                    const on = form.ship === item.id;
                    const Icon = SHIP_ICONS[item.type] || IconPin;
                    return (
                      <div className={`chk-opt${on ? ' is-on' : ''}`} key={item.id}>
                        <label className="chk-opt-label">
                          <span className="chk-opt-head">
                            <Icon />
                            <span className="chk-opt-title">{item.title}</span>
                            {(() => {
                              const cost = shippingCost(item, subtotal, freeFrom);
                              return <span className={cost > 0 ? 'chk-cost' : 'chk-free'}>{priceLabel(cost)}</span>;
                            })()}
                          </span>
                          <span className="chk-opt-line">
                            <input
                              id={index === 0 ? 'chk-ship' : undefined}
                              className="chk-radio"
                              type="radio"
                              name="ship-choice"
                              value={item.id}
                              checked={on}
                              onChange={() => chooseShip(item.id)}
                            />
                            <span>{[item.detail, arrivalText(item)].filter(Boolean).join(' ')}</span>
                          </span>
                        </label>

                        {on && item.type === 'domicilio' && item.districts.length ? (
                          <fieldset className={`chk-chips${invalid('district') === 'true' ? ' is-invalid' : ''}`}>
                            <legend>¿En qué distrito?</legend>
                            {item.districts.map((district, i) => (
                              <label className={`chk-chip${form.district === district ? ' is-on' : ''}`} key={district}>
                                <input
                                  id={i === 0 ? 'chk-district' : undefined}
                                  className="chk-radio"
                                  type="radio"
                                  name="district-choice"
                                  value={district}
                                  checked={form.district === district}
                                  onChange={() => set({ district })}
                                />
                                <span>{district}</span>
                              </label>
                            ))}
                          </fieldset>
                        ) : null}

                        {on && item.type === 'domicilio' && !item.districts.length ? (
                          <div className="chk-fields">
                            <TextField
                              label="¿En qué distrito?"
                              field="district"
                              value={form.district}
                              invalid={invalid('district')}
                              onChange={(district) => set({ district })}
                              maxLength={80}
                            />
                          </div>
                        ) : null}

                        {on && item.type === 'agencia' ? (
                          <div className="chk-geo">
                            <GeoSelect
                              label="Departamento"
                              field="department"
                              value={form.department}
                              options={departmentsOf(ubigeo)}
                              disabled={!ubigeo}
                              invalid={invalid('department')}
                              onChange={(department) => set({ department, province: '', district: '' })}
                            />
                            <GeoSelect
                              label="Provincia"
                              field="province"
                              value={form.province}
                              options={provincesOf(ubigeo, form.department)}
                              disabled={!form.department}
                              invalid={invalid('province')}
                              onChange={(province) => set({ province, district: '' })}
                            />
                            <GeoSelect
                              label="Distrito"
                              field="district"
                              value={form.district}
                              options={districtsOf(ubigeo, form.department, form.province)}
                              disabled={!form.province}
                              invalid={invalid('district')}
                              onChange={(district) => set({ district })}
                            />
                          </div>
                        ) : null}

                        {on && item.type === 'recojo' && item.pickup ? (
                          <p className="chk-opt-note">{item.pickup}</p>
                        ) : null}
                      </div>
                    );
                  })}
                </fieldset>
                {reserveInfo}
              </>
            ) : null}

            {step === 1 && shipType === 'domicilio' ? (
              <>
                {heading('Envío a domicilio', `¿A qué dirección te lo llevamos en ${form.district}?`)}
                <div className="chk-fields">
                  <TextField
                    label="Dirección completa"
                    field="address"
                    value={form.address}
                    invalid={invalid('address')}
                    onChange={(address) => set({ address })}
                    placeholder="Ej.: Jr. Los Cedros 245 o Mz. B Lt. 12"
                    autoComplete="street-address"
                    maxLength={200}
                  />
                  <TextField
                    label="Referencia"
                    field="reference"
                    value={form.reference}
                    invalid={invalid('reference')}
                    onChange={(reference) => set({ reference })}
                    placeholder="Ej.: frente al parque, portón negro"
                    maxLength={200}
                    hint="Algo que ayude a encontrar tu casa rápido."
                  />
                </div>
                <p className="chk-info">
                  <IconInfo />
                  <span>{arrivalText(delivery)} Te escribimos por WhatsApp para coordinar la hora de entrega.</span>
                </p>
              </>
            ) : null}

            {step === 1 && byAgency ? (
              <>
                {heading(
                  agency,
                  `Te lo enviamos por ${courier || 'agencia'} a ${place}. Lo recoges en la agencia${delivery.askDoc ? ' con tu DNI' : ''}.`,
                )}
                <div className="chk-fields">
                  <TextField
                    multiline
                    rows={3}
                    label={`Dirección exacta de tu agencia${courier ? ` ${courier}` : ''} más cercana`}
                    field="agency"
                    value={form.agency}
                    invalid={invalid('agency')}
                    onChange={(value) => set({ agency: value })}
                    placeholder={`Ej.: Agencia ${courier || 'Shalom'} Iquitos, Av. Quiñones 1234`}
                    maxLength={250}
                    hint="Escribe el nombre y la dirección de la agencia donde quieres recogerlo."
                  />
                </div>
                {delivery.agenciesUrl ? (
                  <p className="chk-hint">
                    ¿No sabes cuál es la más cercana?{' '}
                    <a className="chk-link" href={delivery.agenciesUrl} target="_blank" rel="noopener noreferrer">
                      Búscala en el mapa de agencias{courier ? ` de ${courier}` : ''}
                    </a>
                  </p>
                ) : null}
                <p className="chk-info">
                  <IconInfo />
                  <span>{arrivalText(delivery)} Te avisamos por WhatsApp cuando esté en la agencia.</span>
                </p>
              </>
            ) : null}

            {step === 1 && shipType === 'recojo' ? (
              <>
                {heading(delivery.name, 'Lo recoges tú: no necesitas escribir una dirección.')}
                <p className="chk-info">
                  <IconInfo />
                  <span>{delivery.pickup || 'Coordinamos contigo por WhatsApp dónde y cuándo recogerlo.'}</span>
                </p>
              </>
            ) : null}

            {step === 2 ? (
              <>
                {heading(
                  'Tus datos',
                  byAgency
                    ? `Los datos de quien recoge el pedido en ${courier || 'la agencia'}.`
                    : shipType === 'recojo'
                      ? '¿Quién recoge el pedido?'
                      : '¿Quién recibe el pedido?',
                )}
                {customer?.email ? (
                  <p className="acct-buyer">
                    Compras con tu cuenta <strong>{customer.email}</strong>. Si otra persona recibe el pedido, cambia el
                    nombre y el celular.
                  </p>
                ) : null}
                <div className="chk-fields">
                  <TextField
                    label="Nombre completo"
                    field="name"
                    value={form.name}
                    invalid={invalid('name')}
                    onChange={(name) => set({ name })}
                    autoComplete="name"
                    placeholder="Nombre y apellido"
                    maxLength={120}
                  />
                  <TextField
                    label="Celular con WhatsApp"
                    field="phone"
                    value={form.phone}
                    invalid={invalid('phone')}
                    onChange={(phone) => set({ phone: phone.replace(/[^\d +]/g, '') })}
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    placeholder="987 654 321"
                    maxLength={15}
                  />
                  {byAgency && delivery.askDoc ? (
                    <TextField
                      label="DNI"
                      field="doc"
                      value={form.doc}
                      invalid={invalid('doc')}
                      onChange={(doc) => set({ doc: doc.replace(/\D/g, '') })}
                      inputMode="numeric"
                      placeholder="12345678"
                      maxLength={12}
                      hint={`${courier || 'La agencia'} lo pide para entregarte el paquete.`}
                    />
                  ) : null}
                </div>
              </>
            ) : null}

            {step === LAST_STEP ? (
              <>
                {heading('Revisa y confirma', 'Si todo está bien, confirma tu pedido y elige cómo pagar.')}
                {reserveInfo}
                <dl className="chk-review">
                  <div className="chk-review-row">
                    <dt>Entrega</dt>
                    <dd>
                      <strong>
                        {delivery?.name} ·{' '}
                        <span className={shipPrice > 0 ? 'chk-cost' : 'chk-free'}>{priceLabel(shipPrice)}</span>
                      </strong>
                      {byAgency ? <span>{`${courier || 'Agencia'} a ${place}`}</span> : null}
                      {shipType === 'domicilio' ? <span>Distrito: {place}</span> : null}
                      {shipType === 'recojo' && delivery.pickup ? <span>{delivery.pickup}</span> : null}
                    </dd>
                    <button type="button" className="chk-change" onClick={() => goTo(0)}>
                      Cambiar
                    </button>
                  </div>
                  {shipType === 'domicilio' || byAgency ? (
                    <div className="chk-review-row">
                      <dt>{byAgency ? agency : 'Dirección'}</dt>
                      <dd>
                        {byAgency ? (
                          <span>{form.agency}</span>
                        ) : (
                          <>
                            <span>{form.address}</span>
                            <span>Referencia: {form.reference}</span>
                          </>
                        )}
                      </dd>
                      <button type="button" className="chk-change" onClick={() => goTo(1)}>
                        Cambiar
                      </button>
                    </div>
                  ) : null}
                  <div className="chk-review-row">
                    <dt>Tus datos</dt>
                    <dd>
                      <span>{form.name}</span>
                      <span>
                        {formatPhone(form.phone)}
                        {byAgency && delivery.askDoc && form.doc ? ` · DNI ${form.doc}` : ''}
                      </span>
                    </dd>
                    <button type="button" className="chk-change" onClick={() => goTo(2)}>
                      Cambiar
                    </button>
                  </div>
                </dl>

                <label className={`chk-terms${invalid('terms') === 'true' ? ' is-invalid' : ''}`}>
                  <input
                    id="chk-terms"
                    type="checkbox"
                    checked={form.terms}
                    onChange={(event) => set({ terms: event.target.checked })}
                    aria-invalid={invalid('terms')}
                  />
                  <span>
                    Acepto los{' '}
                    <Link href="/terminos" target="_blank">
                      términos y condiciones
                    </Link>{' '}
                    y la{' '}
                    <Link href="/privacidad" target="_blank">
                      política de privacidad
                    </Link>
                    .
                  </span>
                </label>
              </>
            ) : null}

            {alert}

            <div className="chk-nav">
              {backButton}
              {step < LAST_STEP ? (
                <button type="submit" className="chk-btn chk-btn-next">
                  Continuar
                </button>
              ) : (
                <button
                  type="button"
                  className="chk-btn chk-btn-confirm"
                  onClick={openPayment}
                  disabled={!ready || items.length === 0}
                >
                  Confirmar pedido
                </button>
              )}
            </div>

            {step === LAST_STEP ? (
              <p className="chk-info">
                <IconInfo />
                <span>
                  <strong>Luego eliges cómo pagar:</strong>{' '}
                  {options.some((option) => option.method !== 'whatsapp')
                    ? `${options
                        .filter((option) => option.method !== 'whatsapp')
                        .map((option) => option.title)
                        .join(', ')}, o coordinarlo por WhatsApp.`
                    : 'lo coordinamos por WhatsApp.'}
                </span>
              </p>
            ) : null}
          </section>
        </div>

        {/* Selector de pago: se abre con «Confirmar pedido» (Esc o «Cancelar» lo cierran). */}
        <dialog ref={dialogRef} className="chk-dialog" aria-labelledby="chk-pay-title">
          <div className="chk-dialog-head">
            <div>
              <h2 className="chk-h2" id="chk-pay-title">
                Elige cómo pagar
              </h2>
              <p className="chk-step-lead">
                Total a pagar: <strong>{formatMoney(total)}</strong>
              </p>
            </div>
            <button
              type="button"
              className="chk-dialog-close"
              onClick={() => dialogRef.current?.close()}
              aria-label="Cerrar"
            >
              ×
            </button>
          </div>
          <div className="chk-dialog-body">
            {PAYMENT_GROUPS.map((group) => {
              const list = options.filter((option) => option.group === group.id);
              if (list.length === 0) return null;
              return (
                <fieldset className="chk-pay-group" key={group.id}>
                  <legend>{group.title}</legend>
                  {group.detail ? <p className="chk-hint">{group.detail}</p> : null}
                  {list.map((option) => (
                    <label className={`chk-pay-opt${pay === option.id ? ' is-on' : ''}`} key={option.id}>
                      <PayMark option={option} />
                      <span className="chk-pay-text">
                        <span className="chk-pay-title">
                          {option.title}
                          {option.badge ? <span className="chk-badge">{option.badge}</span> : null}
                        </span>
                        {option.holder ? <span className="chk-pay-sub">{option.holder}</span> : null}
                      </span>
                      <input
                        className="chk-radio"
                        type="radio"
                        name="pay"
                        value={option.id}
                        checked={pay === option.id}
                        onChange={() => setPay(option.id)}
                      />
                    </label>
                  ))}
                </fieldset>
              );
            })}
          </div>
          {state?.error ? (
            <p className="chk-alert" role="alert" tabIndex={-1} ref={alertRef}>
              {state.error}
            </p>
          ) : null}
          <div className="chk-dialog-foot">
            <button type="button" className="chk-btn chk-btn-outline" onClick={() => dialogRef.current?.close()}>
              Cancelar
            </button>
            <button type="submit" className="chk-btn" disabled={!chosen || pending || !ready || items.length === 0}>
              {chosen?.method === 'whatsapp' ? <IconChatBubble size={20} /> : null}
              <span>
                {pending
                  ? 'Creando tu pedido…'
                  : chosen?.method === 'whatsapp'
                    ? 'Confirmar por WhatsApp'
                    : 'Confirmar y pagar'}
              </span>
            </button>
          </div>
        </dialog>

        <aside className="chk-col-side" aria-labelledby="chk-resumen">
          <h2 className="chk-h2" id="chk-resumen">
            Tu pedido
          </h2>
          <section className="chk-card chk-summary">
            {ready ? (
              <CartItems items={items} setQty={setQty} noteFor={noteFor} />
            ) : (
              <p className="chk-item-price">Cargando tu carrito…</p>
            )}
            <dl className="chk-sum-list">
              <div className="chk-sum-row">
                <dt>Productos ({count})</dt>
                <dd>{formatMoney(subtotal)}</dd>
              </div>
              <div className={`chk-sum-row chk-sum-ship${delivery && !shipPrice ? '' : ' is-cost'}`}>
                <dt>Envío</dt>
                <dd>{delivery ? priceLabel(shipPrice) : 'Elige dónde lo recibes'}</dd>
              </div>
              <div className="chk-sum-row chk-sum-total">
                <dt>Total</dt>
                <dd>{formatMoney(total)}</dd>
              </div>
            </dl>
          </section>
        </aside>
      </form>
    </>
  );
}

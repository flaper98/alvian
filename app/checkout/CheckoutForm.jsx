'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { placeOrderAction } from '@/lib/store-actions';
import { formatMoney } from '@/lib/store-config';
import {
  DELIVERY,
  checkOrderForm,
  departmentsOf,
  districtsOf,
  provincesOf,
} from '@/lib/checkout-whatsapp.mjs';
import { optimizedUrl } from '../SiteImage';
import { cartKey, useCart } from '../_store/CartProvider';
import { IconChatBubble } from './CheckoutChrome';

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

const OPTIONS = [
  { ...DELIVERY.pucallpa, Icon: IconPin },
  { ...DELIVERY.provincia, Icon: IconTruck },
];

// Orden en que se lleva el foco al primer campo con problema.
const FIELD_ORDER = ['name', 'phone', 'department', 'province', 'district', 'terms'];

/** Productos del carrito: foto, nombre, cantidad (− / +) y eliminar. */
function CartItems({ items, setQty }) {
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
              <span className="chk-item-row">
                <span>Cantidad:</span>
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

function GeoSelect({ label, name, value, options, disabled, invalid, onChange }) {
  return (
    <label className="chk-field">
      <span>{label}</span>
      <select
        className="chk-select"
        name={name}
        value={value}
        disabled={disabled}
        aria-invalid={invalid ? 'true' : 'false'}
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

/**
 * Checkout simple: datos, entrega (Pucallpa o provincia) y «Confirmar por
 * WhatsApp». La web no cobra: el servidor guarda el pedido y la confirmación
 * abre WhatsApp con el pedido escrito.
 */
export default function CheckoutForm() {
  const { items, subtotal, ready, setQty } = useCart();
  const [state, formAction, pending] = useActionState(placeOrderAction, { error: null });
  const [form, setForm] = useState({
    name: '',
    phone: '',
    ship: 'pucallpa',
    department: '',
    province: '',
    district: '',
    terms: false,
  });
  const [tried, setTried] = useState(false);
  const [ubigeo, setUbigeo] = useState(null);
  const formRef = useRef(null);
  const alertRef = useRef(null);

  // La lista de distritos (≈26 KB) se carga solo si eligen envío a provincia.
  useEffect(() => {
    if (form.ship !== 'provincia' || ubigeo) return;
    let alive = true;
    import('@/lib/ubigeo-peru.json').then((module) => {
      if (alive) setUbigeo(module.default);
    });
    return () => {
      alive = false;
    };
  }, [form.ship, ubigeo]);

  // Error del servidor (p. ej. un perfume ya no está): el aviso se lee en voz alta y se enfoca.
  useEffect(() => {
    if (state?.error) alertRef.current?.focus();
  }, [state]);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const check = checkOrderForm(form, ubigeo);
  const showErrors = tried && !check.ok;
  const invalid = (field) => (showErrors && check.invalid[field] ? 'true' : 'false');
  const count = items.reduce((sum, item) => sum + item.qty, 0);
  const cartJson = JSON.stringify(items.map((i) => ({ id: i.id, qty: i.qty, ml: i.ml || null })));
  const alertText = showErrors ? check.message : state?.error || '';

  function onSubmit(event) {
    if (check.ok) return; // sigue al servidor
    event.preventDefault();
    setTried(true);
    const first = FIELD_ORDER.find((field) => check.invalid[field]);
    const target = first ? formRef.current?.elements.namedItem(first) : null;
    if (target && typeof target.focus === 'function') target.focus();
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

  return (
    <form ref={formRef} className="chk-layout" action={formAction} onSubmit={onSubmit} noValidate>
      <h1 className="sr-only">Finalizar pedido</h1>
      <input type="hidden" name="cart" value={cartJson} />
      <input type="text" name="website" className="chk-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" />

      <div className="chk-col-main">
        <h2 className="chk-h2" id="chk-datos">
          Tus datos
        </h2>
        <section className="chk-card chk-data" aria-labelledby="chk-datos">
          <label className="chk-field">
            <span>Nombre completo</span>
            <input
              className="chk-input"
              name="name"
              autoComplete="name"
              placeholder="Nombre y apellido"
              maxLength={120}
              value={form.name}
              onChange={(event) => set({ name: event.target.value })}
              aria-invalid={invalid('name')}
            />
          </label>
          <label className="chk-field">
            <span>Celular con WhatsApp</span>
            <input
              className="chk-input"
              name="phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              placeholder="987 654 321"
              maxLength={15}
              value={form.phone}
              onChange={(event) => set({ phone: event.target.value.replace(/[^\d +]/g, '') })}
              aria-invalid={invalid('phone')}
            />
          </label>
        </section>

        <h2 className="chk-h2" id="chk-entrega">
          ¿Cómo lo recibes?
        </h2>
        <section className="chk-card chk-ship" aria-labelledby="chk-entrega">
          {ready ? <CartItems items={items} setQty={setQty} /> : <p className="chk-item-price">Cargando tu carrito…</p>}

          <fieldset className="chk-options">
            <legend className="sr-only">Forma de entrega</legend>
            {OPTIONS.map(({ id, name, detail, Icon }) => {
              const on = form.ship === id;
              return (
                <div className={`chk-opt${on ? ' is-on' : ''}`} key={id}>
                  <label className="chk-opt-label">
                    <span className="chk-opt-head">
                      <Icon />
                      <span className="chk-opt-title">{name}</span>
                      <span className="chk-free">Gratis</span>
                    </span>
                    <span className="chk-opt-line">
                      <input
                        className="chk-radio"
                        type="radio"
                        name="ship"
                        value={id}
                        checked={on}
                        onChange={() => set({ ship: id })}
                      />
                      <span>{detail}</span>
                    </span>
                  </label>

                  {id === 'provincia' && on ? (
                    <div className="chk-geo">
                      <GeoSelect
                        label="Departamento"
                        name="department"
                        value={form.department}
                        options={departmentsOf(ubigeo)}
                        disabled={!ubigeo}
                        invalid={invalid('department') === 'true'}
                        onChange={(department) => set({ department, province: '', district: '' })}
                      />
                      <GeoSelect
                        label="Provincia"
                        name="province"
                        value={form.province}
                        options={provincesOf(ubigeo, form.department)}
                        disabled={!form.department}
                        invalid={invalid('province') === 'true'}
                        onChange={(province) => set({ province, district: '' })}
                      />
                      <GeoSelect
                        label="Distrito"
                        name="district"
                        value={form.district}
                        options={districtsOf(ubigeo, form.department, form.province)}
                        disabled={!form.province}
                        invalid={invalid('district') === 'true'}
                        onChange={(district) => set({ district })}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </fieldset>
        </section>
      </div>

      <aside className="chk-col-side" aria-labelledby="chk-resumen">
        <h2 className="chk-h2" id="chk-resumen">
          Resumen de la compra
        </h2>
        <section className="chk-card chk-summary">
          <dl className="chk-sum-list">
            <div className="chk-sum-row">
              <dt>Productos ({count})</dt>
              <dd>{formatMoney(subtotal)}</dd>
            </div>
            <div className="chk-sum-row chk-sum-ship">
              <dt>Entrega</dt>
              <dd>Gratis</dd>
            </div>
            <div className="chk-sum-row chk-sum-total">
              <dt>Total</dt>
              <dd>{formatMoney(subtotal)}</dd>
            </div>
          </dl>

          <label className={`chk-terms${showErrors && check.invalid.terms ? ' is-invalid' : ''}`}>
            <input
              type="checkbox"
              name="terms"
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

          {alertText ? (
            <p className="chk-alert" role="alert" tabIndex={-1} ref={alertRef}>
              {alertText}
            </p>
          ) : null}

          <button type="submit" className="chk-btn" disabled={pending || !ready || items.length === 0}>
            <IconChatBubble size={20} />
            <span>{pending ? 'Preparando tu pedido…' : 'Confirmar por WhatsApp'}</span>
          </button>

          <p className="chk-info">
            <IconInfo />
            <span>
              <strong>No pagas nada aquí.</strong> Se abrirá WhatsApp con tu pedido listo; ahí te confirmamos stock y
              entrega.
            </span>
          </p>
        </section>
      </aside>
    </form>
  );
}

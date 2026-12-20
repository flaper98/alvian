'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import Link from 'next/link';
import { loginCustomerAction, registerCustomerAction } from '@/lib/customer-actions';
import { PASSWORD_MIN } from '@/lib/customers.mjs';
import { buildWhatsAppLink } from '@/lib/whatsapp';

function Submit({ children, busy }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="chk-btn" disabled={pending}>
      {pending ? busy : children}
    </button>
  );
}

function Field({ label, name, state, hint, ...rest }) {
  const invalid = state?.invalid?.[name] ? 'true' : 'false';
  return (
    <label className="chk-field is-wide">
      <span>{label}</span>
      <input
        id={`acct-${name}`}
        name={name}
        className="chk-input"
        aria-invalid={invalid}
        defaultValue={rest.type === 'password' ? undefined : state?.fields?.[name] ?? rest.defaultValue}
        {...rest}
      />
      {hint ? <small className="chk-hint">{hint}</small> : null}
    </label>
  );
}

function RegisterForm({ next }) {
  const [state, formAction] = useActionState(registerCustomerAction, { error: null });
  return (
    <form action={formAction} className="acct-form" noValidate>
      <input type="hidden" name="next" value={next} />
      <input type="text" name="website" className="chk-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" />
      <div className="chk-fields">
        <Field label="Nombre y apellido" name="name" state={state} autoComplete="name" maxLength={120} />
        <Field label="Correo" name="email" state={state} type="email" autoComplete="email" maxLength={120} placeholder="nombre@gmail.com" />
        <Field
          label="Celular con WhatsApp"
          name="phone"
          state={state}
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          maxLength={15}
          placeholder="987 654 321"
        />
        <Field label="DNI" name="doc" state={state} inputMode="numeric" maxLength={12} placeholder="12345678" />
        <Field
          label="Contraseña"
          name="password"
          state={state}
          type="password"
          autoComplete="new-password"
          maxLength={200}
          hint={`Mínimo ${PASSWORD_MIN} caracteres, con letras y números.`}
        />
        <Field label="Repite tu contraseña" name="password2" state={state} type="password" autoComplete="new-password" maxLength={200} />
      </div>
      <label className={`chk-terms${state?.invalid?.terms ? ' is-invalid' : ''}`}>
        <input
          type="checkbox"
          name="terms"
          defaultChecked={state?.fields?.terms === true}
          aria-invalid={state?.invalid?.terms ? 'true' : 'false'}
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
      {state?.error ? (
        <p className="chk-alert" role="alert">
          {state.error}
        </p>
      ) : null}
      <Submit busy="Creando tu cuenta…">Crear mi cuenta</Submit>
    </form>
  );
}

function LoginForm({ next }) {
  const [state, formAction] = useActionState(loginCustomerAction, { error: null });
  const forgot = buildWhatsAppLink(
    'Hola, olvidé mi contraseña de la tienda web de Alvian. Mi correo es: ',
  );
  return (
    <form action={formAction} className="acct-form" noValidate>
      <input type="hidden" name="next" value={next} />
      <div className="chk-fields">
        <Field label="Correo" name="email" state={state} type="email" autoComplete="email" maxLength={120} />
        <Field label="Contraseña" name="password" state={state} type="password" autoComplete="current-password" maxLength={200} />
      </div>
      {state?.error ? (
        <p className="chk-alert" role="alert">
          {state.error}
        </p>
      ) : null}
      <Submit busy="Ingresando…">Ingresar</Submit>
      <p className="chk-hint acct-forgot">
        ¿Olvidaste tu contraseña?{' '}
        <a className="chk-link" href={forgot} target="_blank" rel="noopener noreferrer">
          Escríbenos por WhatsApp
        </a>{' '}
        y te damos una nueva.
      </p>
    </form>
  );
}

/**
 * Crear cuenta o ingresar, en pestañas. `next`: a dónde vuelve después
 * (p. ej. /checkout). `mode`: 'registro' (por defecto) o 'ingresar'.
 */
export default function AccountForms({ next = '/cuenta', mode = 'registro', title, lead }) {
  const [tab, setTab] = useState(mode === 'ingresar' ? 'ingresar' : 'registro');
  return (
    <section className="chk-card acct-card" aria-labelledby="acct-title">
      <header className="acct-head">
        <h1 className="chk-h2" id="acct-title">
          {title || (tab === 'registro' ? 'Crea tu cuenta' : 'Ingresa a tu cuenta')}
        </h1>
        {lead ? <p className="chk-step-lead">{lead}</p> : null}
      </header>
      <div className="acct-tabs" role="tablist" aria-label="Cuenta">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'registro'}
          className={`acct-tab${tab === 'registro' ? ' is-on' : ''}`}
          onClick={() => setTab('registro')}
        >
          Soy nuevo: crear cuenta
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ingresar'}
          className={`acct-tab${tab === 'ingresar' ? ' is-on' : ''}`}
          onClick={() => setTab('ingresar')}
        >
          Ya tengo cuenta
        </button>
      </div>
      {tab === 'registro' ? <RegisterForm next={next} /> : <LoginForm next={next} />}
    </section>
  );
}

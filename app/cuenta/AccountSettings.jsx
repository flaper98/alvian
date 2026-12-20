'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { changeCustomerPasswordAction, updateCustomerProfileAction } from '@/lib/customer-actions';
import { PASSWORD_MIN } from '@/lib/customers.mjs';

function Submit({ children }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="chk-btn chk-btn-outline acct-save" disabled={pending}>
      {pending ? 'Guardando…' : children}
    </button>
  );
}

function Message({ state }) {
  if (state?.error) {
    return (
      <p className="chk-alert" role="alert">
        {state.error}
      </p>
    );
  }
  return state?.success ? (
    <p className="acct-ok" role="status">
      {state.success}
    </p>
  ) : null;
}

const bad = (state, name) => (state?.invalid?.[name] ? 'true' : 'false');

/** Mis datos (el correo no se cambia: es con lo que ingresa) y cambiar contraseña. */
export default function AccountSettings({ customer }) {
  const [profile, profileAction] = useActionState(updateCustomerProfileAction, { error: null });
  const [password, passwordAction] = useActionState(changeCustomerPasswordAction, { error: null });
  return (
    <div className="acct-settings">
      <form action={profileAction} className="chk-card acct-box" noValidate>
        <h2 className="chk-h2 acct-box-title">Mis datos</h2>
        <div className="chk-fields">
          <label className="chk-field is-wide">
            <span>Nombre y apellido</span>
            <input className="chk-input" name="name" defaultValue={customer.name} aria-invalid={bad(profile, 'name')} maxLength={120} autoComplete="name" />
          </label>
          <label className="chk-field is-wide">
            <span>Correo</span>
            <input className="chk-input" value={customer.email} readOnly disabled />
          </label>
          <label className="chk-field">
            <span>Celular con WhatsApp</span>
            <input className="chk-input" name="phone" defaultValue={customer.phone} aria-invalid={bad(profile, 'phone')} inputMode="numeric" maxLength={15} autoComplete="tel-national" />
          </label>
          <label className="chk-field">
            <span>DNI</span>
            <input className="chk-input" name="doc" defaultValue={customer.doc || ''} aria-invalid={bad(profile, 'doc')} inputMode="numeric" maxLength={12} />
          </label>
        </div>
        <Message state={profile} />
        <Submit>Guardar mis datos</Submit>
      </form>

      <form action={passwordAction} className="chk-card acct-box" noValidate>
        <h2 className="chk-h2 acct-box-title">Cambiar contraseña</h2>
        <div className="chk-fields">
          <label className="chk-field is-wide">
            <span>Contraseña actual</span>
            <input className="chk-input" type="password" name="current" aria-invalid={bad(password, 'current')} autoComplete="current-password" maxLength={200} />
          </label>
          <label className="chk-field">
            <span>Contraseña nueva</span>
            <input className="chk-input" type="password" name="password" aria-invalid={bad(password, 'password')} autoComplete="new-password" maxLength={200} />
            <small className="chk-hint">Mínimo {PASSWORD_MIN} caracteres, con letras y números.</small>
          </label>
          <label className="chk-field">
            <span>Repite la nueva</span>
            <input className="chk-input" type="password" name="password2" aria-invalid={bad(password, 'password2')} autoComplete="new-password" maxLength={200} />
          </label>
        </div>
        <Message state={password} />
        <Submit>Cambiar contraseña</Submit>
      </form>
    </div>
  );
}

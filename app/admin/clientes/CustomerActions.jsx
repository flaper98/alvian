'use client';

import { useState, useTransition } from 'react';
import { resetCustomerPasswordAction, setCustomerActiveAction } from '@/lib/customer-actions';

function whatsappLink(phone, text) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 9) digits = `51${digits}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Dar una contraseña temporal (y mandarla por WhatsApp) o desactivar la cuenta. */
export default function CustomerActions({ customer }) {
  const [isPending, startTransition] = useTransition();
  const [temp, setTemp] = useState('');
  const [error, setError] = useState('');

  function reset() {
    if (!window.confirm(`¿Dar una contraseña nueva a ${customer.name}? La de antes deja de servir.`)) return;
    setError('');
    startTransition(async () => {
      const result = await resetCustomerPasswordAction(customer.id);
      if (result?.error) setError(result.error);
      else setTemp(result.password);
    });
  }

  function toggle() {
    const verb = customer.active ? 'Desactivar' : 'Activar';
    if (!window.confirm(`¿${verb} la cuenta de ${customer.name}?`)) return;
    setError('');
    startTransition(async () => {
      const result = await setCustomerActiveAction(customer.id, !customer.active);
      if (result?.error) setError(result.error);
    });
  }

  const message = temp
    ? `Hola ${customer.name.split(' ')[0]}, tu nueva contraseña para la tienda de Alvian es: ${temp}\nIngresa en alvianfragancias.com/cuenta y cámbiala en «Mi cuenta».`
    : '';

  return (
    <div className="customer-actions">
      <button type="button" className="btn-secondary" onClick={reset} disabled={isPending}>
        Nueva contraseña
      </button>
      <button type="button" className={customer.active ? 'btn-danger' : 'btn-secondary'} onClick={toggle} disabled={isPending}>
        {customer.active ? 'Desactivar' : 'Activar'}
      </button>
      {temp ? (
        <p className="customer-temp">
          Contraseña temporal: <strong>{temp}</strong>{' '}
          <a href={whatsappLink(customer.phone, message)} target="_blank" rel="noopener noreferrer">
            Enviar por WhatsApp
          </a>
        </p>
      ) : null}
      {error ? <p className="form-error">{error}</p> : null}
    </div>
  );
}

'use client';

import { useEffect } from 'react';

/**
 * Al llegar desde «Confirmar por WhatsApp» (`?abrir=1`) abre WhatsApp una sola
 * vez: primero quita `abrir` de la dirección, así al volver con «atrás» o al
 * recargar no se abre de nuevo. Espera un instante para que salgan los avisos
 * de compra (Meta y Google) antes de dejar la página.
 */
export default function OpenWhatsApp({ href, open }) {
  useEffect(() => {
    if (!open) return undefined;
    const url = new URL(window.location.href);
    url.searchParams.delete('abrir');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    const timer = setTimeout(() => {
      window.location.href = href;
    }, 1200);
    return () => clearTimeout(timer);
  }, [href, open]);

  return null;
}

import Link from 'next/link';

// La cabecera del checkout está en app/checkout/CheckoutChrome.jsx.

/** Pie corto del checkout: lo legal a la vista (Libro de Reclamaciones incluido). */
export function CheckoutFooter({ business = {} }) {
  return (
    <footer className="ck-foot">
      <p>
        © {new Date().getFullYear()} {business.razonSocial || 'Alvian Perfumes'}
        {business.ruc ? ` · RUC ${business.ruc}` : ''} · Pucallpa, Perú
      </p>
      <nav aria-label="Información legal">
        <Link href="/terminos">Términos y condiciones</Link>
        <Link href="/privacidad">Política de privacidad</Link>
        <Link href="/reclamaciones">Libro de Reclamaciones</Link>
      </nav>
      <p className="ck-foot-credit">
        Desarrollado por <strong>Flaper</strong> · Sistemas de gestión ·{' '}
        <a href="https://wa.me/51921590084" target="_blank" rel="noopener noreferrer">
          +51 921 590 084
        </a>
      </p>
    </footer>
  );
}

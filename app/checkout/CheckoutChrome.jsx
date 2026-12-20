import Link from 'next/link';
import { buildWhatsAppLink } from '@/lib/whatsapp';

const HELP_HREF = buildWhatsAppLink('Hola, estoy comprando en la web y tengo una duda.');

/** Ícono de chat (el mismo trazo del prototipo). */
export function IconChatBubble({ size = 20, strokeWidth = 2 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20l1.2-5A8.5 8.5 0 1 1 21 11.5z" />
    </svg>
  );
}

/**
 * Cabecera del checkout: blanca, el logo ALVIAN y «Ayuda» (abre WhatsApp).
 * La clase `ck-top` es la marca que usa el tema de la tienda (theme.css,
 * storefront.css) para reconocer una página pública.
 */
export function CheckoutTop() {
  return (
    <header className="chk-top ck-top">
      <div className="chk-top-row">
        <Link href="/" className="chk-logo" aria-label="Alvian, inicio">
          ALVIAN
        </Link>
        <a className="chk-help" href={HELP_HREF} target="_blank" rel="noopener noreferrer">
          <IconChatBubble size={22} strokeWidth={1.8} />
          <span>Ayuda</span>
        </a>
      </div>
    </header>
  );
}

// Los mismos pasos que revisa lib/checkout-whatsapp.mjs (CHECKOUT_STEP_FIELDS).
export const CHECKOUT_STEPS = [
  { title: 'Ubicación', sub: '¿Dónde lo recibes?' },
  { title: 'Entrega', sub: 'Dirección o agencia' },
  { title: 'Tus datos', sub: 'Quién lo recibe' },
  { title: 'Resumen', sub: 'Confirma y paga' },
];
const STEPS = CHECKOUT_STEPS;

/**
 * Barra de pasos: completado = verde con ✓, actual = verde con número,
 * pendiente = gris. Con `current` = 4 (la confirmación) todos quedan hechos.
 */
export function CheckoutStepBar({ current }) {
  return (
    <nav className="chk-card chk-steps" aria-label="Pasos de la compra">
      <ol>
        {STEPS.map((step, i) => {
          const state = i < current ? 'is-done' : i === current ? 'is-on' : 'is-next';
          return (
            <li key={step.title} className={`chk-step ${state}`} aria-current={i === current ? 'step' : undefined}>
              <span className="chk-step-dot" aria-hidden="true">
                {i < current ? '✓' : i + 1}
              </span>
              <span className="chk-step-text">
                <span className="chk-step-title">
                  {step.title}
                  {i < current ? <span className="sr-only"> (completado)</span> : null}
                </span>
                <span className="chk-step-sub">{step.sub}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

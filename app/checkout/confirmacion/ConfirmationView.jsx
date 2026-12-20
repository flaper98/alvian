import Link from 'next/link';
import { CheckoutFooter } from '../../_store/CheckoutHeader';
import { CHECKOUT_STEPS, CheckoutStepBar, CheckoutTop, IconChatBubble } from '../CheckoutChrome';

/**
 * Pantalla del paso «¡Listo!»: código del pedido, botones y la vista previa
 * del mensaje como burbuja de WhatsApp. `children` va al inicio (avisos de
 * compra, vaciar el carrito, abrir WhatsApp).
 */
export default function ConfirmationView({ code, message, waHref, business, children }) {
  return (
    <div className="chk-root">
      {children}
      <CheckoutTop />
      <main className="chk-main">
        <CheckoutStepBar current={CHECKOUT_STEPS.length} />
        <div className="chk-layout">
          <section className="chk-card chk-done chk-pop" aria-labelledby="chk-done-title">
            <span className="chk-done-check" aria-hidden="true">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </span>
            <div className="chk-done-head">
              <p className="chk-done-code">PEDIDO {code}</p>
              <h1 className="chk-done-title" id="chk-done-title">
                ¡Listo! Envía el mensaje en WhatsApp para confirmar
              </h1>
              <p className="chk-done-text">Tu pedido queda confirmado cuando nos llega tu mensaje.</p>
            </div>
            <div className="chk-done-actions">
              <a className="chk-btn" href={waHref} target="_blank" rel="noopener noreferrer">
                <IconChatBubble size={20} />
                <span>Abrir WhatsApp de nuevo</span>
              </a>
              <Link className="chk-btn chk-btn-outline" href="/">
                Seguir comprando
              </Link>
            </div>
          </section>

          <aside className="chk-chat chk-pop chk-pop-late" aria-label="Mensaje que se envía por WhatsApp">
            <div className="chk-chat-head">
              <span className="chk-chat-avatar" aria-hidden="true">
                A
              </span>
              <span className="chk-chat-who">
                Alvian Perfumes
                <small>Vista previa del mensaje</small>
              </span>
            </div>
            <div className="chk-chat-body">
              <p className="chk-bubble">{message}</p>
            </div>
          </aside>
        </div>
      </main>
      <CheckoutFooter business={business} />
    </div>
  );
}

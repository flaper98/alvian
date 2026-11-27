// Los mismos pasos que la barra del checkout (app/checkout/CheckoutChrome.jsx).
const STEPS = ['Carrito', 'Entrega', '¡Listo!'];

/**
 * Pasos de la compra en el carrito (1 Carrito · 2 Entrega · 3 ¡Listo!).
 * `current` empieza en 0.
 */
export default function CheckoutSteps({ current }) {
  return (
    <ol className="buy-steps" aria-label="Pasos de la compra">
      {STEPS.map((label, i) => (
        <li
          key={label}
          className={i < current ? 'is-done' : i === current ? 'is-on' : undefined}
          aria-current={i === current ? 'step' : undefined}
        >
          <span className="buy-step-dot" aria-hidden="true">
            {i < current ? '✓' : i + 1}
          </span>
          <span className="buy-step-label">{label}</span>
          {i < current ? <span className="sr-only"> (completado)</span> : null}
        </li>
      ))}
    </ol>
  );
}

import { IconChatBubble } from './CheckoutChrome';

/** Marca de cada medio de pago (texto, sin logos de marcas). */
export default function PayMark({ option }) {
  if (option.method === 'whatsapp') {
    return (
      <span className="chk-pay-mark is-whatsapp" aria-hidden="true">
        <IconChatBubble size={20} />
      </span>
    );
  }
  const label =
    option.method === 'yape' ? 'Yape' : option.method === 'contraentrega' ? 'S/' : option.bank?.slice(0, 4) || 'Banco';
  return (
    <span className={`chk-pay-mark is-${option.method}`} aria-hidden="true">
      {label}
    </span>
  );
}

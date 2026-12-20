'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { upload } from '@vercel/blob/client';
import { saveVoucherAction } from '@/lib/store-actions';
import { voucherPathname } from '@/lib/checkout-payment.mjs';

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.heic,.heif';
const VALID_NAME = /\.(jpe?g|png|webp|heic|heif|pdf)$/i;

/**
 * Subir el comprobante de pago (foto o PDF), obligatorio para que el pedido
 * cuente. Se sube directo a Vercel Blob por /api/voucher (que pide el código y
 * la clave del pedido) y luego se guarda en el pedido; la página se vuelve a
 * cargar para mostrar «¡Recibimos tu comprobante!». Se puede cambiar por otro archivo.
 */
export default function VoucherUpload({ code, token, initialUrl }) {
  const router = useRouter();
  const [url, setUrl] = useState(initialUrl || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);
  const isPdf = /\.pdf($|\?)/i.test(url);

  async function onFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!VALID_NAME.test(file.name)) {
      setError('Sube una foto (JPG o PNG) o un PDF de tu comprobante.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('El archivo pesa más de 10 MB. Sube una captura de pantalla.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const blob = await upload(voucherPathname(code, file.name), file, {
        access: 'public',
        handleUploadUrl: '/api/voucher',
        clientPayload: JSON.stringify({ code, token }),
      });
      const result = await saveVoucherAction(code, token, blob.url);
      if (result?.error) throw new Error(result.error);
      setUrl(blob.url);
      router.refresh();
    } catch (uploadError) {
      setError('No se pudo subir tu comprobante. Intenta de nuevo o envíalo por WhatsApp.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className="chk-voucher">
      <p className="chk-voucher-title">
        Sube tu comprobante de pago{url ? '' : <span className="chk-required"> (obligatorio)</span>}
      </p>
      <label className={`chk-drop${url ? ' has-file' : ''}${busy ? ' is-busy' : ''}`}>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          onChange={onFile}
          disabled={busy}
          aria-describedby="chk-voucher-help"
        />
        {busy ? (
          <span className="chk-drop-text">
            <strong>Subiendo tu comprobante…</strong>
          </span>
        ) : url ? (
          <span className="chk-drop-done">
            {isPdf ? (
              <span className="chk-drop-pdf" aria-hidden="true">
                PDF
              </span>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={url} alt="Tu comprobante" />
            )}
            <span className="chk-drop-text">
              <strong>¡Comprobante recibido!</strong>
              <small>Lo revisamos y te confirmamos por WhatsApp.</small>
            </span>
          </span>
        ) : (
          <span className="chk-drop-text">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 16V4" />
              <path d="M7 9l5-5 5 5" />
              <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
            </svg>
            <strong>Elegir foto o archivo</strong>
            <small>JPG, PNG o PDF (máx. 10 MB)</small>
          </span>
        )}
      </label>
      <p className="chk-hint" id="chk-voucher-help">
        {url
          ? 'Si te equivocaste de archivo, toca la imagen para cambiarlo.'
          : 'Una captura de la operación donde se vea el monto, la fecha y el número de operación.'}
      </p>
      {error ? (
        <p className="chk-alert" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

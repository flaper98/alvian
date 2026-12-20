import { handleUpload } from '@vercel/blob/client';
import { NextResponse } from 'next/server';
import { getWebOrderByToken } from '@/lib/store-db';
import { isVoucherPathname } from '@/lib/checkout-payment.mjs';

// Subida pública del comprobante de pago desde /checkout/pago (sin sesión).
// Solo deja subir a quien tiene el código y la clave del pedido, una foto o
// un PDF de hasta 10 MB, con el nombre «comprobantes/<pedido>-...». El nombre
// final lleva un sufijo aleatorio, así que la dirección no se puede adivinar.
export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch (error) {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 });
  }

  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        let payload = {};
        try {
          payload = JSON.parse(clientPayload || '{}');
        } catch (error) {
          payload = {};
        }
        const order = await getWebOrderByToken(String(payload.code || ''), String(payload.token || ''));
        if (!order || order.status === 'cancelado') throw new Error('Pedido no válido.');
        if (!isVoucherPathname(pathname, order.code)) throw new Error('Nombre de archivo no válido.');
        return {
          allowedContentTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'],
          maximumSizeInBytes: 10 * 1024 * 1024,
          addRandomSuffix: true,
        };
      },
      onUploadCompleted: async () => {},
    });
    return NextResponse.json(jsonResponse);
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

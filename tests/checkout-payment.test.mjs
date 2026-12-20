import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  findPaymentOption,
  isVoucherPathname,
  isVoucherUrl,
  optionsForOrder,
  needsVoucher,
  orderStatusFor,
  paidMessage,
  paymentOptions,
  voucherPathname,
} from '../lib/checkout-payment.mjs';

const PAYMENT = {
  yapeEnabled: true,
  yapeNumber: '921590084',
  yapeName: 'Alvian Perfumes',
  yapeQr: 'https://x.public.blob.vercel-storage.com/qr.png',
  transferEnabled: true,
  banks: [
    { bank: 'BBVA', account: '0011-0579-0234148353', cci: '001157900023414835301', holder: 'Flavio Perez' },
    { bank: 'BCP', account: '', cci: '', holder: 'Sin datos' },
  ],
  cashOnDeliveryEnabled: false,
};

test('medios de pago: Yape/Plin, cada cuenta con datos y siempre «Coordinar por WhatsApp»', () => {
  const options = paymentOptions(PAYMENT, 'agencia');
  assert.deepEqual(
    options.map((o) => o.id),
    ['yape', 'banco-0', 'whatsapp'],
  );
  const yape = options[0];
  assert.equal(yape.number, '921 590 084');
  assert.equal(yape.holder, 'Alvian Perfumes');
  assert.equal(options[1].title, 'Transferencia BBVA');
  assert.equal(options[1].cci, '001157900023414835301');
});

test('medios de pago: contra entrega solo si está activo y no es por agencia; nada activo → solo WhatsApp', () => {
  const cod = { ...PAYMENT, cashOnDeliveryEnabled: true };
  assert.ok(paymentOptions(cod, 'domicilio').some((o) => o.id === 'contraentrega'));
  assert.ok(!paymentOptions(cod, 'agencia').some((o) => o.id === 'contraentrega'));
  assert.ok(paymentOptions(cod, 'recojo').some((o) => o.id === 'contraentrega'));
  assert.ok(!paymentOptions(cod, '').some((o) => o.id === 'contraentrega'));
  assert.deepEqual(
    paymentOptions({ yapeEnabled: false, transferEnabled: false }, 'domicilio').map((o) => o.id),
    ['whatsapp'],
  );
  // Yape activo pero sin número: no se ofrece.
  assert.ok(!paymentOptions({ yapeEnabled: true, yapeNumber: '' }, 'domicilio').some((o) => o.id === 'yape'));
});

test('«Coordinar por WhatsApp» se puede apagar en el panel', () => {
  const off = { ...PAYMENT, whatsappEnabled: false };
  assert.deepEqual(
    paymentOptions(off, 'agencia').map((o) => o.id),
    ['yape', 'banco-0'],
  );
  assert.equal(findPaymentOption(off, 'agencia', 'whatsapp'), null);
  assert.deepEqual(paymentOptions({ whatsappEnabled: false }, 'agencia'), []);
});

test('el servidor busca la opción elegida de nuevo (una que ya no existe no vale)', () => {
  assert.equal(findPaymentOption(PAYMENT, 'domicilio', 'banco-0').method, 'transfer');
  assert.equal(findPaymentOption(PAYMENT, 'domicilio', 'banco-1'), null);
  assert.equal(findPaymentOption(PAYMENT, 'domicilio', 'contraentrega'), null);
  assert.equal(findPaymentOption(PAYMENT, 'domicilio', 'whatsapp').method, 'whatsapp');
  assert.deepEqual(
    optionsForOrder(PAYMENT, 'domicilio', 'transfer').map((o) => o.bank),
    ['BBVA'],
  );
});

test('estado del pedido: WhatsApp espera el mensaje; Yape y transferencia, el comprobante', () => {
  assert.equal(orderStatusFor('whatsapp'), 'pendiente_whatsapp');
  assert.equal(orderStatusFor('yape'), 'pendiente_comprobante');
  assert.equal(orderStatusFor('transfer'), 'pendiente_comprobante');
  // Contra entrega no tiene comprobante: queda por confirmar.
  assert.equal(orderStatusFor('contraentrega'), 'pendiente');
  assert.ok(needsVoucher('yape') && needsVoucher('transfer'));
  assert.ok(!needsVoucher('contraentrega') && !needsVoucher('whatsapp'));
});

test('comprobante: solo archivos de ese pedido, en Vercel Blob', () => {
  const path = voucherPathname('ALV-01001', 'Captura de Pantalla.PNG', 1734567890123);
  assert.equal(path, 'comprobantes/ALV-01001-1734567890123.png');
  assert.ok(isVoucherPathname(path, 'ALV-01001'));
  assert.ok(!isVoucherPathname(path, 'ALV-01002'));
  assert.ok(!isVoucherPathname('comprobantes/ALV-01001-1.exe', 'ALV-01001'));
  assert.ok(!isVoucherPathname('otros/ALV-01001-1.png', 'ALV-01001'));
  assert.ok(isVoucherUrl('https://abc.public.blob.vercel-storage.com/comprobantes/ALV-01001-17-XyZ.png', 'ALV-01001'));
  assert.ok(!isVoucherUrl('https://abc.public.blob.vercel-storage.com/comprobantes/ALV-01002-17.png', 'ALV-01001'));
  assert.ok(!isVoucherUrl('https://malo.com/comprobantes/ALV-01001-17.png', 'ALV-01001'));
  assert.ok(!isVoucherUrl('http://abc.public.blob.vercel-storage.com/comprobantes/ALV-01001-17.png', 'ALV-01001'));
  assert.ok(!isVoucherUrl('no es una url', 'ALV-01001'));
});

test('mensaje de WhatsApp al pagar', () => {
  assert.equal(
    paidMessage({ code: 'ALV-01001', total: '487', title: 'Transferencia BBVA' }),
    'Hola Alvian, ya pagué mi pedido *ALV-01001* (S/ 487.00) por Transferencia BBVA. Te envío mi comprobante.',
  );
});

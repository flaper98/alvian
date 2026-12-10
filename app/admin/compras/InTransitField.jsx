'use client';

import { useState } from 'react';

/**
 * Casilla «Todavía no me llega»: la compra queda «En camino» y no suma al
 * almacén hasta tocar «Ya llegó». Al editar (`current`: la compra), avisa qué
 * pasa con el almacén si la marcas o la desmarcas.
 */
export default function InTransitField({ current = null }) {
  const wasInTransit = Boolean(current?.in_transit);
  const [checked, setChecked] = useState(wasInTransit);

  let hint = 'No suma al almacén hasta que toques «Ya llegó» en el historial de Compras. El dinero sí cuenta como pagado.';
  if (current && checked && !wasInTransit) hint = 'Sus unidades salen del almacén hasta que toques «Ya llegó».';
  else if (current && !checked && wasInTransit) hint = 'Ya llegó: sus unidades entran al almacén.';

  return (
    <div className="in-transit-field">
      <label className="checkbox-field">
        <input type="checkbox" name="inTransit" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
        Todavía no me llega (queda «En camino»)
      </label>
      <p className="hint">{hint}</p>
      {current ? <input type="hidden" name="inTransitShown" value="1" /> : null}
    </div>
  );
}

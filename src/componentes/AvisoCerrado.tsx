'use client';

/* =============================================================
 * AVISO DE "ESTAMOS CERRADOS"
 *
 * La insignia de arriba a la izquierda es discreta y mucha gente no la
 * ve: armaban el pedido y lo mandaban de noche. Por eso, si se entra a
 * la página fuera de horario (o la tienda cierra con la página
 * abierta), sale una ventana en el centro que lo dice claro y cuándo
 * se vuelve a abrir. Se puede cerrar y seguir mirando la carta.
 *
 * Sale una vez por visita (sessionStorage) para no estorbar a quien ya
 * lo leyó. El carrito y el servidor bloquean el envío igual.
 * ============================================================= */

import { useEffect, useRef, useState } from 'react';
import { useEstadoNegocio } from '@/estado/horario';
import { resumenHorario, textoReapertura } from '@/lib/horario';

const CLAVE = 'porton_aviso_cerrado_visto';

function yaVisto(): boolean {
  try {
    return sessionStorage.getItem(CLAVE) === '1';
  } catch {
    return false;
  }
}

export default function AvisoCerrado() {
  const negocio = useEstadoNegocio();
  const ref = useRef<HTMLDialogElement>(null);
  const [cerradoPorUsuario, setCerradoPorUsuario] = useState(false);
  const cerrado = negocio !== null && !negocio.abierto;

  useEffect(() => {
    const d = ref.current;
    if (!d || !cerrado || cerradoPorUsuario || yaVisto() || d.open) return;
    try {
      d.showModal();
    } catch {
      /* navegador sin <dialog>: queda la insignia y el bloqueo del carrito */
    }
  }, [cerrado, cerradoPorUsuario]);

  // Si abre mientras la ventana está a la vista, se quita sola.
  useEffect(() => {
    if (!cerrado && ref.current?.open) ref.current.close();
  }, [cerrado]);

  function alCerrar() {
    setCerradoPorUsuario(true);
    try {
      sessionStorage.setItem(CLAVE, '1');
    } catch {
      /* sin almacenamiento: puede volver a salir en la próxima carga */
    }
  }

  const vuelta = negocio ? textoReapertura(negocio) : '';

  return (
    <dialog
      ref={ref}
      className="aviso-cerrado"
      aria-labelledby="aviso-cerrado-titulo"
      onClose={alCerrar}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
    >
      <p className="aviso-cerrado-icono" aria-hidden="true">
        🔒
      </p>
      <h2 id="aviso-cerrado-titulo">Ahora estamos cerrados</h2>
      {vuelta && <p className="aviso-cerrado-hora">{vuelta}</p>}
      <p className="aviso-cerrado-texto">
        En este momento no recibimos pedidos. Puedes mirar la carta y dejar tu pedido armado: queda guardado y lo envías
        cuando abramos.
      </p>
      {resumenHorario() && <p className="aviso-cerrado-horario">{resumenHorario()}</p>}
      <button type="button" className="aviso-cerrado-btn" onClick={() => ref.current?.close()} autoFocus>
        Ver la carta
      </button>
    </dialog>
  );
}

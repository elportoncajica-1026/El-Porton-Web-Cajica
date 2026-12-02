'use client';

/* =============================================================
 * ESTADO DEL NEGOCIO EN VIVO (solo navegador)
 *
 * ¿Abierto o cerrado ahora? Con la hora de Cajicá (lib/horario.ts), y
 * se vuelve a calcular cada 30 s y al volver a la pestaña: quien deja
 * la página abierta desde la tarde ve el cambio a "Cerrado" sin
 * recargar.
 *
 * Devuelve `null` hasta montarse: el HTML se cachea en el servidor y no
 * puede saber la hora del visitante (ver InsigniaHorario.tsx).
 * ============================================================= */

import { useEffect, useState } from 'react';
import { estadoEn, type EstadoNegocio } from '@/lib/horario';

const CADA_MS = 30_000;

export function useEstadoNegocio(): EstadoNegocio | null {
  const [estado, setEstado] = useState<EstadoNegocio | null>(null);

  useEffect(() => {
    const refrescar = () => setEstado(estadoEn());
    const id = window.setTimeout(refrescar, 0);
    const reloj = window.setInterval(refrescar, CADA_MS);
    const alVolver = () => document.visibilityState === 'visible' && refrescar();
    document.addEventListener('visibilitychange', alVolver);
    window.addEventListener('focus', refrescar);
    return () => {
      window.clearTimeout(id);
      window.clearInterval(reloj);
      document.removeEventListener('visibilitychange', alVolver);
      window.removeEventListener('focus', refrescar);
    };
  }, []);

  return estado;
}

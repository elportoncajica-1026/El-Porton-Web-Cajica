/* =============================================================
 * ENLACE PROPIO DE CADA PUBLICACIÓN — /p/<codigo>
 *
 * Lleva a la portada con las etiquetas de la publicación:
 *   /?utm_source=<red>&utm_medium=organico&utm_campaign=publicacion&utm_content=<codigo>
 * y el rastreo de siempre (rastreo-navegador.ts) guarda el código en la
 * visita, los eventos y el pedido. Así el panel sabe qué publicación
 * trajo cada cliente (lib/publicaciones.ts).
 *
 * La red se consulta con `red_de_publicacion()`, lo único de la tabla
 * que se puede leer sin sesión. Si la consulta falla o el código no
 * existe todavía, se redirige igual con utm_source=publicacion: el
 * cliente nunca ve un error y el código queda guardado para cuando se
 * registre la publicación.
 *
 * No cuenta la visita aquí: la cuenta la portada, que ya filtra bots
 * y vistas previas de enlaces.
 * ============================================================= */

import { NextResponse, type NextRequest } from 'next/server';
import { limpiarEtiqueta } from '@/lib/rastreo';
import { esRed } from '@/lib/publicaciones';
import { supabaseRest } from '@/lib/supabase';

async function redDe(codigo: string): Promise<string | null> {
  try {
    const r = await supabaseRest('/rest/v1/rpc/red_de_publicacion', {
      method: 'POST',
      body: JSON.stringify({ p_codigo: codigo }),
      timeoutMs: 1500, // nunca demorar la llegada del cliente
    });
    if (!r.ok) return null;
    const red: unknown = await r.json();
    return esRed(red) ? red : null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest, ctx: RouteContext<'/p/[codigo]'>) {
  const { codigo: crudo } = await ctx.params;
  let texto = crudo;
  try {
    texto = decodeURIComponent(crudo);
  } catch {
    /* %mal formado: se limpia tal cual */
  }
  const codigo = limpiarEtiqueta(texto);
  const destino = new URL('/', req.nextUrl.origin);
  if (codigo) {
    destino.searchParams.set('utm_source', (await redDe(codigo)) ?? 'publicacion');
    destino.searchParams.set('utm_medium', 'organico');
    destino.searchParams.set('utm_campaign', 'publicacion');
    destino.searchParams.set('utm_content', codigo);
  }
  const res = NextResponse.redirect(destino, 307);
  res.headers.set('Cache-Control', 'no-store');
  res.headers.set('X-Robots-Tag', 'noindex');
  return res;
}

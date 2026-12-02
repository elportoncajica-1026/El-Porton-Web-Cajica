import { after, NextResponse } from 'next/server';
import { obtenerMenu } from '@/lib/menu-servidor';
import { validarPedido } from '@/lib/precio';
import { direccionAGuardar, esTipoPedido } from '@/lib/tipo-pedido';
import { origenDePedido } from '@/lib/rastreo';
import { supabaseRest } from '@/lib/supabase';
import { CANAL_PEDIDOS } from '@/lib/vigia-pedidos';
import { estadoEn, GRACIA_SERVIDOR_MIN, mensajeCerrado, puedePedir } from '@/lib/horario';
import {
  crearLimitador,
  esTrampa,
  ipDe,
  LIMITES,
  MENSAJE_DEMASIADOS,
  motivoDeBloqueo,
  totalDeContentRange,
} from '@/lib/antispam';

/* =============================================================
 * POST /api/pedidos — la única puerta por la que entra un pedido.
 *
 * LA IDEA CENTRAL, que resuelve la tensión entre las dos cosas que no
 * pueden fallar:
 *
 *   VALIDAR el precio y GUARDAR el pedido son pasos independientes.
 *
 * La validación ocurre ANTES de tocar la base de datos y no depende de
 * que la escritura funcione. Por eso se pueden garantizar las dos cosas
 * a la vez:
 *
 *   · El precio SIEMPRE lo decide el servidor. Sin excepción.
 *   · Que la base de datos falle NUNCA impide que el cliente envíe su
 *     pedido: se devuelven igualmente los números correctos para que
 *     WhatsApp se abra con ellos, marcando `guardado: false`.
 *
 * Un pedido solo se rechaza cuando los datos están mal (producto que no
 * existe, adición que no aplica, cantidad imposible) o cuando llega fuera
 * del horario de atención. Nunca por una caída de infraestructura.
 * ============================================================= */

export const dynamic = 'force-dynamic';

const MAX_TEXTO = 200;
const MAX_NOTAS = 500;
const INTENTOS_INSERT = 3;

const limpiar = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Guardado = { id: string | null; error: string | null };

/** Freno por conexión. Vive en la memoria de la instancia (ver antispam.ts). */
const limitadorIp = crearLimitador({ max: LIMITES.ipMax, ventanaMs: LIMITES.ipVentanaMs });

/**
 * Cuenta los pedidos guardados desde `desdeMs` atrás (opcionalmente solo los
 * de un teléfono). Devuelve `null` si no pudo contar: quien llama debe
 * dejar pasar el pedido, nunca bloquear una venta por una caída de la base.
 */
async function contarPedidos(desdeMs: number, telefono?: string): Promise<number | null> {
  try {
    const desde = new Date(Date.now() - desdeMs).toISOString();
    let ruta = `/rest/v1/orders?select=id&limit=1&created_at=gte.${encodeURIComponent(desde)}`;
    if (telefono) ruta += `&customer_phone=eq.${encodeURIComponent(telefono)}`;
    const res = await supabaseRest(ruta, { headers: { Prefer: 'count=exact' }, timeoutMs: 2500 }, 'servidor');
    return res.ok ? totalDeContentRange(res.headers.get('content-range')) : null;
  } catch {
    return null;
  }
}

const rechazoPorExceso = () =>
  NextResponse.json({ ok: false, errores: [MENSAJE_DEMASIADOS] }, { status: 429, headers: { 'Retry-After': '300' } });

/**
 * Guarda el pedido con reintentos y espera creciente (300ms, 900ms).
 * Nunca lanza: devuelve el error para que quien llama decida.
 */
async function guardarPedido(fila: Record<string, unknown>): Promise<Guardado> {
  let ultimo = 'sin intentos';
  let cuerpo = fila;

  for (let intento = 1; intento <= INTENTOS_INSERT; intento++) {
    try {
      const res = await supabaseRest(
        '/rest/v1/orders',
        {
          method: 'POST',
          body: JSON.stringify(cuerpo),
          headers: { Prefer: 'return=representation' },
        },
        'servidor',
      );

      if (res.ok) {
        const filas = (await res.json()) as { id: string }[];
        return { id: filas?.[0]?.id ?? null, error: null };
      }

      ultimo = `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`;

      // Mientras no se corra db/crecimiento-setup.sql la columna `origen`
      // no existe: el pedido se guarda sin ella antes que perderlo.
      if (res.status < 500 && 'origen' in cuerpo && /origen/.test(ultimo)) {
        const { origen: _sinOrigen, ...resto } = cuerpo;
        void _sinOrigen;
        cuerpo = resto;
        console.warn('[pedidos] falta la columna orders.origen (db/crecimiento-setup.sql); se guarda sin origen.');
        intento--;
        continue;
      }

      // 4xx = la petición está mal formada; reintentar daría igual.
      // Solo se reintentan los fallos del servidor (5xx) y los de red.
      if (res.status < 500) break;
    } catch (e) {
      ultimo = e instanceof Error ? e.message : String(e);
    }

    if (intento < INTENTOS_INSERT) await esperar(300 * intento ** 2);
  }

  return { id: null, error: ultimo };
}

/**
 * Toca el "timbre" del panel: un mensaje de Supabase Realtime (broadcast)
 * en el canal `pedidos`. El panel lo escucha y consulta la base al
 * instante, en vez de esperar a su siguiente revisión (que el navegador
 * frena cuando la ventana está minimizada).
 *
 * El mensaje no lleva datos del pedido: solo dice "revisa". Por eso no
 * importa que el canal sea público. Nunca lanza ni bloquea la venta. Se
 * ejecuta con `after()` para que Vercel no corte la tarea al responder.
 */
async function avisarPanel(): Promise<void> {
  try {
    await supabaseRest(
      '/realtime/v1/api/broadcast',
      {
        method: 'POST',
        body: JSON.stringify({ messages: [{ topic: CANAL_PEDIDOS, event: 'nuevo', payload: {} }] }),
        timeoutMs: 1500,
      },
      'servidor',
    );
  } catch {
    /* si falla, el panel lo verá en su revisión periódica */
  }
}

export async function POST(req: Request) {
  /* ---------- 1. cuerpo ---------- */
  let cuerpo: Record<string, unknown>;
  try {
    cuerpo = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, errores: ['El cuerpo no es JSON válido.'] }, { status: 400 });
  }

  /* ---------- 1b. anti-spam, capas baratas (sin tocar la base) ----------
     Trampa: el campo `sitio_web` está oculto en el formulario; un cliente
     real nunca lo rellena. A un bot se le responde "todo bien" sin guardar
     nada, para que no sepa que lo detectamos y no pruebe otra cosa. */
  if (esTrampa(cuerpo.sitio_web)) {
    return NextResponse.json({
      ok: true,
      guardado: false,
      pedidoId: null,
      subtotal: 0,
      items: [],
      origenPrecio: 'ninguno',
      advertencia: null,
    });
  }
  if (!limitadorIp.permitir(ipDe(req.headers))) return rechazoPorExceso();

  /* ---------- 1c. horario ----------
     Fuera del horario de atención no entra ningún pedido: nadie lo vería
     hasta el día siguiente y el cliente se quedaría esperando. El carrito
     ya bloquea el botón, pero una pestaña abierta desde antes (o alguien
     que llame a la API directamente) podría intentarlo igual; la última
     palabra la tiene el servidor, con la hora de Cajicá. Hay unos minutos
     de gracia tras el cierre para quien ya estaba llenando sus datos. */
  if (!puedePedir(new Date(), GRACIA_SERVIDOR_MIN)) {
    return NextResponse.json({ ok: false, cerrado: true, errores: [mensajeCerrado(estadoEn())] }, { status: 409 });
  }

  /* ---------- 2. datos de despacho ----------
     Recoger y comer en el restaurante no llevan dirección: en
     customer_address se guarda la frase de lib/tipo-pedido.ts. */
  const tipo = esTipoPedido(cuerpo.tipo) ? cuerpo.tipo : 'domicilio';
  const cliente = {
    customer_name: limpiar(cuerpo.nombre, MAX_TEXTO),
    customer_phone: limpiar(cuerpo.telefono, MAX_TEXTO),
    customer_address: direccionAGuardar(tipo, limpiar(cuerpo.direccion, MAX_TEXTO), limpiar(cuerpo.hora, 10)),
    payment_method: limpiar(cuerpo.pago, MAX_TEXTO) || null,
    cash_change: limpiar(cuerpo.cambio, MAX_TEXTO) || null,
  };

  const faltan: string[] = [];
  if (!cliente.customer_name) faltan.push('nombre');
  if (!cliente.customer_phone) faltan.push('teléfono');
  if (!cliente.customer_address) faltan.push('dirección');
  if (faltan.length) {
    return NextResponse.json(
      { ok: false, errores: [`Faltan datos de despacho: ${faltan.join(', ')}.`] },
      { status: 400 },
    );
  }

  /* ---------- 3. el menú (nunca falla: tres capas de respaldo) ---------- */
  const { menu, origen, edadMs } = await obtenerMenu();

  /* ---------- 4. LA VALIDACIÓN ----------
     Esto es lógica pura: no toca la red, no puede caerse por una
     incidencia de infraestructura. Aquí sí se rechaza, porque un
     rechazo aquí significa que los datos del pedido están mal. */
  const r = validarPedido(cuerpo.items, menu);
  if (!r.ok) {
    return NextResponse.json({ ok: false, errores: r.errores }, { status: 422 });
  }

  if (r.avisos.length) {
    console.warn('[pedidos] precios del navegador distintos a los reales:', r.avisos.join(' | '));
  }
  if (origen !== 'supabase') {
    console.warn(
      `[pedidos] precio validado con el menú de "${origen}"` +
        (edadMs ? ` (${Math.round(edadMs / 1000)}s de antigüedad)` : '') +
        '. Si el dueño editó precios hace poco, podrían no estar aplicados.',
    );
  }

  /* ---------- 5. guardar ---------- */
  const entrantes = cuerpo.items as Record<string, unknown>[];
  const fila = {
    ...cliente,
    origen: origenDePedido(cuerpo.origen),
    subtotal: r.subtotal,
    items: r.lineas.map((l, i) => ({
      id: l.id,
      name: l.name,
      cat: l.cat,
      qty: l.qty,
      unitPrice: l.unitPrice,
      option: l.option,
      combo: l.combo,
      drink: l.drink,
      adiciones: l.adiciones,
      // Campos que no afectan al precio: se conservan tal cual para que
      // el panel y el mensaje de WhatsApp sigan mostrando lo mismo.
      proteins: entrantes[i]?.proteins ?? [],
      flavors: entrantes[i]?.flavors ?? [],
      slice: entrantes[i]?.slice ?? '',
      choices: entrantes[i]?.choices ?? [],
      notes: limpiar(entrantes[i]?.notes, MAX_NOTAS),
    })),
  };

  /* Capas con la base de datos: se hacen DESPUÉS de validar, para no
     gastar consultas en pedidos mal formados. Si contar falla (`null`),
     el pedido pasa: esta ruta nunca bloquea una venta por una incidencia. */
  const [porTelefono, global] = await Promise.all([
    contarPedidos(LIMITES.telefonoVentanaMs, cliente.customer_phone),
    contarPedidos(LIMITES.globalVentanaMs),
  ]);
  const bloqueo = motivoDeBloqueo({ porTelefono, global });
  if (bloqueo) {
    console.warn(`[pedidos] bloqueado por exceso (${bloqueo}).`);
    return rechazoPorExceso();
  }

  const guardado = await guardarPedido(fila);
  // Después de responder (no antes): el cliente no espera por el timbre, y
  // WhatsApp se abre más rápido (los navegadores bloquean la ventana si
  // pasa demasiado tiempo entre el toque y la apertura).
  if (guardado.id) after(avisarPanel);

  if (guardado.error) {
    // NO se bloquea el pedido. El cliente recibe los números correctos
    // (calculados por el servidor) y puede seguir a WhatsApp. Lo único
    // que se pierde es el registro, y queda en el log para recuperarlo.
    console.error('[pedidos] NO SE PUDO GUARDAR. Pedido completo:', JSON.stringify(fila));
    console.error('[pedidos] motivo:', guardado.error);
  }

  /* ---------- 6. respuesta ----------
     Se devuelve `fila.items`, que es EXACTAMENTE lo que se guardó: los
     precios recalculados por el servidor más los campos que no afectan
     al precio (sabores, proteínas, trozos, selectores, notas).
     Así el mensaje de WhatsApp se arma con esto y con nada del
     navegador — y además dice lo mismo que la base de datos, se haya
     podido guardar o no. */
  return NextResponse.json({
    ok: true,
    guardado: guardado.id !== null,
    pedidoId: guardado.id,
    subtotal: r.subtotal,
    items: fila.items,
    origenPrecio: origen,
    advertencia: guardado.error
      ? 'El pedido es válido y puede enviarse por WhatsApp, pero no se pudo registrar en la base de datos.'
      : null,
  });
}

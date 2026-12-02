'use client';

/* =============================================================
 * PUBLICACIONES — qué trajo cada publicación de las redes
 *
 * Tres piezas:
 *   <Conexiones>         Tarjetas de Meta, Meta Ads, TikTok y TikTok Ads
 *                        (arriba en Crecimiento). En la fase 1 solo
 *                        muestran el estado y qué falta para conectarlas.
 *   <TopPublicaciones>   Las 5 que más clientes trajeron en el periodo.
 *   <PaginaPublicaciones> Página propia (/admin/publicaciones): lista con
 *                        filtros y el detalle de cada una.
 *
 * Los cálculos (qué pedido es de qué publicación, promedios, costo por
 * cliente) están en lib/publicaciones.ts, con pruebas. Aquí se piden los
 * datos y se pintan.
 * ============================================================= */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabaseNavegador } from '@/lib/supabase-navegador';
import { dinero, fechaCorta } from '@/lib/pedidos-admin';
import { SITIO } from '@/lib/sitio';
import { aCSV, descargarCSV } from '@/lib/csv';
import { clientes as agruparClientes, normTel, telOculto, type Cliente, type EventoCr, type PedidoCr, type Rango } from '@/lib/crecimiento';
import {
  CAMPOS_METRICA,
  CAMPOS_PAUTA,
  REDES,
  TIPOS,
  atribuir,
  bogotaDesdeIso,
  codigoValido,
  contraPromedio,
  costoPor,
  enlaceEtiquetado,
  enlacePropio,
  esPrimerPedido,
  esRed,
  esTipo,
  fechaPublicacion,
  gastoTotal,
  haceCuanto,
  hoyBogota,
  interaccion,
  isoDesdeBogota,
  promedioRed,
  serie,
  sugerirCodigo,
  textoRed,
  textoTipo,
  ultimas,
  type ClaveMetrica,
  type MetricaDia,
  type Publicacion,
  type Resultado,
} from '@/lib/publicaciones';
import { Icono } from '@/componentes/Iconos';
import { Contador, Esqueleto } from './Animaciones';
import { Bloque, COLUMNAS, Ficha, porPaginas, type Resp } from './Crecimiento';

const DIA_MS = 86_400_000;
const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1).replace('.', ',')}%`);
const miles = (v: number | null | undefined) => (typeof v === 'number' ? v.toLocaleString('es-CO') : '—');
const COLS_PUB = 'id,red,tipo,codigo,titulo,texto,url,miniatura,publicada_en,pautada,anuncio_id,origen_dato';

/** ¿El error es "esa tabla no existe"? (falta correr db/publicaciones-setup.sql) */
const faltaTabla = (m: string | undefined | null) => !!m && /publicaciones|metricas_publicacion|conexiones|does not exist|schema cache/i.test(m);

function AvisoSql() {
  return (
    <p className="cr-aviso">
      Falta correr <code>db/publicaciones-setup.sql</code> en Supabase (SQL Editor → pegar → Run). Hasta entonces no se
      pueden registrar publicaciones.
    </p>
  );
}

function IconoRed({ red, size = 16 }: { red: string; size?: number }) {
  return esRed(red) ? <Icono nombre={red} size={size} /> : null;
}

/* =============================================================
 * Datos: publicaciones y métricas
 * ============================================================= */
function usePublicaciones(recargarToken: number) {
  const sb = supabaseNavegador();
  const [pubs, setPubs] = useState<Publicacion[] | null>(null);
  const [metricas, setMetricas] = useState<MetricaDia[]>([]);
  const [sinTabla, setSinTabla] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [vuelta, setVuelta] = useState(0);

  useEffect(() => {
    let vigente = true;
    void (async () => {
      const rp = await porPaginas((a, b) => sb.from('publicaciones').select(COLS_PUB).order('publicada_en', { ascending: false }).range(a, b) as unknown as PromiseLike<Resp>);
      const rm = rp.error ? { filas: [], error: null } : await porPaginas((a, b) => sb.from('metricas_publicacion').select('*').range(a, b) as unknown as PromiseLike<Resp>);
      if (!vigente) return;
      setSinTabla(faltaTabla(rp.error));
      setError(rp.error && !faltaTabla(rp.error) ? 'No se pudieron leer las publicaciones: ' + rp.error : null);
      setPubs(rp.filas as unknown as Publicacion[]);
      setMetricas(rm.filas as unknown as MetricaDia[]);
    })();
    return () => {
      vigente = false;
    };
  }, [sb, recargarToken, vuelta]);

  const recargar = useCallback(() => setVuelta((n) => n + 1), []);
  return { pubs, metricas, sinTabla, error, recargar };
}

/* =============================================================
 * Conexiones
 * ============================================================= */
type Servicio = 'meta' | 'meta_ads' | 'tiktok' | 'tiktok_ads';
type FilaConexion = { servicio: Servicio; estado: string; cuenta_nombre: string | null; ultima_sync: string | null; detalle: string | null };

const SERVICIOS: {
  id: Servicio;
  nombre: string;
  iconos: ('facebook' | 'instagram' | 'tiktok' | 'dinero')[];
  trae: string;
  boton: string;
  fase: string;
  proximamente?: boolean;
  requisitos: string[];
}[] = [
  {
    id: 'meta',
    nombre: 'Facebook + Instagram',
    iconos: ['facebook', 'instagram'],
    trae: 'Las publicaciones y sus métricas, solas, todos los días: alcance, vistas, me gusta, comentarios, compartidos, guardados, visitas al perfil y seguidores.',
    boton: 'Conectar con Meta',
    fase: 'Fase 2',
    requisitos: [
      'Instagram como cuenta profesional, unida a la página de Facebook.',
      'Ser administrador de la página y del portafolio comercial de Meta.',
      'Crear la app en Meta for Developers (te guío paso a paso).',
    ],
  },
  {
    id: 'meta_ads',
    nombre: 'Meta Ads',
    iconos: ['dinero'],
    trae: 'Gasto, impresiones y clics de cada anuncio. Con eso: costo por cliente y por pedido.',
    boton: 'Conectar Meta Ads',
    fase: 'Fase 3',
    requisitos: ['La cuenta publicitaria creada (paso 0.4 del plan de campaña) y tu acceso a ella.', 'El mismo inicio de sesión de Meta de la fase 2.'],
  },
  {
    id: 'tiktok',
    nombre: 'TikTok',
    iconos: ['tiktok'],
    trae: 'Los videos y sus métricas: vistas, me gusta, comentarios y compartidos.',
    boton: 'Conectar con TikTok',
    fase: 'Fase 4',
    requisitos: ['Cuenta de TikTok de empresa.', 'La app aprobada por TikTok (la revisión tarda unos días).'],
  },
  {
    id: 'tiktok_ads',
    nombre: 'TikTok Ads',
    iconos: ['tiktok', 'dinero'],
    trae: 'Gasto, impresiones y clics de cada anuncio de TikTok.',
    boton: 'TikTok Ads',
    fase: 'Próximamente',
    proximamente: true,
    requisitos: ['Cuenta de TikTok Ads. Se activa después de TikTok orgánico.'],
  },
];

const ESTADO_CONEXION: Record<string, string> = {
  sin_conectar: 'Sin conectar',
  conectado: 'Conectado',
  reconectar: 'Hay que reconectar',
  error: 'Con error',
};

export function Conexiones({ recargarToken }: { recargarToken: number }) {
  const sb = supabaseNavegador();
  const [filas, setFilas] = useState<FilaConexion[]>([]);
  const [abierto, setAbierto] = useState<Servicio | null>(null);

  useEffect(() => {
    let vigente = true;
    void (async () => {
      const { data } = await sb.from('conexiones').select('servicio,estado,cuenta_nombre,ultima_sync,detalle');
      if (vigente) setFilas((data as FilaConexion[] | null) ?? []);
    })();
    return () => {
      vigente = false;
    };
  }, [sb, recargarToken]);

  return (
    <Bloque titulo="Conexiones" fuente={{ texto: 'Redes y anuncios', tipo: 'meta' }} sub="Conecta cada red para que las publicaciones y sus métricas lleguen solas. Lo que trae cada cliente ya se mide desde la web, con o sin conexión.">
      {() => (
        <div className="pb-conexiones">
          {SERVICIOS.map((s, i) => {
            const f = filas.find((x) => x.servicio === s.id);
            const estado = f?.estado ?? 'sin_conectar';
            const conectado = estado === 'conectado';
            return (
              <article key={s.id} className={`pb-conexion is-${estado}${s.proximamente ? ' is-proximamente' : ''}`} style={{ '--i': i } as React.CSSProperties}>
                <div className="pb-conexion-cab">
                  <span className="pb-conexion-iconos" aria-hidden="true">
                    {s.iconos.map((ic) => (
                      <Icono key={ic} nombre={ic} size={20} />
                    ))}
                  </span>
                  <h4>{s.nombre}</h4>
                  <span className={`pb-chip pb-chip--${conectado ? 'ok' : s.proximamente ? 'pronto' : 'gris'}`}>
                    {s.proximamente && !conectado ? 'Próximamente' : ESTADO_CONEXION[estado] ?? estado}
                  </span>
                </div>
                <p className="pb-conexion-trae">{s.trae}</p>
                {conectado && (
                  <p className="pb-conexion-cuenta">
                    {f?.cuenta_nombre ?? 'Cuenta conectada'}
                    {f?.ultima_sync && ` · sincronizado ${fechaCorta(f.ultima_sync)}`}
                  </p>
                )}
                {f?.detalle && estado !== 'conectado' && <p className="pb-conexion-error">{f.detalle}</p>}
                <button
                  type="button"
                  className={s.proximamente ? 'btn-ghost pb-conexion-btn' : 'btn-primary pb-conexion-btn'}
                  aria-expanded={abierto === s.id}
                  onClick={() => setAbierto((a) => (a === s.id ? null : s.id))}
                >
                  {s.proximamente ? `${s.boton} · Próximamente` : s.boton}
                </button>
                {abierto === s.id && (
                  <div className="pb-conexion-aviso" role="status">
                    <b>{s.proximamente ? 'Todavía no está disponible.' : `Se activa en la ${s.fase.toLowerCase()}.`}</b>
                    <span>Lo que hace falta:</span>
                    <ul>
                      {s.requisitos.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </Bloque>
  );
}

/* =============================================================
 * Top 5 (en Crecimiento)
 * ============================================================= */
export function TopPublicaciones({
  pedidos,
  eventos,
  rango,
  recargarToken,
  abrir,
  pubsPrueba,
}: {
  pedidos: PedidoCr[];
  eventos: EventoCr[];
  rango: Rango;
  recargarToken: number;
  abrir?: (id: string | null) => void;
  /** Solo para la vista previa sin base de datos. */
  pubsPrueba?: Publicacion[];
}) {
  const leido = usePublicaciones(recargarToken);
  const pubs = pubsPrueba ?? leido.pubs;
  const sinTabla = !pubsPrueba && leido.sinTabla;
  const top = useMemo(() => {
    if (!pubs?.length) return [];
    const enRango = (iso: string) => {
      const t = new Date(iso).getTime();
      return t >= rango.desde && t < rango.hasta;
    };
    const res = atribuir(
      pubs,
      pedidos.filter((p) => enRango(p.created_at)),
      eventos.filter((e) => enRango(e.created_at)),
    );
    return pubs
      .map((p) => ({ p, r: res.get(p.id)! }))
      .filter(({ r }) => r.clientes || r.probables.length || r.personas)
      .sort((a, b) => b.r.clientes - a.r.clientes || b.r.ventas - a.r.ventas || b.r.probables.length - a.r.probables.length || b.r.personas - a.r.personas)
      .slice(0, 5);
  }, [pubs, pedidos, eventos, rango]);

  return (
    <Bloque titulo="Publicaciones que más clientes trajeron" fuente={{ texto: 'Desde ahora', tipo: 'nuevo' }} sub="En este periodo. Comprobado = llegó por el enlace de la publicación y pidió en los 7 días siguientes.">
      {() => (
        <>
          {sinTabla ? (
            <AvisoSql />
          ) : pubs === null ? (
            <Esqueleto lineas={3} />
          ) : top.length === 0 ? (
            <p className="cr-vacio">
              {pubs.length === 0
                ? 'Todavía no hay publicaciones registradas. Registra la primera y usa su enlace propio al publicar.'
                : 'Ninguna publicación trajo visitas o pedidos en este periodo.'}
            </p>
          ) : (
            <div className="pn-tabla-wrap">
              <table className="pn-tabla cr-tabla pb-tabla">
                <thead>
                  <tr>
                    <th>Publicación</th>
                    <th>Llegaron</th>
                    <th>Clientes</th>
                    <th>Ventas</th>
                    <th>Probables</th>
                  </tr>
                </thead>
                <tbody>
                  {top.map(({ p, r }, i) => (
                    <tr key={p.id} style={{ '--i': i } as React.CSSProperties}>
                      <td>
                        <button type="button" className="pb-celda-pub" onClick={() => abrir?.(p.id)}>
                          <IconoRed red={p.red} />
                          <span>
                            <b>{p.titulo || p.codigo}</b>
                            <small>{fechaPublicacion(p.publicada_en).fecha}</small>
                          </span>
                        </button>
                      </td>
                      <td>{r.personas}</td>
                      <td>
                        {r.clientes}
                        {r.nuevos > 0 && <small className="pb-nuevos"> · {r.nuevos} nuevos</small>}
                      </td>
                      <td>{dinero(r.ventas)}</td>
                      <td>{r.probables.length || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <button type="button" className="pn-enlace cr-mas" onClick={() => abrir?.(null)}>
            Ver todas las publicaciones →
          </button>
        </>
      )}
    </Bloque>
  );
}

/* =============================================================
 * Página propia
 * ============================================================= */
export default function PaginaPublicaciones({
  recargarToken,
  id,
  abrir,
}: {
  recargarToken: number;
  id: string | null;
  abrir: (id: string | null) => void;
}) {
  const sb = supabaseNavegador();
  const { pubs, metricas, sinTabla, error, recargar } = usePublicaciones(recargarToken);
  const [pedidos, setPedidos] = useState<PedidoCr[] | null>(null);
  const [eventos, setEventos] = useState<EventoCr[]>([]);
  const [ahora, setAhora] = useState(() => Date.now());

  // Pedidos: todos (para saber quién es nuevo). Eventos: desde la publicación más vieja (máx. 180 días).
  const masVieja = pubs?.length ? pubs[pubs.length - 1].publicada_en : null;
  useEffect(() => {
    let vigente = true;
    void (async () => {
      const t = Date.now();
      let rp = await porPaginas((a, b) => sb.from('orders').select(`${COLUMNAS},origen`).order('created_at', { ascending: false }).range(a, b) as unknown as PromiseLike<Resp>);
      if (rp.error && /origen/.test(rp.error)) rp = { filas: [], error: rp.error };
      let ev: EventoCr[] = [];
      if (masVieja) {
        const desde = new Date(Math.max(new Date(masVieja).getTime(), t - 180 * DIA_MS)).toISOString();
        const re = await porPaginas((a, b) => sb.from('events').select('type,created_at,meta').gte('created_at', desde).order('created_at').range(a, b) as unknown as PromiseLike<Resp>);
        ev = re.error ? [] : (re.filas as unknown as EventoCr[]);
      }
      if (!vigente) return;
      setPedidos(rp.filas as unknown as PedidoCr[]);
      setEventos(ev);
      setAhora(t);
    })();
    return () => {
      vigente = false;
    };
  }, [sb, recargarToken, masVieja]);

  if (sinTabla) return <AvisoSql />;
  if (!pubs || !pedidos) {
    return (
      <div className="pn-tarjeta">
        <Esqueleto lineas={6} />
      </div>
    );
  }
  return (
    <>
      {error && <p className="login-error">{error}</p>}
      <VistaPublicaciones pubs={pubs} metricas={metricas} pedidos={pedidos} eventos={eventos} ahora={ahora} id={id} abrir={abrir} alCambiar={recargar} />
    </>
  );
}

/** La vista, solo con datos: se puede probar sin base de datos. */
export function VistaPublicaciones({
  pubs,
  metricas,
  pedidos,
  eventos,
  ahora,
  id,
  abrir,
  alCambiar,
}: {
  pubs: Publicacion[];
  metricas: MetricaDia[];
  pedidos: PedidoCr[];
  eventos: EventoCr[];
  ahora: number;
  id: string | null;
  abrir: (id: string | null) => void;
  alCambiar: () => void;
}) {
  const recargar = alCambiar;
  const res = useMemo(() => atribuir(pubs, pedidos, eventos), [pubs, pedidos, eventos]);
  const ult = useMemo(() => ultimas(metricas), [metricas]);

  if (id) {
    const p = pubs.find((x) => x.id === id);
    if (!p) {
      return (
        <div className="pn-tarjeta pb-no-existe">
          <p>Esa publicación no existe o fue borrada.</p>
          <button type="button" className="btn-ghost" onClick={() => abrir(null)}>
            ← Todas las publicaciones
          </button>
        </div>
      );
    }
    return (
      <Detalle
        p={p}
        r={res.get(p.id)!}
        pubs={pubs}
        metricas={metricas}
        ult={ult}
        pedidos={pedidos}
        ahora={ahora}
        volver={() => abrir(null)}
        alCambiar={recargar}
        alBorrar={() => {
          recargar();
          abrir(null);
        }}
      />
    );
  }

  return <Lista pubs={pubs} res={res} ult={ult} metricas={metricas} abrir={abrir} alCrear={(nuevo) => (recargar(), abrir(nuevo))} />;
}

/* ---------- lista ---------- */
const ORDENES = [
  { valor: 'clientes', texto: 'Más clientes' },
  { valor: 'ventas', texto: 'Más ventas' },
  { valor: 'alcance', texto: 'Más alcance' },
  { valor: 'fecha', texto: 'Más recientes' },
  { valor: 'costo', texto: 'Menor costo por cliente' },
] as const;
const RANGOS = [
  { dias: 7, texto: 'Publicadas en 7 días' },
  { dias: 30, texto: 'Publicadas en 30 días' },
  { dias: 90, texto: 'Publicadas en 90 días' },
  { dias: 0, texto: 'Todas las fechas' },
];

function Lista({
  pubs,
  res,
  ult,
  metricas,
  abrir,
  alCrear,
}: {
  pubs: Publicacion[];
  res: Map<string, Resultado>;
  ult: Map<string, MetricaDia>;
  metricas: MetricaDia[];
  abrir: (id: string | null) => void;
  alCrear: (id: string) => void;
}) {
  const [red, setRed] = useState('');
  const [tipo, setTipo] = useState('');
  const [pauta, setPauta] = useState('');
  const [dias, setDias] = useState(0);
  const [buscar, setBuscar] = useState('');
  const [orden, setOrden] = useState<(typeof ORDENES)[number]['valor']>('clientes');
  const [creando, setCreando] = useState(false);
  const [ahora] = useState(() => Date.now());

  const filas = useMemo(() => {
    const q = buscar.toLowerCase().trim();
    const lista = pubs
      .filter((p) => !red || p.red === red)
      .filter((p) => !tipo || p.tipo === tipo)
      .filter((p) => !pauta || (pauta === 'si') === p.pautada)
      .filter((p) => !dias || ahora - new Date(p.publicada_en).getTime() <= dias * DIA_MS)
      .filter((p) => !q || `${p.titulo} ${p.texto} ${p.codigo}`.toLowerCase().includes(q))
      .map((p) => {
        const r = res.get(p.id)!;
        const gasto = gastoTotal(metricas, p.id);
        return { p, r, m: ult.get(p.id), gasto, costo: costoPor(gasto, r.clientes) };
      });
    const fecha = (x: (typeof lista)[number]) => new Date(x.p.publicada_en).getTime();
    const orden2 = {
      clientes: (a: (typeof lista)[number], b: (typeof lista)[number]) => b.r.clientes - a.r.clientes || b.r.ventas - a.r.ventas || fecha(b) - fecha(a),
      ventas: (a: (typeof lista)[number], b: (typeof lista)[number]) => b.r.ventas - a.r.ventas || fecha(b) - fecha(a),
      alcance: (a: (typeof lista)[number], b: (typeof lista)[number]) => (b.m?.alcance ?? -1) - (a.m?.alcance ?? -1) || fecha(b) - fecha(a),
      fecha: (a: (typeof lista)[number], b: (typeof lista)[number]) => fecha(b) - fecha(a),
      costo: (a: (typeof lista)[number], b: (typeof lista)[number]) => (a.costo ?? Infinity) - (b.costo ?? Infinity) || fecha(b) - fecha(a),
    }[orden];
    return lista.sort(orden2);
  }, [pubs, res, ult, metricas, red, tipo, pauta, dias, buscar, orden, ahora]);

  const tot = filas.reduce(
    (s, { r, m }) => ({ alcance: s.alcance + (m?.alcance ?? 0), clientes: s.clientes + r.clientes, ventas: s.ventas + r.ventas }),
    { alcance: 0, clientes: 0, ventas: 0 },
  );

  function exportar() {
    const cab = ['Publicada', 'Red', 'Tipo', 'Título', 'Código', 'Pautada', 'Alcance', 'Vistas', 'Me gusta', 'Comentarios', 'Compartidos', 'Guardados', 'Llegaron a la web', 'Carritos', 'Pedidos', 'Clientes', 'Clientes nuevos', 'Ventas', 'Probables', 'Gasto', 'Costo por cliente'];
    const datos = filas.map(({ p, r, m, gasto, costo }) => [
      bogotaDesdeIso(p.publicada_en).replace('T', ' '),
      textoRed(p.red),
      textoTipo(p.tipo),
      p.titulo,
      p.codigo,
      p.pautada ? 'Sí' : 'No',
      m?.alcance ?? '',
      m?.vistas ?? '',
      m?.likes ?? '',
      m?.comentarios ?? '',
      m?.compartidos ?? '',
      m?.guardados ?? '',
      r.personas,
      r.carritos,
      r.pedidos.length,
      r.clientes,
      r.nuevos,
      r.ventas,
      r.probables.length,
      gasto || '',
      costo ?? '',
    ]);
    descargarCSV(`el-porton-publicaciones-${hoyBogota(Date.now())}.csv`, aCSV([cab, ...datos]));
  }

  return (
    <div className="cr pb">
      <div className="cr-filtros pb-filtros">
        <select aria-label="Red" value={red} onChange={(e) => setRed(e.target.value)}>
          <option value="">Todas las redes</option>
          {REDES.map((r) => (
            <option key={r.valor} value={r.valor}>
              {r.texto}
            </option>
          ))}
        </select>
        <select aria-label="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          <option value="">Todos los tipos</option>
          {TIPOS.map((t) => (
            <option key={t.valor} value={t.valor}>
              {t.texto}
            </option>
          ))}
        </select>
        <select aria-label="Orgánica o pautada" value={pauta} onChange={(e) => setPauta(e.target.value)}>
          <option value="">Orgánicas y pautadas</option>
          <option value="no">Solo orgánicas</option>
          <option value="si">Solo pautadas</option>
        </select>
        <select aria-label="Fecha de publicación" value={dias} onChange={(e) => setDias(Number(e.target.value))}>
          {RANGOS.map((r) => (
            <option key={r.dias} value={r.dias}>
              {r.texto}
            </option>
          ))}
        </select>
        <select aria-label="Ordenar" value={orden} onChange={(e) => setOrden(e.target.value as typeof orden)}>
          {ORDENES.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.texto}
            </option>
          ))}
        </select>
        <input className="pb-buscar" type="search" placeholder="Buscar" aria-label="Buscar publicación" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
      </div>

      <div className="pb-acciones">
        <button type="button" className="btn-primary" onClick={() => setCreando(true)}>
          + Agregar publicación
        </button>
        <button type="button" className="btn-ghost" onClick={exportar} disabled={!filas.length}>
          Exportar CSV
        </button>
      </div>

      <div className="cr-kpis pb-kpis is-visible">
        {[
          { t: 'Publicaciones', v: filas.length, f: (n: number) => String(Math.round(n)) },
          { t: 'Alcance', v: tot.alcance, f: (n: number) => Math.round(n).toLocaleString('es-CO') },
          { t: 'Clientes traídos', v: tot.clientes, f: (n: number) => String(Math.round(n)) },
          { t: 'Ventas atribuidas', v: tot.ventas, f: (n: number) => dinero(Math.round(n)) },
        ].map((k, i) => (
          <div key={k.t} className="pn-tarjeta cr-kpi" style={{ '--i': i } as React.CSSProperties}>
            <span>{k.t}</span>
            <b>
              <Contador valor={k.v} formato={k.f} />
            </b>
          </div>
        ))}
      </div>

      <Bloque titulo="Todas las publicaciones" fuente={{ texto: 'Métricas: a mano hasta conectar Meta', tipo: 'nuevo' }} sub="Toca una publicación para ver todo su detalle.">
        {() =>
          filas.length === 0 ? (
            <p className="cr-vacio">{pubs.length ? 'Ninguna publicación coincide con los filtros.' : 'Todavía no hay publicaciones. Agrega la primera con el botón de arriba.'}</p>
          ) : (
            <div className="pn-tabla-wrap">
              <table className="pn-tabla cr-tabla pb-tabla pb-lista">
                <thead>
                  <tr>
                    <th>Publicación</th>
                    <th>Publicada</th>
                    <th>Alcance</th>
                    <th>Vistas</th>
                    <th>Interacción</th>
                    <th>Llegaron</th>
                    <th>Pedidos</th>
                    <th>Clientes</th>
                    <th>Ventas</th>
                    <th>Costo/cliente</th>
                  </tr>
                </thead>
                <tbody>
                  {filas.map(({ p, r, m, costo }, i) => {
                    const f = fechaPublicacion(p.publicada_en);
                    return (
                      <tr key={p.id} style={{ '--i': Math.min(i, 12) } as React.CSSProperties}>
                        <td>
                          <button type="button" className="pb-celda-pub" onClick={() => abrir(p.id)}>
                            <Miniatura p={p} />
                            <span>
                              <b>{p.titulo || p.codigo}</b>
                              <small>
                                {textoRed(p.red)} · {textoTipo(p.tipo)}
                                {p.pautada && <em className="pb-chip pb-chip--pauta">Pautada</em>}
                              </small>
                            </span>
                          </button>
                        </td>
                        <td>
                          <span className="pb-fecha">
                            {f.fecha}
                            <small>
                              {f.dia} · {f.hora}
                            </small>
                          </span>
                        </td>
                        <td>{miles(m?.alcance)}</td>
                        <td>{miles(m?.vistas)}</td>
                        <td>{pct(interaccion(m))}</td>
                        <td>{r.personas}</td>
                        <td>{r.pedidos.length}</td>
                        <td>
                          {r.clientes}
                          {r.nuevos > 0 && <small className="pb-nuevos"> · {r.nuevos} nuevos</small>}
                        </td>
                        <td>{dinero(r.ventas)}</td>
                        <td>{costo === null ? '—' : dinero(costo)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        }
      </Bloque>

      {creando && (
        <FormPublicacion
          pubs={pubs}
          alCerrar={() => setCreando(false)}
          alGuardar={(id) => {
            setCreando(false);
            alCrear(id);
          }}
        />
      )}
    </div>
  );
}

function Miniatura({ p, grande = false }: { p: Publicacion; grande?: boolean }) {
  const [rota, setRota] = useState(false);
  return (
    <span className={`pb-mini${grande ? ' pb-mini--grande' : ''}`} aria-hidden={!grande}>
      {p.miniatura && !rota ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.miniatura} alt={grande ? `Miniatura de ${p.titulo || p.codigo}` : ''} referrerPolicy="no-referrer" loading="lazy" onError={() => setRota(true)} />
      ) : (
        <IconoRed red={p.red} size={grande ? 40 : 18} />
      )}
    </span>
  );
}

/* ---------- detalle ---------- */
function Detalle({
  p,
  r,
  pubs,
  metricas,
  ult,
  pedidos,
  ahora,
  volver,
  alCambiar,
  alBorrar,
}: {
  p: Publicacion;
  r: Resultado;
  pubs: Publicacion[];
  metricas: MetricaDia[];
  ult: Map<string, MetricaDia>;
  pedidos: PedidoCr[];
  ahora: number;
  volver: () => void;
  alCambiar: () => void;
  alBorrar: () => void;
}) {
  const sb = supabaseNavegador();
  const [editando, setEditando] = useState(false);
  const [midiendo, setMidiendo] = useState(false);
  const [ficha, setFicha] = useState<Cliente | null>(null);
  const [copiado, setCopiado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const m = ult.get(p.id);
  const f = fechaPublicacion(p.publicada_en);
  const corto = enlacePropio(SITIO, p.codigo);
  const largo = enlaceEtiquetado(SITIO, p);
  const gasto = gastoTotal(metricas, p.id);
  const sumaPauta = (k: ClaveMetrica) => metricas.filter((x) => x.publicacion_id === p.id).reduce((s, x) => s + (Number(x[k]) || 0), 0);
  const fichas = useMemo(() => new Map(agruparClientes(pedidos).map((c) => [c.tel, c])), [pedidos]);

  async function copiar(texto: string, que: string) {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(que);
      window.setTimeout(() => setCopiado(null), 1800);
    } catch {
      setError('El navegador no dejó copiar. Selecciona el enlace y cópialo a mano.');
    }
  }

  async function borrar() {
    if (!window.confirm(`¿Borrar "${p.titulo || p.codigo}" y sus métricas? Los pedidos no se tocan, pero esta publicación deja de aparecer.`)) return;
    const { error: e } = await sb.from('publicaciones').delete().eq('id', p.id);
    if (e) setError('No se pudo borrar: ' + e.message);
    else alBorrar();
  }

  // Qué pidieron y a qué horas.
  const platos = useMemo(() => {
    const c = new Map<string, number>();
    for (const x of r.pedidos) for (const it of x.items ?? []) c.set(it.name, (c.get(it.name) ?? 0) + (it.qty || 1));
    return [...c].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [r.pedidos]);
  const horas = useMemo(() => {
    const c = new Map<number, number>();
    for (const x of r.pedidos) {
      const h = new Date(new Date(x.created_at).getTime() - 5 * 3_600_000).getUTCHours();
      c.set(h, (c.get(h) ?? 0) + 1);
    }
    return [...c].sort((a, b) => a[0] - b[0]);
  }, [r.pedidos]);

  const embudo = [
    { t: 'Alcance en la red', v: m?.alcance ?? null },
    { t: 'Llegaron a la web', v: r.personas },
    { t: 'Agregaron al carrito', v: r.carritos },
    { t: 'Pidieron', v: r.pedidos.length },
  ];
  const maxEmbudo = Math.max(1, ...embudo.map((e) => e.v ?? 0));

  return (
    <div className="cr pb pb-detalle">
      <button type="button" className="pn-enlace pb-volver" onClick={volver}>
        ← Todas las publicaciones
      </button>
      {error && <p className="login-error">{error}</p>}

      {/* cabecera */}
      <section className="pn-tarjeta pb-cabecera">
        <Miniatura p={p} grande />
        <div className="pb-cabecera-texto">
          <div className="pb-chips">
            <span className="pb-chip pb-chip--red">
              <IconoRed red={p.red} size={14} /> {textoRed(p.red)}
            </span>
            <span className="pb-chip pb-chip--gris">{textoTipo(p.tipo)}</span>
            <span className={`pb-chip ${p.pautada ? 'pb-chip--pauta' : 'pb-chip--gris'}`}>{p.pautada ? 'Pautada' : 'Orgánica'}</span>
          </div>
          <h2>{p.titulo || p.codigo}</h2>
          <p className="pb-cuando">
            Publicada el <b>{f.dia} {f.fecha}</b> a las <b>{f.hora}</b> · {haceCuanto(p.publicada_en, ahora)}
          </p>
          {p.texto && <p className="pb-texto">{p.texto}</p>}
          <div className="pb-enlaces">
            <div>
              <span>Enlace propio (úsalo al publicar)</span>
              <code>{corto}</code>
              <button type="button" className="btn-ghost" onClick={() => void copiar(corto, 'corto')}>
                {copiado === 'corto' ? '¡Copiado!' : 'Copiar'}
              </button>
            </div>
            <div>
              <span>Enlace largo (para anuncios)</span>
              <code className="pb-largo">{largo}</code>
              <button type="button" className="btn-ghost" onClick={() => void copiar(largo, 'largo')}>
                {copiado === 'largo' ? '¡Copiado!' : 'Copiar'}
              </button>
            </div>
            {p.url && (
              <a className="pn-enlace" href={p.url} target="_blank" rel="noopener noreferrer">
                Ver la publicación en {textoRed(p.red)} ↗
              </a>
            )}
          </div>
          <div className="pb-acciones">
            <button type="button" className="btn-primary" onClick={() => setMidiendo(true)}>
              Actualizar métricas
            </button>
            <button type="button" className="btn-ghost" onClick={() => setEditando(true)}>
              Editar
            </button>
            <button type="button" className="btn-ghost pb-borrar" onClick={() => void borrar()}>
              Borrar
            </button>
          </div>
        </div>
      </section>

      {/* lo que trajo */}
      <div className="cr-kpis pb-kpis is-visible">
        {[
          { t: 'Clientes', v: r.clientes, f: (n: number) => String(Math.round(n)), nota: r.nuevos ? `${r.nuevos} nuevos` : 'comprobados' },
          { t: 'Pedidos', v: r.pedidos.length, f: (n: number) => String(Math.round(n)), nota: 'por su enlace' },
          { t: 'Ventas', v: r.ventas, f: (n: number) => dinero(Math.round(n)), nota: r.pedidos.length ? `ticket ${dinero(Math.round(r.ventas / r.pedidos.length))}` : '' },
          { t: 'Llegaron a la web', v: r.personas, f: (n: number) => String(Math.round(n)), nota: `${r.visitas} visitas` },
          { t: 'Probables', v: r.probables.length, f: (n: number) => String(Math.round(n)), nota: 'aparte, no comprobados' },
          ...(gasto ? [{ t: 'Costo por cliente', v: costoPor(gasto, r.clientes) ?? 0, f: (n: number) => (r.clientes ? dinero(Math.round(n)) : '—'), nota: `gasto ${dinero(gasto)}` }] : []),
        ].map((k, i) => (
          <div key={k.t} className="pn-tarjeta cr-kpi" style={{ '--i': i } as React.CSSProperties}>
            <span>{k.t}</span>
            <b>
              <Contador valor={k.v} formato={k.f} />
            </b>
            <small>{k.nota}</small>
          </div>
        ))}
      </div>

      {/* métricas de la red */}
      <Bloque titulo={`Métricas en ${textoRed(p.red)}`} fuente={{ texto: p.origen_dato === 'manual' ? 'Escritas a mano' : 'De la conexión', tipo: p.origen_dato === 'manual' ? 'nuevo' : 'ya' }} sub={m ? `Datos al ${fechaPublicacion(`${m.fecha}T17:00:00Z`).fecha}. Comparadas con el promedio de tus publicaciones de ${textoRed(p.red)}.` : 'Todavía no hay métricas. Tócalas en "Actualizar métricas"; cuando se conecte Meta llegarán solas.'}>
        {() =>
          m ? (
            <div className="pb-metricas">
              {CAMPOS_METRICA.filter((c) => typeof m[c.clave] === 'number').map((c, i) => {
                const v = m[c.clave] as number;
                const d = contraPromedio(v, promedioRed(pubs, ult, p.red, c.clave));
                return (
                  <div key={c.clave} className="pb-metrica" style={{ '--i': i } as React.CSSProperties}>
                    <span>{c.texto}</span>
                    <b>{c.clave === 'reproduccion_s' ? `${v.toLocaleString('es-CO')} s` : v.toLocaleString('es-CO')}</b>
                    {d !== null && d !== 0 && <small className={d > 0 ? 'is-sube' : 'is-baja'}>{d > 0 ? `+${d}` : d}% vs. tu promedio</small>}
                  </div>
                );
              })}
              <div className="pb-metrica" style={{ '--i': 9 } as React.CSSProperties}>
                <span>Interacción</span>
                <b>{pct(interaccion(m))}</b>
                <small>me gusta + comentarios + compartidos + guardados, sobre alcance</small>
              </div>
            </div>
          ) : (
            <p className="cr-vacio">Sin métricas todavía.</p>
          )
        }
      </Bloque>

      <div className="cr-dos">
        <Curva metricas={metricas} id={p.id} />
        <Bloque titulo="Del alcance al pedido" fuente={{ texto: 'Desde ahora', tipo: 'nuevo' }} sub="Dónde se queda la gente de esta publicación">
          {() => (
            <div className="pb-embudo">
              {embudo.map((e, i) => (
                <div key={e.t} className="cr-fila">
                  <span>{e.t}</span>
                  <span className="cr-pista">
                    <i className="cr-barra" style={{ width: `${((e.v ?? 0) / maxEmbudo) * 100}%`, '--i': i } as React.CSSProperties} />
                  </span>
                  <em>{e.v === null ? '—' : e.v.toLocaleString('es-CO')}</em>
                </div>
              ))}
              {m?.alcance ? <p className="cr-nota">De cada 1.000 personas alcanzadas, {Math.round((r.personas / m.alcance) * 1000)} entraron a la web.</p> : null}
            </div>
          )}
        </Bloque>
      </div>

      {/* clientes */}
      <Bloque titulo="Clientes que trajo" fuente={{ texto: 'Comprobado', tipo: 'ya' }} sub="Llegaron por el enlace de esta publicación y pidieron en los 7 días siguientes. Toca un nombre para ver su ficha.">
        {() =>
          r.pedidos.length === 0 ? (
            <p className="cr-vacio">Todavía ningún pedido llegó por el enlace de esta publicación.</p>
          ) : (
            <div className="pn-tabla-wrap">
              <table className="pn-tabla cr-tabla">
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th>Tipo</th>
                    <th>Pedido</th>
                    <th>Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {r.pedidos.map((x, i) => {
                    const c = fichas.get(normTel(x.customer_phone));
                    return (
                      <tr key={x.id} style={{ '--i': Math.min(i, 10) } as React.CSSProperties}>
                        <td>
                          {c ? (
                            <button type="button" className="cr-nombre" onClick={() => setFicha(c)}>
                              {x.customer_name}
                            </button>
                          ) : (
                            x.customer_name
                          )}
                          <span className="cr-tel">{telOculto(x.customer_phone)}</span>
                        </td>
                        <td>{esPrimerPedido(x, pedidos) ? <span className="pb-chip pb-chip--ok">Nuevo</span> : 'Recurrente'}</td>
                        <td>{fechaCorta(x.created_at)}</td>
                        <td>{dinero(x.subtotal)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        }
      </Bloque>

      <div className="cr-dos">
        <Bloque titulo="Qué pidieron" fuente={{ texto: 'Comprobado', tipo: 'ya' }}>
          {() =>
            platos.length === 0 ? (
              <p className="cr-vacio">Sin pedidos todavía.</p>
            ) : (
              <ul className="pb-lista-simple">
                {platos.map(([nombre, n]) => (
                  <li key={nombre}>
                    <span>{nombre}</span>
                    <b>{n}</b>
                  </li>
                ))}
              </ul>
            )
          }
        </Bloque>
        <Bloque titulo="A qué horas pidieron" fuente={{ texto: 'Comprobado', tipo: 'ya' }}>
          {() =>
            horas.length === 0 ? (
              <p className="cr-vacio">Sin pedidos todavía.</p>
            ) : (
              <ul className="pb-lista-simple">
                {horas.map(([h, n]) => (
                  <li key={h}>
                    <span>
                      {h % 12 || 12}:00 {h < 12 ? 'a. m.' : 'p. m.'}
                    </span>
                    <b>{n}</b>
                  </li>
                ))}
              </ul>
            )
          }
        </Bloque>
      </div>

      {(p.pautada || gasto > 0) && (
        <Bloque titulo="Pauta" fuente={{ texto: 'A mano hasta conectar Meta Ads', tipo: 'meta' }} sub="Suma de todos los días registrados">
          {() => (
            <div className="pb-metricas">
              {[
                { t: 'Gasto', v: dinero(gasto) },
                { t: 'Impresiones', v: miles(sumaPauta('impresiones') || null) },
                { t: 'Clics del anuncio', v: miles(sumaPauta('clics') || null) },
                { t: 'CPM', v: sumaPauta('impresiones') ? dinero(Math.round((gasto / sumaPauta('impresiones')) * 1000)) : '—' },
                { t: 'Costo por cliente', v: costoPor(gasto, r.clientes) === null ? '—' : dinero(costoPor(gasto, r.clientes)) },
                { t: 'Costo por pedido', v: costoPor(gasto, r.pedidos.length) === null ? '—' : dinero(costoPor(gasto, r.pedidos.length)) },
              ].map((k, i) => (
                <div key={k.t} className="pb-metrica" style={{ '--i': i } as React.CSSProperties}>
                  <span>{k.t}</span>
                  <b>{k.v}</b>
                </div>
              ))}
            </div>
          )}
        </Bloque>
      )}

      <Bloque titulo="Probables" fuente={{ texto: 'No comprobado', tipo: 'meta' }} sub={`Pedidos que no llegaron por ningún enlace, pero respondieron "${textoRed(p.red)}" en "¿Cómo nos conociste?" en los 7 días después de esta publicación (la más reciente de esa red en ese momento). Nunca se suman a lo comprobado.`}>
        {() =>
          r.probables.length === 0 ? (
            <p className="cr-vacio">Ninguno.</p>
          ) : (
            <ul className="pb-lista-simple">
              {r.probables.map((x) => (
                <li key={x.id}>
                  <span>
                    {x.customer_name} <small className="cr-tel">{telOculto(x.customer_phone)}</small>
                  </span>
                  <b>
                    {fechaCorta(x.created_at)} · {dinero(x.subtotal)}
                  </b>
                </li>
              ))}
            </ul>
          )
        }
      </Bloque>

      {editando && (
        <FormPublicacion
          pubs={pubs}
          actual={p}
          alCerrar={() => setEditando(false)}
          alGuardar={() => {
            setEditando(false);
            alCambiar();
          }}
        />
      )}
      {midiendo && (
        <FormMetricas
          p={p}
          metricas={metricas}
          alCerrar={() => setMidiendo(false)}
          alGuardar={() => {
            setMidiendo(false);
            alCambiar();
          }}
        />
      )}
      {ficha && <Ficha cliente={ficha} alCerrar={() => setFicha(null)} />}
    </div>
  );
}

/* ---------- curva en el tiempo ---------- */
function Curva({ metricas, id }: { metricas: MetricaDia[]; id: string }) {
  const series = [
    { clave: 'vistas' as const, texto: 'Vistas', color: '#3987e5' },
    { clave: 'alcance' as const, texto: 'Alcance', color: '#199e70' },
  ].map((s) => ({ ...s, puntos: serie(metricas, id, s.clave) }));
  const fechas = [...new Set(series.flatMap((s) => s.puntos.map((x) => x.fecha)))].sort();
  const max = Math.max(1, ...series.flatMap((s) => s.puntos.map((x) => x.valor)));
  const W = 520;
  const H = 200;
  const pad = { l: 44, r: 10, t: 10, b: 26 };
  // Eje x proporcional a las fechas: si faltan días, la curva no los esconde.
  const dia = (f: string) => Date.parse(`${f}T00:00:00Z`);
  const t0 = fechas.length ? dia(fechas[0]) : 0;
  const t1 = fechas.length ? dia(fechas[fechas.length - 1]) : 1;
  const x = (f: string) => pad.l + (t1 > t0 ? ((dia(f) - t0) / (t1 - t0)) * (W - pad.l - pad.r) : 0);
  const y = (v: number) => H - pad.b - (v / max) * (H - pad.t - pad.b);

  return (
    <Bloque titulo="Cómo creció día a día" fuente={{ texto: 'Una foto por día', tipo: 'nuevo' }} sub="Cada vez que se actualizan las métricas queda la foto de ese día.">
      {() =>
        fechas.length < 2 ? (
          <p className="cr-vacio">Hacen falta métricas de al menos dos días distintos para dibujar la curva.</p>
        ) : (
          <>
            <div className="cr-leyenda">
              {series
                .filter((s) => s.puntos.length)
                .map((s) => (
                  <span key={s.clave}>
                    <i style={{ background: s.color }} />
                    {s.texto}
                  </span>
                ))}
            </div>
            <div className="cr-svg">
              <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Vistas y alcance por día">
                {[0, 0.5, 1].map((k) => (
                  <g key={k}>
                    <line className="cr-grid" x1={pad.l} x2={W - pad.r} y1={y(max * k)} y2={y(max * k)} />
                    <text x={pad.l - 6} y={y(max * k) + 4} textAnchor="end">
                      {Math.round(max * k).toLocaleString('es-CO')}
                    </text>
                  </g>
                ))}
                {fechas.map((f, i) =>
                  i === 0 || i === fechas.length - 1 || fechas.length <= 8 ? (
                    <text key={f} x={x(f)} y={H - 6} textAnchor="middle">
                      {f.slice(8, 10)}/{f.slice(5, 7)}
                    </text>
                  ) : null,
                )}
                {series
                  .filter((s) => s.puntos.length >= 2)
                  .map((s, i) => (
                    <polyline
                      key={s.clave}
                      className="cr-linea"
                      pathLength={1}
                      stroke={s.color}
                      style={{ '--i': i } as React.CSSProperties}
                      points={s.puntos.map((pt) => `${x(pt.fecha)},${y(pt.valor)}`).join(' ')}
                    />
                  ))}
              </svg>
            </div>
          </>
        )
      }
    </Bloque>
  );
}

/* =============================================================
 * Formularios (panel lateral, mismo estilo que la ficha del cliente)
 * ============================================================= */
function Lateral({ titulo, alCerrar, children }: { titulo: string; alCerrar: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className="cr-ficha pb-form" aria-labelledby="pb-form-titulo" onClose={alCerrar} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <button type="button" className="cr-cerrar" onClick={() => ref.current?.close()}>
        Cerrar
      </button>
      <h3 id="pb-form-titulo">{titulo}</h3>
      {children}
    </dialog>
  );
}

function FormPublicacion({
  pubs,
  actual,
  alCerrar,
  alGuardar,
}: {
  pubs: Publicacion[];
  actual?: Publicacion;
  alCerrar: () => void;
  alGuardar: (id: string) => void;
}) {
  const sb = supabaseNavegador();
  const [red, setRed] = useState<string>(actual?.red ?? 'instagram');
  const [tipo, setTipo] = useState<string>(actual?.tipo ?? 'reel');
  const [titulo, setTitulo] = useState(actual?.titulo ?? '');
  const [texto, setTexto] = useState(actual?.texto ?? '');
  const [url, setUrl] = useState(actual?.url ?? '');
  const [miniatura, setMiniatura] = useState(actual?.miniatura ?? '');
  const [cuando, setCuando] = useState(() => (actual ? bogotaDesdeIso(actual.publicada_en) : bogotaDesdeIso(new Date().toISOString())));
  const [pautada, setPautada] = useState(actual?.pautada ?? false);
  const [codigo, setCodigo] = useState(actual?.codigo ?? '');
  const [codigoTocado, setCodigoTocado] = useState(!!actual);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const otros = useMemo(() => pubs.filter((x) => x.id !== actual?.id).map((x) => x.codigo), [pubs, actual]);
  const codigoFinal = codigoTocado ? codigo : sugerirCodigo(titulo, red, otros);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const iso = isoDesdeBogota(cuando);
    if (!esRed(red) || !esTipo(tipo)) return setError('Elige la red y el tipo.');
    if (!iso) return setError('Escribe la fecha y la hora de publicación.');
    if (!codigoValido(codigoFinal)) return setError('El código solo puede tener minúsculas, números, guion y punto (2 a 40).');
    if (otros.includes(codigoFinal)) return setError('Ese código ya lo usa otra publicación.');
    for (const [nombre, v] of [['El enlace de la publicación', url], ['La miniatura', miniatura]] as const) {
      if (v && !/^https:\/\//.test(v.trim())) return setError(`${nombre} debe empezar por https://`);
    }
    const fila = {
      red,
      tipo,
      titulo: titulo.trim().slice(0, 120),
      texto: texto.trim().slice(0, 5000),
      url: url.trim() || null,
      miniatura: miniatura.trim() || null,
      publicada_en: iso,
      pautada,
      codigo: codigoFinal,
      actualizado_en: new Date().toISOString(),
    };
    setGuardando(true);
    const q = actual ? sb.from('publicaciones').update(fila).eq('id', actual.id).select('id').single() : sb.from('publicaciones').insert(fila).select('id').single();
    const { data, error: err } = await q;
    setGuardando(false);
    if (err) return setError(err.code === '23505' ? 'Ese código ya existe. Cámbialo.' : 'No se pudo guardar: ' + err.message);
    alGuardar((data as { id: string }).id);
  }

  return (
    <Lateral titulo={actual ? 'Editar publicación' : 'Agregar publicación'} alCerrar={alCerrar}>
      <form className="pb-campos" onSubmit={(e) => void guardar(e)}>
        <div className="pb-par">
          <label>
            Red
            <select value={red} onChange={(e) => setRed(e.target.value)}>
              {REDES.map((r) => (
                <option key={r.valor} value={r.valor}>
                  {r.texto}
                </option>
              ))}
            </select>
          </label>
          <label>
            Tipo
            <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
              {TIPOS.map((t) => (
                <option key={t.valor} value={t.valor}>
                  {t.texto}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Título (para reconocerla en el panel)
          <input value={titulo} maxLength={120} onChange={(e) => setTitulo(e.target.value)} placeholder="Mazorcada: el antojo perfecto" required />
        </label>
        <label>
          Fecha y hora de publicación (hora de Colombia)
          <input type="datetime-local" value={cuando} onChange={(e) => setCuando(e.target.value)} required />
        </label>
        <label>
          Código del enlace propio
          <input
            value={codigoFinal}
            maxLength={40}
            onChange={(e) => {
              setCodigoTocado(true);
              setCodigo(e.target.value.toLowerCase());
            }}
            spellCheck={false}
          />
          <small>
            Enlace: <code>{enlacePropio(SITIO, codigoFinal || '…')}</code>
            {actual && codigoFinal !== actual.codigo && <b className="pb-ojo"> Ojo: el enlace viejo deja de contar para esta publicación.</b>}
          </small>
        </label>
        <label>
          Enlace de la publicación (opcional)
          <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.instagram.com/reel/…" />
        </label>
        <label>
          Miniatura (opcional, enlace a una imagen)
          <input type="url" value={miniatura} onChange={(e) => setMiniatura(e.target.value)} placeholder="https://…" />
        </label>
        <label>
          Texto de la publicación (opcional)
          <textarea rows={4} maxLength={5000} value={texto} onChange={(e) => setTexto(e.target.value)} />
        </label>
        <label className="pb-check">
          <input type="checkbox" checked={pautada} onChange={(e) => setPautada(e.target.checked)} />
          Tiene pauta (se le pagó para promocionarla)
        </label>
        {error && <p className="login-error">{error}</p>}
        <button type="submit" className="btn-primary" disabled={guardando}>
          {guardando ? 'Guardando…' : actual ? 'Guardar cambios' : 'Agregar'}
        </button>
      </form>
    </Lateral>
  );
}

function FormMetricas({ p, metricas, alCerrar, alGuardar }: { p: Publicacion; metricas: MetricaDia[]; alCerrar: () => void; alGuardar: () => void }) {
  const sb = supabaseNavegador();
  const propias = metricas.filter((m) => m.publicacion_id === p.id);
  const [hoy] = useState(() => hoyBogota(Date.now()));
  const [fecha, setFecha] = useState(hoy);
  const base = propias.find((m) => m.fecha === fecha) ?? [...propias].sort((a, b) => b.fecha.localeCompare(a.fecha))[0];
  const campos = [...CAMPOS_METRICA, ...(p.pautada ? CAMPOS_PAUTA : [])];
  const [valores, setValores] = useState<Record<string, string>>(() =>
    Object.fromEntries(campos.map((c) => [c.clave, base?.[c.clave] == null ? '' : String(base[c.clave])])),
  );
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return setError('Elige la fecha.');
    const fila: Record<string, unknown> = { publicacion_id: p.id, fecha, origen_dato: 'manual', actualizado_en: new Date().toISOString() };
    for (const c of campos) {
      // "12.500" = doce mil quinientos (punto de miles); "12,5" o "12.5" = doce y medio.
      const crudo = (valores[c.clave] ?? '').trim().replace(/\s/g, '').replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
      if (!crudo) {
        fila[c.clave] = null;
        continue;
      }
      const v = Number(crudo);
      if (!Number.isFinite(v) || v < 0) return setError(`"${c.texto}" debe ser un número positivo.`);
      fila[c.clave] = c.clave === 'reproduccion_s' || c.clave === 'gasto' ? v : Math.round(v);
    }
    setGuardando(true);
    const { error: err } = await sb.from('metricas_publicacion').upsert(fila, { onConflict: 'publicacion_id,fecha' });
    setGuardando(false);
    if (err) return setError('No se pudo guardar: ' + err.message);
    alGuardar();
  }

  return (
    <Lateral titulo="Actualizar métricas" alCerrar={alCerrar}>
      <p className="cr-sub">
        Copia los números de las estadísticas de {textoRed(p.red)}. Cada fecha guarda una foto: así se dibuja la curva. Cuando se conecte la red, esto se llena solo.
      </p>
      <form className="pb-campos" onSubmit={(e) => void guardar(e)}>
        <label>
          Fecha de los datos
          <input type="date" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value)} required />
        </label>
        <div className="pb-rejilla">
          {campos.map((c) => (
            <label key={c.clave}>
              {c.texto}
              <input inputMode="decimal" value={valores[c.clave] ?? ''} onChange={(e) => setValores((v) => ({ ...v, [c.clave]: e.target.value }))} />
            </label>
          ))}
        </div>
        {error && <p className="login-error">{error}</p>}
        <button type="submit" className="btn-primary" disabled={guardando}>
          {guardando ? 'Guardando…' : 'Guardar métricas'}
        </button>
      </form>
    </Lateral>
  );
}

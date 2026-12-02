/* =============================================================
 * PUBLICACIONES — qué trajo cada publicación (cálculos puros, probados)
 *
 * Cada publicación tiene un código propio. Su enlace
 *   elportoncajica.com/p/<codigo>
 * lleva a la portada con `utm_content=<codigo>`, y el rastreo que ya
 * existe (rastreo.ts) guarda ese código en cada evento y en el pedido
 * (orders.origen.ultimo.anuncio). Aquí se unen las dos puntas:
 *
 *   COMPROBADO  El pedido llegó por el enlace de la publicación y se hizo
 *               dentro de los 7 días siguientes a ese clic.
 *   PROBABLE    El pedido no llegó por ningún enlace de publicación, pero
 *               en "¿Cómo nos conociste?" respondió una red (Instagram,
 *               Facebook o TikTok). Se le asigna a la publicación más
 *               reciente de esa red de los 7 días anteriores. Se muestra
 *               SIEMPRE aparte: nunca se suma a lo comprobado.
 *
 * Los pedidos cancelados no cuentan, igual que en el resto del panel.
 * ============================================================= */

import { limpiarEtiqueta } from './rastreo';
import { normTel, type EventoCr, type PedidoCr } from './crecimiento';

export const VENTANA_MS = 7 * 24 * 3_600_000;

export const REDES = [
  { valor: 'instagram', texto: 'Instagram' },
  { valor: 'facebook', texto: 'Facebook' },
  { valor: 'tiktok', texto: 'TikTok' },
] as const;
export type Red = (typeof REDES)[number]['valor'];
export const esRed = (v: unknown): v is Red => REDES.some((r) => r.valor === v);
export const textoRed = (v: string) => REDES.find((r) => r.valor === v)?.texto ?? v;

export const TIPOS = [
  { valor: 'reel', texto: 'Reel' },
  { valor: 'video', texto: 'Video' },
  { valor: 'foto', texto: 'Foto' },
  { valor: 'carrusel', texto: 'Carrusel' },
  { valor: 'historia', texto: 'Historia' },
  { valor: 'publicacion', texto: 'Publicación' },
] as const;
export type Tipo = (typeof TIPOS)[number]['valor'];
export const esTipo = (v: unknown): v is Tipo => TIPOS.some((t) => t.valor === v);
export const textoTipo = (v: string) => TIPOS.find((t) => t.valor === v)?.texto ?? v;

export type Publicacion = {
  id: string;
  red: Red;
  tipo: Tipo;
  codigo: string;
  titulo: string;
  texto: string;
  url: string | null;
  miniatura: string | null;
  publicada_en: string;
  pautada: boolean;
  anuncio_id: string | null;
  origen_dato: 'manual' | 'meta' | 'tiktok';
};

export const CAMPOS_METRICA = [
  { clave: 'alcance', texto: 'Alcance' },
  { clave: 'vistas', texto: 'Vistas' },
  { clave: 'likes', texto: 'Me gusta' },
  { clave: 'comentarios', texto: 'Comentarios' },
  { clave: 'compartidos', texto: 'Compartidos' },
  { clave: 'guardados', texto: 'Guardados' },
  { clave: 'visitas_perfil', texto: 'Visitas al perfil' },
  { clave: 'seguidores', texto: 'Seguidores ganados' },
  { clave: 'reproduccion_s', texto: 'Reproducción promedio (s)' },
] as const;
export const CAMPOS_PAUTA = [
  { clave: 'gasto', texto: 'Gasto ($)' },
  { clave: 'impresiones', texto: 'Impresiones' },
  { clave: 'clics', texto: 'Clics del anuncio' },
] as const;
export type ClaveMetrica = (typeof CAMPOS_METRICA)[number]['clave'] | (typeof CAMPOS_PAUTA)[number]['clave'];

export type MetricaDia = { publicacion_id: string; fecha: string } & Partial<Record<ClaveMetrica, number | null>>;

/* ---------- códigos y enlaces ---------- */

/** Código válido: lo mismo que acepta limpiarEtiqueta, entre 2 y 40 caracteres. */
export function codigoValido(c: string): boolean {
  return /^[a-z0-9._-]{2,40}$/.test(c) && limpiarEtiqueta(c) === c;
}

/** "Mazorcada: el antojo perfecto" + instagram → "ig-mazorcada-el-antojo", sin repetir. */
export function sugerirCodigo(titulo: string, red: string, existentes: Iterable<string>): string {
  const pref = red === 'instagram' ? 'ig' : red === 'facebook' ? 'fb' : red === 'tiktok' ? 'tt' : 'pub';
  const palabras = titulo
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  let base = '';
  for (const p of palabras) {
    const sig = base ? `${base}-${p}` : p.slice(0, 24);
    if (sig.length > 24) break; // corta en la primera palabra que no cabe
    base = sig;
  }
  base ||= 'publicacion';
  const usados = new Set(existentes);
  let c = `${pref}-${base}`;
  for (let i = 2; usados.has(c); i++) c = `${pref}-${base}-${i}`;
  return c;
}

export const enlacePropio = (sitio: string, codigo: string) => `${sitio}/p/${codigo}`;

/** El enlace largo equivalente (para anuncios o herramientas que no aceptan redirecciones). */
export function enlaceEtiquetado(sitio: string, p: Pick<Publicacion, 'red' | 'codigo' | 'pautada'>): string {
  const q = new URLSearchParams({
    utm_source: p.red,
    utm_medium: p.pautada ? 'pauta' : 'organico',
    utm_campaign: 'publicacion',
    utm_content: p.codigo,
  });
  return `${sitio}/?${q.toString()}`;
}

/* ---------- atribución ---------- */

export type Resultado = {
  personas: number; // llegaron a la web por el enlace (navegadores distintos)
  visitas: number; // visitas por el enlace
  carritos: number; // visitas que agregaron algo al carrito
  pedidos: PedidoCr[]; // comprobados, del más reciente al más viejo
  clientes: number; // teléfonos distintos entre los comprobados
  nuevos: number; // de esos, cuántos hicieron aquí su primer pedido
  ventas: number;
  probables: PedidoCr[];
};

const ms = (iso: string) => new Date(iso).getTime();
const vale = (p: PedidoCr) => p.status !== 'cancelado';
const vacio = (): Resultado => ({ personas: 0, visitas: 0, carritos: 0, pedidos: [], clientes: 0, nuevos: 0, ventas: 0, probables: [] });

/** El id del primer pedido válido de cada teléfono. */
function primerPedido(todos: PedidoCr[]): Map<string, string> {
  const m = new Map<string, { id: string; t: number }>();
  for (const p of todos) {
    if (!vale(p)) continue;
    const tel = normTel(p.customer_phone);
    if (!tel) continue;
    const t = ms(p.created_at);
    const previo = m.get(tel);
    if (!previo || t < previo.t) m.set(tel, { id: p.id, t });
  }
  return new Map([...m].map(([tel, v]) => [tel, v.id]));
}

/** ¿Este pedido llegó por el enlace de este código, dentro de la ventana? */
export function pedidoDe(p: PedidoCr, codigo: string): boolean {
  const u = p.origen?.ultimo;
  if (!u || u.anuncio !== codigo) return false;
  // ts = 0: toque guardado por una versión vieja, sin hora. Se acepta.
  return !u.ts || ms(p.created_at) - u.ts <= VENTANA_MS;
}

/** Qué trajo cada publicación. Clave: id de la publicación. */
export function atribuir(pubs: Publicacion[], pedidos: PedidoCr[], eventos: EventoCr[]): Map<string, Resultado> {
  const res = new Map(pubs.map((p) => [p.id, vacio()]));
  const porCodigo = new Map(pubs.map((p) => [p.codigo, p.id]));

  // Visitas y carritos por el enlace.
  const personas = new Map<string, Set<string>>();
  const visitas = new Map<string, Set<string>>();
  const carritos = new Map<string, Set<string>>();
  const sumar = (m: Map<string, Set<string>>, id: string, k: string) => {
    if (!m.has(id)) m.set(id, new Set());
    m.get(id)!.add(k);
  };
  eventos.forEach((e, i) => {
    const cod = typeof e.meta?.anuncio === 'string' ? e.meta.anuncio : null;
    const id = cod ? porCodigo.get(cod) : undefined;
    if (!id) return;
    const sid = typeof e.meta?.sid === 'string' ? e.meta.sid : `e${i}`;
    const vid = typeof e.meta?.vid === 'string' ? e.meta.vid : `e${i}`;
    if (e.type === 'page_view') {
      sumar(personas, id, vid);
      sumar(visitas, id, sid);
    }
    if (e.type === 'add_to_cart') sumar(carritos, id, sid);
  });

  // Pedidos comprobados.
  const primeros = primerPedido(pedidos);
  const atribuidos = new Set<string>();
  const ordenados = [...pedidos].filter(vale).sort((a, b) => ms(b.created_at) - ms(a.created_at));
  for (const p of ordenados) {
    const cod = p.origen?.ultimo?.anuncio;
    const id = cod ? porCodigo.get(cod) : undefined;
    if (!id || !pedidoDe(p, cod!)) continue;
    res.get(id)!.pedidos.push(p);
    atribuidos.add(p.id);
  }

  // Probables: respondió la red y no llegó por ningún enlace de publicación.
  const porRed = new Map<string, Publicacion[]>();
  for (const pub of [...pubs].sort((a, b) => ms(b.publicada_en) - ms(a.publicada_en))) {
    if (!porRed.has(pub.red)) porRed.set(pub.red, []);
    porRed.get(pub.red)!.push(pub);
  }
  for (const p of ordenados) {
    if (atribuidos.has(p.id)) continue;
    const red = p.origen?.conocio;
    if (!red || !esRed(red)) continue;
    const t = ms(p.created_at);
    const pub = (porRed.get(red) ?? []).find((x) => ms(x.publicada_en) <= t && t - ms(x.publicada_en) <= VENTANA_MS);
    if (pub) res.get(pub.id)!.probables.push(p);
  }

  for (const [id, r] of res) {
    r.personas = personas.get(id)?.size ?? 0;
    r.visitas = visitas.get(id)?.size ?? 0;
    r.carritos = carritos.get(id)?.size ?? 0;
    r.ventas = r.pedidos.reduce((s, p) => s + (Number(p.subtotal) || 0), 0);
    const tels = new Set(r.pedidos.map((p) => normTel(p.customer_phone)).filter(Boolean));
    r.clientes = tels.size;
    r.nuevos = [...tels].filter((tel) => r.pedidos.some((p) => primeros.get(tel) === p.id)).length;
  }
  return res;
}

/** ¿Es el primer pedido de su teléfono? (para marcar "nuevo" en la lista de clientes) */
export function esPrimerPedido(p: PedidoCr, todos: PedidoCr[]): boolean {
  return primerPedido(todos).get(normTel(p.customer_phone)) === p.id;
}

/* ---------- métricas de la red ---------- */

/** La foto más reciente de cada publicación. */
export function ultimas(metricas: MetricaDia[]): Map<string, MetricaDia> {
  const m = new Map<string, MetricaDia>();
  for (const x of metricas) {
    const previo = m.get(x.publicacion_id);
    if (!previo || x.fecha > previo.fecha) m.set(x.publicacion_id, x);
  }
  return m;
}

const num = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Interacciones / alcance. null si no hay alcance. */
export function interaccion(m: MetricaDia | undefined): number | null {
  if (!m || !num(m.alcance)) return null;
  return (num(m.likes) + num(m.comentarios) + num(m.compartidos) + num(m.guardados)) / num(m.alcance);
}

/** Promedio de un campo entre las publicaciones de una red que lo tienen. */
export function promedioRed(pubs: Publicacion[], ult: Map<string, MetricaDia>, red: string, clave: ClaveMetrica): number | null {
  const vals = pubs
    .filter((p) => p.red === red)
    .map((p) => ult.get(p.id)?.[clave])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
}

/** Diferencia contra el promedio, en %, redondeada. null si no se puede comparar. */
export function contraPromedio(valor: number | null | undefined, promedio: number | null): number | null {
  if (typeof valor !== 'number' || !promedio) return null;
  return Math.round(((valor - promedio) / promedio) * 100);
}

/** Costo por cliente: gasto acumulado (la suma de los días) entre clientes comprobados. */
export function gastoTotal(metricas: MetricaDia[], id: string): number {
  return metricas.filter((m) => m.publicacion_id === id).reduce((s, m) => s + num(m.gasto), 0);
}

export function costoPor(gasto: number, n: number): number | null {
  return gasto > 0 && n > 0 ? Math.round(gasto / n) : null;
}

/** Serie de un campo por día (fechas ordenadas), para la curva. */
export function serie(metricas: MetricaDia[], id: string, clave: ClaveMetrica): { fecha: string; valor: number }[] {
  return metricas
    .filter((m) => m.publicacion_id === id && typeof m[clave] === 'number')
    .sort((a, b) => a.fecha.localeCompare(b.fecha))
    .map((m) => ({ fecha: m.fecha, valor: m[clave] as number }));
}

/* ---------- fechas en Bogotá ---------- */

const DESFASE_MS = 5 * 3_600_000;
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** "viernes 28 nov 2026 · 7:30 p. m." en hora de Bogotá. */
export function fechaPublicacion(iso: string): { dia: string; fecha: string; hora: string } {
  const d = new Date(ms(iso) - DESFASE_MS);
  const h = d.getUTCHours();
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return {
    dia: DIAS[d.getUTCDay()],
    fecha: `${d.getUTCDate()} ${MESES[d.getUTCMonth()]} ${d.getUTCFullYear()}`,
    hora: `${h % 12 || 12}:${min} ${h < 12 ? 'a. m.' : 'p. m.'}`,
  };
}

/** "hace 3 días", "hace 5 h", "hace un momento". */
export function haceCuanto(iso: string, ahora: number): string {
  const s = Math.max(0, ahora - ms(iso)) / 1000;
  if (s < 3600) return 'hace un momento';
  if (s < 86_400) return `hace ${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86_400);
  return d === 1 ? 'hace 1 día' : `hace ${d} días`;
}

/** Fecha de hoy en Bogotá (yyyy-mm-dd), para guardar la foto diaria de métricas. */
export const hoyBogota = (ahora: number) => new Date(ahora - DESFASE_MS).toISOString().slice(0, 10);

/** De "2026-11-28T19:30" (hora de Bogotá, del formulario) a ISO UTC. */
export function isoDesdeBogota(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + DESFASE_MS;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** Al revés: ISO → "2026-11-28T19:30" en Bogotá, para rellenar el formulario. */
export const bogotaDesdeIso = (iso: string) => new Date(ms(iso) - DESFASE_MS).toISOString().slice(0, 16);

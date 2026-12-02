import { describe, expect, it } from 'vitest';
import type { EventoCr, PedidoCr } from './crecimiento';
import {
  atribuir,
  bogotaDesdeIso,
  codigoValido,
  contraPromedio,
  costoPor,
  enlaceEtiquetado,
  enlacePropio,
  esPrimerPedido,
  fechaPublicacion,
  haceCuanto,
  interaccion,
  isoDesdeBogota,
  promedioRed,
  serie,
  sugerirCodigo,
  ultimas,
  type MetricaDia,
  type Publicacion,
} from './publicaciones';
import { limpiarEtiqueta } from './rastreo';

const AHORA = Date.UTC(2026, 11, 1, 23, 0); // 1 dic, 6 p.m. en Bogotá
const DIA = 86_400_000;
const hace = (dias: number) => new Date(AHORA - dias * DIA).toISOString();

function pub(p: Partial<Publicacion> & { id: string; codigo: string; dias: number }): Publicacion {
  const { dias, ...resto } = p;
  return {
    red: 'instagram',
    tipo: 'reel',
    titulo: '',
    texto: '',
    url: null,
    miniatura: null,
    publicada_en: hace(dias),
    pautada: false,
    anuncio_id: null,
    origen_dato: 'manual',
    ...resto,
  };
}

let n = 0;
function pedido(o: { tel: string; dias: number; anuncio?: string; clic?: number; conocio?: string; status?: string; subtotal?: number }): PedidoCr {
  return {
    id: `p${++n}`,
    created_at: hace(o.dias),
    customer_name: 'Cliente',
    customer_phone: o.tel,
    customer_address: 'Calle 1',
    payment_method: 'Efectivo',
    cash_change: null,
    subtotal: o.subtotal ?? 20000,
    items: [],
    status: o.status ?? 'entregado',
    origen: {
      primero: null,
      ultimo: o.anuncio
        ? { fuente: 'instagram', campana: 'publicacion', anuncio: o.anuncio, ts: AHORA - (o.clic ?? o.dias) * DIA }
        : null,
      conocio: (o.conocio as never) ?? null,
      promos: false,
      autorizacion: '2026-11-25',
    },
  };
}

const ev = (type: string, anuncio: string | null, sid: string, vid: string): EventoCr => ({
  type,
  created_at: hace(1),
  meta: { anuncio, sid, vid },
});

describe('códigos y enlaces', () => {
  it('sugiere un código limpio, corto y sin repetir', () => {
    const c = sugerirCodigo('Mazorcada: ¡el antojo perfecto de diciembre!', 'instagram', []);
    expect(c).toBe('ig-mazorcada-el-antojo');
    expect(codigoValido(c)).toBe(true);
    expect(limpiarEtiqueta(c)).toBe(c); // viaja intacto como utm_content
    expect(sugerirCodigo('Mazorcada el antojo', 'instagram', [c])).toBe('ig-mazorcada-el-antojo-2');
    expect(sugerirCodigo('', 'tiktok', [])).toBe('tt-publicacion');
  });

  it('rechaza códigos que el rastreo cambiaría', () => {
    expect(codigoValido('Mazorca')).toBe(false);
    expect(codigoValido('con espacio')).toBe(false);
    expect(codigoValido('a')).toBe(false);
    expect(codigoValido('x'.repeat(41))).toBe(false);
  });

  it('arma el enlace corto y el etiquetado', () => {
    const s = 'https://www.elportoncajica.com';
    expect(enlacePropio(s, 'ig-mazorca')).toBe(`${s}/p/ig-mazorca`);
    const largo = new URL(enlaceEtiquetado(s, { red: 'facebook', codigo: 'fb-x', pautada: false }));
    expect(largo.searchParams.get('utm_source')).toBe('facebook');
    expect(largo.searchParams.get('utm_content')).toBe('fb-x');
    expect(largo.searchParams.get('utm_medium')).toBe('organico');
  });
});

describe('atribución', () => {
  const pubs = [
    pub({ id: 'A', codigo: 'ig-a', dias: 10 }),
    pub({ id: 'B', codigo: 'ig-b', dias: 3 }),
    pub({ id: 'C', codigo: 'tt-c', dias: 2, red: 'tiktok' }),
  ];

  it('cuenta como comprobado solo lo que llegó por el enlace dentro de 7 días', () => {
    const viejo = pedido({ tel: '3001', dias: 40 }); // primer pedido de 3001, sin enlace
    const ped = [
      viejo,
      pedido({ tel: '3001', dias: 2, anuncio: 'ig-b' }), // recurrente
      pedido({ tel: '3002', dias: 1, anuncio: 'ig-b', subtotal: 30000 }), // nuevo
      pedido({ tel: '3003', dias: 1, anuncio: 'ig-b', status: 'cancelado' }), // no cuenta
      pedido({ tel: '3004', dias: 1, anuncio: 'ig-a', clic: 9 }), // clic hace 9 días: fuera de ventana
    ];
    const r = atribuir(pubs, ped, []);
    expect(r.get('B')!.pedidos).toHaveLength(2);
    expect(r.get('B')!.clientes).toBe(2);
    expect(r.get('B')!.nuevos).toBe(1);
    expect(r.get('B')!.ventas).toBe(50000);
    expect(r.get('A')!.pedidos).toHaveLength(0);
  });

  it('asigna los probables a la publicación más reciente de la red, aparte', () => {
    const ped = [
      pedido({ tel: '3101', dias: 1, conocio: 'instagram' }), // → B (la más reciente de IG)
      pedido({ tel: '3102', dias: 1, conocio: 'tiktok' }), // → C
      pedido({ tel: '3103', dias: 1, conocio: 'google' }), // no es red de publicaciones
      pedido({ tel: '3104', dias: 1, conocio: 'instagram', anuncio: 'ig-a', clic: 2 }), // ya comprobado por A
      pedido({ tel: '3105', dias: 12, conocio: 'instagram' }), // antes de cualquier publicación de IG en ventana
    ];
    const r = atribuir(pubs, ped, []);
    expect(r.get('B')!.probables.map((p) => p.customer_phone)).toEqual(['3101']);
    expect(r.get('C')!.probables.map((p) => p.customer_phone)).toEqual(['3102']);
    expect(r.get('A')!.probables).toHaveLength(0);
    expect(r.get('A')!.pedidos).toHaveLength(1);
    expect(r.get('B')!.pedidos).toHaveLength(0); // lo probable no se mezcla
  });

  it('cuenta personas, visitas y carritos que llegaron por el enlace', () => {
    const eventos = [
      ev('page_view', 'ig-b', 's1', 'v1'),
      ev('page_view', 'ig-b', 's2', 'v1'), // misma persona, otra visita
      ev('page_view', 'ig-b', 's3', 'v2'),
      ev('add_to_cart', 'ig-b', 's3', 'v2'),
      ev('add_to_cart', 'ig-b', 's3', 'v2'),
      ev('page_view', 'otro', 's9', 'v9'),
      ev('page_view', null, 's8', 'v8'),
    ];
    const r = atribuir(pubs, [], eventos).get('B')!;
    expect([r.personas, r.visitas, r.carritos]).toEqual([2, 3, 1]);
  });

  it('marca el primer pedido de cada teléfono', () => {
    const a = pedido({ tel: '+57 300 555 0001', dias: 5 });
    const b = pedido({ tel: '3005550001', dias: 1 });
    expect(esPrimerPedido(a, [a, b])).toBe(true);
    expect(esPrimerPedido(b, [a, b])).toBe(false);
  });
});

describe('métricas', () => {
  const pubs = [pub({ id: 'A', codigo: 'ig-a', dias: 5 }), pub({ id: 'B', codigo: 'ig-b', dias: 2 }), pub({ id: 'C', codigo: 'tt-c', dias: 2, red: 'tiktok' })];
  const m: MetricaDia[] = [
    { publicacion_id: 'A', fecha: '2026-11-27', alcance: 500, vistas: 800 },
    { publicacion_id: 'A', fecha: '2026-11-29', alcance: 1000, vistas: 1500, likes: 40, comentarios: 5, compartidos: 3, guardados: 2, gasto: 10000 },
    { publicacion_id: 'A', fecha: '2026-11-28', alcance: 800, gasto: 5000 },
    { publicacion_id: 'B', fecha: '2026-11-30', alcance: 3000 },
    { publicacion_id: 'C', fecha: '2026-11-30', alcance: 99999 },
  ];

  it('toma la foto más reciente y calcula la interacción', () => {
    const u = ultimas(m);
    expect(u.get('A')!.alcance).toBe(1000);
    expect(interaccion(u.get('A'))).toBeCloseTo(0.05);
    expect(interaccion(undefined)).toBeNull();
  });

  it('compara contra el promedio de la misma red', () => {
    const u = ultimas(m);
    expect(promedioRed(pubs, u, 'instagram', 'alcance')).toBe(2000);
    expect(contraPromedio(3000, 2000)).toBe(50);
    expect(contraPromedio(null, 2000)).toBeNull();
  });

  it('ordena la curva por fecha y calcula el costo por cliente', () => {
    expect(serie(m, 'A', 'alcance').map((x) => x.valor)).toEqual([500, 800, 1000]);
    expect(costoPor(15000, 3)).toBe(5000);
    expect(costoPor(0, 3)).toBeNull();
    expect(costoPor(15000, 0)).toBeNull();
  });
});

describe('fechas en Bogotá', () => {
  it('muestra día, fecha y hora local', () => {
    // 29 nov 2026 00:30 UTC = sábado 28 nov, 7:30 p. m. en Bogotá
    expect(fechaPublicacion('2026-11-29T00:30:00.000Z')).toEqual({ dia: 'sábado', fecha: '28 nov 2026', hora: '7:30 p. m.' });
    expect(fechaPublicacion('2026-11-28T17:05:00.000Z').hora).toBe('12:05 p. m.');
  });

  it('convierte el formulario (hora de Bogotá) a UTC y de vuelta', () => {
    const iso = isoDesdeBogota('2026-11-28T19:30')!;
    expect(iso).toBe('2026-11-29T00:30:00.000Z');
    expect(bogotaDesdeIso(iso)).toBe('2026-11-28T19:30');
    expect(isoDesdeBogota('ayer')).toBeNull();
  });

  it('dice hace cuánto', () => {
    expect(haceCuanto(hace(0), AHORA)).toBe('hace un momento');
    expect(haceCuanto(hace(1), AHORA)).toBe('hace 1 día');
    expect(haceCuanto(hace(4), AHORA)).toBe('hace 4 días');
  });
});

-- ==============================================================
--  EL PORTÓN CAJICÁ — Publicaciones y conexiones (panel "Crecimiento")
--
--  Cómo usar: Supabase → SQL Editor → New query → pegar todo → Run.
--  Se puede correr más de una vez sin dañar nada.
--
--  Crea tablas NUEVAS. No borra ni cambia pedidos, eventos ni permisos
--  existentes. Necesita `is_admin()` (fix-admins-recursion.sql).
--
--  publicaciones          Cada publicación de Instagram, Facebook o TikTok,
--                         con su código de enlace propio (/p/<codigo>).
--  metricas_publicacion   Una fila por publicación y día: lo que dice la red.
--  conexiones             Estado de los conectores (Meta, Meta Ads, TikTok,
--                         TikTok Ads). La llave de acceso solo la lee el
--                         servidor: el panel ve el estado, nunca la llave.
--  red_de_publicacion()   Lo único que ve alguien sin sesión: la red de un
--                         código, para que /p/<codigo> sepa adónde etiquetar.
-- ==============================================================

-- ---------- publicaciones ----------
create table if not exists public.publicaciones (
  id            uuid primary key default gen_random_uuid(),
  red           text not null check (red in ('instagram', 'facebook', 'tiktok')),
  tipo          text not null default 'publicacion'
                check (tipo in ('reel', 'foto', 'carrusel', 'historia', 'video', 'publicacion')),
  -- Misma forma que limpiarEtiqueta() de src/lib/rastreo.ts: así el código
  -- viaja intacto como utm_content y se puede unir con el pedido.
  codigo        text not null unique check (codigo ~ '^[a-z0-9._-]{2,40}$'),
  titulo        text not null default '' check (char_length(titulo) <= 120),
  texto         text not null default '' check (char_length(texto) <= 5000),
  url           text check (url is null or url ~ '^https://'),
  miniatura     text check (miniatura is null or miniatura ~ '^https://'),
  publicada_en  timestamptz not null,
  pautada       boolean not null default false,
  anuncio_id    text,                    -- id del anuncio en Meta/TikTok Ads (fase 3)
  id_externo    text,                    -- id en la red, cuando llega por un conector
  origen_dato   text not null default 'manual' check (origen_dato in ('manual', 'meta', 'tiktok')),
  creado_en     timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  unique (red, id_externo)
);

create index if not exists publicaciones_publicada_en on public.publicaciones (publicada_en desc);

-- ---------- métricas por día ----------
create table if not exists public.metricas_publicacion (
  publicacion_id   uuid not null references public.publicaciones (id) on delete cascade,
  fecha            date not null,
  alcance          integer check (alcance >= 0),
  vistas           integer check (vistas >= 0),
  likes            integer check (likes >= 0),
  comentarios      integer check (comentarios >= 0),
  compartidos      integer check (compartidos >= 0),
  guardados        integer check (guardados >= 0),
  visitas_perfil   integer check (visitas_perfil >= 0),
  seguidores       integer check (seguidores >= 0),
  reproduccion_s   numeric(8, 2) check (reproduccion_s >= 0),   -- tiempo promedio de reproducción
  impresiones      integer check (impresiones >= 0),            -- pauta
  clics            integer check (clics >= 0),                  -- pauta
  gasto            numeric(12, 2) check (gasto >= 0),           -- pauta, en pesos
  origen_dato      text not null default 'manual' check (origen_dato in ('manual', 'meta', 'tiktok')),
  actualizado_en   timestamptz not null default now(),
  primary key (publicacion_id, fecha)
);

-- ---------- conexiones ----------
create table if not exists public.conexiones (
  servicio        text primary key check (servicio in ('meta', 'meta_ads', 'tiktok', 'tiktok_ads')),
  estado          text not null default 'sin_conectar'
                  check (estado in ('sin_conectar', 'conectado', 'reconectar', 'error')),
  cuenta_nombre   text,
  cuenta_id       text,
  llave_cifrada   text,                  -- AES-GCM con una clave de Vercel; solo el servidor
  vence_en        timestamptz,
  ultima_sync     timestamptz,
  detalle         text,                  -- último error legible
  actualizado_en  timestamptz not null default now()
);

insert into public.conexiones (servicio) values ('meta'), ('meta_ads'), ('tiktok'), ('tiktok_ads')
on conflict (servicio) do nothing;

-- ---------- permisos ----------
alter table public.publicaciones        enable row level security;
alter table public.metricas_publicacion enable row level security;
alter table public.conexiones           enable row level security;

revoke all on public.publicaciones, public.metricas_publicacion, public.conexiones from anon;

drop policy if exists "admin lee publicaciones" on public.publicaciones;
create policy "admin lee publicaciones" on public.publicaciones for select to authenticated
  using ( public.is_admin(auth.jwt() ->> 'email') );
drop policy if exists "admin crea publicaciones" on public.publicaciones;
create policy "admin crea publicaciones" on public.publicaciones for insert to authenticated
  with check ( public.is_admin(auth.jwt() ->> 'email') );
drop policy if exists "admin edita publicaciones" on public.publicaciones;
create policy "admin edita publicaciones" on public.publicaciones for update to authenticated
  using ( public.is_admin(auth.jwt() ->> 'email') ) with check ( public.is_admin(auth.jwt() ->> 'email') );
drop policy if exists "admin borra publicaciones" on public.publicaciones;
create policy "admin borra publicaciones" on public.publicaciones for delete to authenticated
  using ( public.is_admin(auth.jwt() ->> 'email') );

drop policy if exists "admin lee metricas" on public.metricas_publicacion;
create policy "admin lee metricas" on public.metricas_publicacion for select to authenticated
  using ( public.is_admin(auth.jwt() ->> 'email') );
drop policy if exists "admin crea metricas" on public.metricas_publicacion;
create policy "admin crea metricas" on public.metricas_publicacion for insert to authenticated
  with check ( public.is_admin(auth.jwt() ->> 'email') );
drop policy if exists "admin edita metricas" on public.metricas_publicacion;
create policy "admin edita metricas" on public.metricas_publicacion for update to authenticated
  using ( public.is_admin(auth.jwt() ->> 'email') ) with check ( public.is_admin(auth.jwt() ->> 'email') );
drop policy if exists "admin borra metricas" on public.metricas_publicacion;
create policy "admin borra metricas" on public.metricas_publicacion for delete to authenticated
  using ( public.is_admin(auth.jwt() ->> 'email') );

-- Conexiones: el panel solo LEE, y sin la columna de la llave. Escribe el servidor.
revoke all on public.conexiones from authenticated;
grant select (servicio, estado, cuenta_nombre, cuenta_id, vence_en, ultima_sync, detalle, actualizado_en)
  on public.conexiones to authenticated;
drop policy if exists "admin ve conexiones" on public.conexiones;
create policy "admin ve conexiones" on public.conexiones for select to authenticated
  using ( public.is_admin(auth.jwt() ->> 'email') );

-- ---------- lo único público: la red de un código ----------
create or replace function public.red_de_publicacion(p_codigo text)
returns text
language sql
security definer
set search_path = public
stable
as $$
  select red from public.publicaciones where codigo = lower(p_codigo) limit 1;
$$;

revoke all on function public.red_de_publicacion(text) from public;
grant execute on function public.red_de_publicacion(text) to anon, authenticated;

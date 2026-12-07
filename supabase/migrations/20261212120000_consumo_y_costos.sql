-- =============================================================================
-- Consumo y costos del CRM (pedido el 07/12/2026)
-- =============================================================================
--
-- Cuánto se gasta en las herramientas que sostienen el CRM —Netlify, Supabase,
-- n8n y la inteligencia artificial— y cuándo conviene subir de plan. Cada marca
-- lo ve en su propio CRM y SOLO los administradores: todas las tablas tienen
-- RLS con `es_admin()` y la función de Supabase lo exige también.
--
-- Cuatro piezas:
--
--   consumo_herramientas  El plan de cada herramienta, su precio y sus límites.
--                         Lo editan los administradores desde el módulo.
--   consumo_ia            Un renglón por cada llamada a la IA, con sus tokens.
--                         Lo escribe n8n por `POST /api/v1/consumo-ia`.
--   consumo_precios_ia    Cuánto cuesta cada modelo por millón de tokens.
--   consumo_medidas       Lo medido cada día (Netlify, n8n, Supabase), para
--                         ver la tendencia y proyectar el fin de mes.
--
-- Idempotente: se puede correr dos veces.

create table if not exists public.consumo_herramientas (
  clave            text primary key,
  nombre           text not null,
  plan             text,
  precio_mensual   numeric(10,2) not null default 0,
  -- Día del mes en que empieza el ciclo de facturación: la proyección se hace
  -- contra ese ciclo y no contra el mes calendario.
  ciclo_dia        int not null default 1 check (ciclo_dia between 1 and 28),
  -- { "metrica": límite } en la misma unidad que `consumo_medidas.valor`.
  limites          jsonb not null default '{}'::jsonb,
  siguiente_plan   text,
  siguiente_precio numeric(10,2),
  notas            text,
  orden            int not null default 0,
  actualizado_en   timestamptz not null default now(),
  actualizado_por  uuid
);

create table if not exists public.consumo_ia (
  id              bigint generated always as identity primary key,
  en              timestamptz not null default now(),
  flujo           text,
  modelo          text not null,
  tokens_entrada  bigint not null default 0 check (tokens_entrada >= 0),
  tokens_salida   bigint not null default 0 check (tokens_salida >= 0),
  -- Si n8n ya sabe cuánto costó, manda; si no, se calcula con los precios.
  costo_usd       numeric(14,6),
  conversacion_id bigint,
  fuente          text
);
create index if not exists consumo_ia_en_idx on public.consumo_ia (en);

create table if not exists public.consumo_precios_ia (
  modelo             text primary key,
  entrada_por_millon numeric(10,4) not null,
  salida_por_millon  numeric(10,4) not null,
  actualizado_en     timestamptz not null default now()
);

create table if not exists public.consumo_medidas (
  dia         date not null,
  herramienta text not null,
  metrica     text not null,
  valor       numeric not null,
  medido_en   timestamptz not null default now(),
  primary key (dia, herramienta, metrica)
);

-- ------------------------------------------------------------------ RLS
alter table public.consumo_herramientas enable row level security;
alter table public.consumo_ia           enable row level security;
alter table public.consumo_precios_ia   enable row level security;
alter table public.consumo_medidas      enable row level security;

do $$
declare t text;
begin
  foreach t in array array['consumo_herramientas','consumo_ia','consumo_precios_ia','consumo_medidas'] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.es_admin()) with check (public.es_admin())',
      t || '_admin', t);
  end loop;
end $$;

-- ------------------------------------------------- lo que mide Supabase solo
--
-- Tamaño de la base, archivos guardados y usuarios activos. La transferencia
-- (egress) no se ve desde adentro de la base: queda para cargarla a mano si
-- hace falta.
create or replace function public.consumo_supabase()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  a_bytes bigint := 0;
  a_cuantos bigint := 0;
  activos bigint := 0;
begin
  if not public.es_admin() then
    raise exception 'Sólo los administradores ven el consumo.' using errcode = '42501';
  end if;

  -- Por texto: una base sin el esquema de archivos (el banco de pruebas) no
  -- tiene que romper la función entera.
  if to_regclass('storage.objects') is not null then
    if exists (select 1 from information_schema.columns
               where table_schema = 'storage' and table_name = 'objects' and column_name = 'metadata') then
      execute 'select coalesce(sum(coalesce((metadata->>''size'')::bigint, 0)), 0), count(*) from storage.objects'
        into a_bytes, a_cuantos;
    else
      execute 'select 0::bigint, count(*) from storage.objects' into a_bytes, a_cuantos;
    end if;
  end if;

  -- Ídem con la última entrada de cada usuario.
  if exists (select 1 from information_schema.columns
             where table_schema = 'auth' and table_name = 'users' and column_name = 'last_sign_in_at') then
    execute 'select count(*) from auth.users where last_sign_in_at > now() - interval ''30 days''' into activos;
  end if;

  return json_build_object(
    'base_bytes',        pg_database_size(current_database()),
    'archivos_bytes',    a_bytes,
    'archivos',          a_cuantos,
    'usuarios_activos',  activos,
    'usuarios',          (select count(*) from auth.users),
    'mensajes_mes',      (select count(*) from public.mensajes m where m.creado_en >= date_trunc('month', now())),
    'mensajes',          (select count(*) from public.mensajes),
    'conversaciones',    (select count(*) from public.conversaciones),
    'oportunidades',     (select count(*) from public.oportunidades)
  );
end;
$$;

revoke all on function public.consumo_supabase() from public, anon;
grant execute on function public.consumo_supabase() to authenticated;

-- --------------------------------------------------------- valores de partida
--
-- Son una referencia para que el módulo arranque con algo: los administradores
-- los corrigen desde la pantalla con lo que diga la facturación de cada una.
insert into public.consumo_herramientas
  (clave, nombre, plan, precio_mensual, limites, siguiente_plan, siguiente_precio, notas, orden)
values
  ('supabase', 'Supabase', 'Pro', 25,
   '{"base_gb": 8, "archivos_gb": 100, "usuarios_activos": 100000, "transferencia_gb": 250}',
   'Team', 599,
   'El plan es de la organización: los límites se comparten entre LAC y HC. Más el cómputo de cada proyecto.', 1),
  ('netlify', 'Netlify', 'Pro', 19,
   '{"ancho_de_banda_gb": 1000, "minutos_build": 25000}',
   'Business', 99,
   'El equipo es compartido por los tres sitios (LAC, HC y peñagroup). Confirmar precio y límites en Netlify → Billing.', 2),
  ('n8n', 'n8n', null, 0,
   '{}',
   null, null,
   'Cargar el plan, el precio y el límite de ejecuciones (ejecuciones_mes). Compartido entre las dos marcas.', 3),
  ('ia', 'Inteligencia artificial', 'Por uso', 0,
   '{}',
   null, null,
   'Se cobra por tokens. Poner un presupuesto mensual en dólares (presupuesto_usd) para que el módulo avise.', 4)
on conflict (clave) do nothing;

insert into public.consumo_precios_ia (modelo, entrada_por_millon, salida_por_millon) values
  ('gpt-4o-mini',  0.15, 0.60),
  ('gpt-4.1-mini', 0.40, 1.60),
  ('gpt-4o',       2.50, 10.00)
on conflict (modelo) do nothing;

-- ------------------------------------------------ resumen de la IA, ya sumado
--
-- La pantalla necesita totales por día, por modelo y por flujo. Traer cada
-- llamada serían miles de filas al mes; esto las suma en la base.
create or replace function public.consumo_ia_resumen(p_desde date, p_hasta date)
returns table (dia date, modelo text, flujo text, llamadas bigint, tokens_entrada bigint, tokens_salida bigint, costo_usd numeric, con_costo bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.es_admin() then
    raise exception 'Sólo los administradores ven el consumo.' using errcode = '42501';
  end if;
  return query
    select (c.en at time zone 'America/El_Salvador')::date, c.modelo, coalesce(c.flujo, '—'),
           count(*), sum(c.tokens_entrada)::bigint, sum(c.tokens_salida)::bigint,
           sum(c.costo_usd), count(c.costo_usd)
    from public.consumo_ia c
    where (c.en at time zone 'America/El_Salvador')::date between p_desde and p_hasta
    group by 1, 2, 3
    order by 1;
end;
$$;

revoke all on function public.consumo_ia_resumen(date, date) from public, anon;
grant execute on function public.consumo_ia_resumen(date, date) to authenticated;

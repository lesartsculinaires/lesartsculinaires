-- =============================================================================
-- «Solicitudes ocultas» de Instagram (17/12/2026)
-- =============================================================================
--
-- Pedido: que en la sección de Instagram del Inbox, como en la app, estén
-- «Principal» (las activas), «Solicitudes», «General» (todo Instagram junto)
-- y «Solicitudes ocultas», para no perder ningún cliente.
--
-- Las ocultas son las que Instagram filtra como posible spam. Meta no avisa al
-- CRM cuando un mensaje cae ahí: el CRM se las pide a Meta (la lista de
-- conversaciones de la carpeta de spam) y las guarda con esta marca. Siguen
-- siendo solicitudes (`solicitud = true`), así que quedan fuera de las
-- pestañas de trabajo hasta que alguien las acepta o les contesta.

alter table public.conversaciones
  add column if not exists solicitud_oculta boolean not null default false;

comment on column public.conversaciones.solicitud_oculta is
  'Solicitud oculta de Instagram: el chat estaba en la carpeta de spam de Meta. Sale al aceptar o al contestar.';

-- Cada vez que el CRM le pregunta a Meta por las ocultas: cuándo, qué contestó
-- y cuántas trajo. Sirve para no preguntar en cada carga y para saber, sin
-- adivinar, si Meta las entrega.
create table if not exists public.revision_ocultas (
  id          bigserial primary key,
  revisado_en timestamptz not null default now(),
  ok          boolean not null,
  encontradas integer not null default 0,
  nuevas      integer not null default 0,
  error       text
);

alter table public.revision_ocultas enable row level security;

drop policy if exists revision_ocultas_leer on public.revision_ocultas;
create policy revision_ocultas_leer on public.revision_ocultas
  for select to authenticated using (true);

grant select on public.revision_ocultas to authenticated;

-- Contestar acepta la solicitud, también la oculta. Es la misma función del
-- 14/12 con la marca nueva en el update.
create or replace function public.solicitud_de_mensaje_trg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_canal     text;
  v_cliente   bigint;
  v_solicitud boolean;
begin
  select c.canal, c.cliente_id, c.solicitud into v_canal, v_cliente, v_solicitud
    from public.conversaciones c where c.id = new.conversacion_id;
  if v_canal is null or v_canal not in ('instagram', 'messenger') then
    return null;
  end if;

  if new.direccion = 'saliente' then
    if v_solicitud and not coalesce(new.privado, false) then
      update public.conversaciones
         set solicitud = false, solicitud_oculta = false
       where id = new.conversacion_id;
    end if;
    return null;
  end if;

  if new.direccion <> 'entrante' or v_solicitud then
    return null;
  end if;

  if exists (select 1 from public.mensajes x where x.conversacion_id = new.conversacion_id and x.id <> new.id) then
    return null;
  end if;

  if coalesce(new.origen->>'red', '') = 'anuncio' then
    return null;
  end if;

  if v_cliente is not null and (
       exists (select 1 from public.conversaciones o where o.cliente_id = v_cliente and o.id <> new.conversacion_id)
       or exists (select 1 from public.oportunidades op where op.cliente_id = v_cliente and op.created_at < now() - interval '1 minute')) then
    return null;
  end if;

  update public.conversaciones set solicitud = true where id = new.conversacion_id;
  return null;
exception when others then
  raise warning 'solicitud_de_mensaje_trg: %', sqlerrm;
  return null;
end $$;

-- =============================================================================
-- Mathieu, el agente IA, con ficha de asesor (pedido el 10/12/2026)
-- =============================================================================
--
-- Lo que se pidió:
--   · que el reparto de leads nuevos sea para el agente y no para Alexandra;
--     lo que el agente no atiende sigue siendo de ella;
--   · una ficha para el agente, como la de un asesor, con su Pipeline en orden;
--   · sus métricas en el Dashboard y en el Tablero Comercial, y los cierres
--     separados en «agente + asesora» y «solo el agente».
--
-- Cómo queda:
--
--   Ficha           `vendedores` con `es_agente = true`. No tiene cuenta: nadie
--                   entra al CRM como el agente. Sale en el Pipeline, en los
--                   filtros por vendedor y en el Tablero como uno más.
--
--   Reparto         Lead nuevo de un chat que el agente ya está atendiendo → la
--                   ficha del agente (lo decide `abrirLeadSiEsNuevo`). Si el
--                   agente empieza a atender un chat cuyo lead ya existía, está
--                   en Prospectos o Primer contacto y ninguna persona escribió
--                   en los últimos 7 días, el lead pasa al agente (trigger acá).
--                   Todo lo demás sigue el sorteo de siempre: Alexandra.
--
--   Traspaso        Cuando el agente deja de atender un chat (respondió una
--                   asesora, se lo pasaron a «Mi respuesta», terminó su horario,
--                   #agente off) y el lead sigue abierto, el lead pasa a quien
--                   respondió; si no se sabe quién, al reparto (Alexandra). El
--                   chat lo sigue solo (`chat_sigue_al_lead`).
--
--   Pipeline        Con sus propios leads, el agente los mueve: primer mensaje
--                   → «Primer contacto»; cuando da un precio → «Propuesta». A
--                   «Pago» ya los pasa él al cerrar (`agente_cierre_comercial`).
--
--   Cierres         Ganado en el periodo (como el Tablero: estado Ganado y
--                   fecha de cierre) en el que el agente escribió:
--                     solo el agente     ninguna persona escribió en el chat;
--                     agente + asesora   alguna persona también escribió.
--                   Los masivos no cuentan como «escribió una persona».
--
-- La regla grande del agente (`agente_mensajes_trg`) vive en la base y la
-- reescriben otras migraciones (v10, v11, v12 del 10/12). Por eso nada de esto
-- la toca: son triggers aparte que no se pisan con ella.
--
-- También se rehace acá, con triggers aparte, lo del botón de modos
-- (20261214120000): la v10 reescribió la regla y se llevó esos cambios.

-- -----------------------------------------------------------------------------
-- 0. El botón de modos, sin tocar la regla del agente
-- -----------------------------------------------------------------------------
--
-- «Mi respuesta» y «Sugerencias»: el agente no se prende solo. La regla pone
-- `agente_activo = true`; acá se deja como estaba. Sin eso el agente no
-- contesta: `agente_turno_base` y `agente_responder` miran esa columna.
--
-- Y cuando una persona responde en un chat que estaba en «Agente de IA», el
-- modo elegido se borra (vuelve a mandar la regla automática), como pasaba
-- con el cambio original.
create or replace function public.agente_modo_guardia_trg()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.agente_activo and not coalesce(old.agente_activo, false)
     and new.agente_modo in ('manual', 'sugerencias')
     and coalesce(new.agente_motivo, '') ~* '^(auto|prueba):' then
    new.agente_activo      := false;
    new.agente_motivo      := old.agente_motivo;
    new.agente_cambiado_en := old.agente_cambiado_en;
  end if;

  if not new.agente_activo and coalesce(old.agente_activo, false)
     and new.agente_modo = 'agente'
     and coalesce(new.agente_motivo, '') = 'un asesor respondió a mano' then
    new.agente_modo := null;
  end if;

  return new;
end $$;

drop trigger if exists trg_agente_modo_guardia on public.conversaciones;
create trigger trg_agente_modo_guardia
  before update of agente_activo on public.conversaciones
  for each row execute function public.agente_modo_guardia_trg();

-- «Sugerencias»: el aviso a n8n con `modo = 'sugerencias'`. Apagado hasta que
-- n8n lo sepa leer (`agente_config.sugerencias_n8n = 'on'`).
create or replace function public.agente_sugerencias_trg()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_modo text;
  v_canal text;
  v_url text;
begin
  if new.direccion <> 'entrante' or coalesce(new.privado, false)
     or new.tipo in ('reaction', 'system', 'unsupported', 'llamada') then
    return null;
  end if;

  select c.agente_modo, c.canal into v_modo, v_canal
    from public.conversaciones c where c.id = new.conversacion_id;
  if v_modo is distinct from 'sugerencias' then
    return null;
  end if;

  if to_regclass('public.agente_config') is null then
    return null;
  end if;
  if coalesce((select g.valor from public.agente_config g where g.clave = 'sugerencias_n8n'), 'off') <> 'on' then
    return null;
  end if;
  select g.valor into v_url from public.agente_config g where g.clave = 'n8n_webhook_url';
  if coalesce(v_url, '') = '' then
    return null;
  end if;

  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('mensaje_id', new.id, 'conversacion_id', new.conversacion_id,
                               'canal', v_canal, 'tipo', new.tipo, 'modo', 'sugerencias'),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 5000);
  return null;
exception when others then
  raise warning 'agente_sugerencias_trg: %', sqlerrm;
  return null;
end $$;

drop trigger if exists trg_agente_sugerencias on public.mensajes;
create trigger trg_agente_sugerencias
  after insert on public.mensajes
  for each row when (new.direccion = 'entrante')
  execute function public.agente_sugerencias_trg();

-- -----------------------------------------------------------------------------
-- 1. La ficha
-- -----------------------------------------------------------------------------
alter table public.vendedores
  add column if not exists es_agente boolean not null default false;

comment on column public.vendedores.es_agente is
  'La ficha del agente IA (Mathieu). No tiene cuenta; recibe los leads de los chats que atiende.';

-- Sólo donde hay agente (LAC). En HC no existe `agente_config` y no se crea.
do $$
begin
  if to_regclass('public.agente_config') is not null
     and not exists (select 1 from public.vendedores where es_agente) then
    insert into public.vendedores (nombre, activo, es_agente)
    values ('Mathieu (Agente IA)', true, true);
  end if;
end $$;

create or replace function public.agente_vendedor_id()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select v.id from public.vendedores v where v.es_agente and v.activo order by v.id limit 1;
$$;

revoke execute on function public.agente_vendedor_id() from public, anon;
grant  execute on function public.agente_vendedor_id() to authenticated, service_role;

-- Una persona (no el agente, no un masivo) escribió en algún chat del cliente
-- desde `p_desde`. En Messenger e Instagram, lo que se escribe en la bandeja de
-- Meta llega sin usuario pero también es una persona.
create or replace function public.agente_escribio_una_persona(p_cliente bigint, p_desde timestamptz, p_hasta timestamptz default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.conversaciones c
      join public.mensajes m on m.conversacion_id = c.id
     where c.cliente_id = p_cliente
       and m.direccion = 'saliente'
       and not coalesce(m.privado, false)
       and m.creado_en >= p_desde
       and (p_hasta is null or m.creado_en < p_hasta)
       and coalesce(m.origen->>'agente_ia', 'false') <> 'true'
       and (m.enviado_por is not null or c.canal in ('messenger', 'instagram'))
       and (m.wa_id is null or not exists (select 1 from public.envio_destinatarios d where d.wa_id = m.wa_id))
  );
$$;

revoke execute on function public.agente_escribio_una_persona(bigint, timestamptz, timestamptz) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. Registro de lo que el agente recibe y lo que pasa a una persona
-- -----------------------------------------------------------------------------
create table if not exists public.agente_asignaciones (
  id             bigint generated always as identity primary key,
  oportunidad_id bigint not null references public.oportunidades(id) on delete cascade,
  accion         text not null check (accion in ('asignado', 'traspaso')),
  -- En un traspaso: a quién pasó.
  vendedor_id    bigint references public.vendedores(id) on delete set null,
  creado_en      timestamptz not null default now()
);
create index if not exists agente_asignaciones_fecha_idx on public.agente_asignaciones (creado_en);

-- Se lee sólo por las funciones de abajo.
alter table public.agente_asignaciones enable row level security;

create or replace function public.agente_asignaciones_trg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ag bigint := public.agente_vendedor_id();
begin
  if v_ag is null then
    return null;
  end if;
  if new.vendedor_id = v_ag and (tg_op = 'INSERT' or old.vendedor_id is distinct from v_ag) then
    insert into public.agente_asignaciones (oportunidad_id, accion) values (new.id, 'asignado');
  elsif tg_op = 'UPDATE' and old.vendedor_id = v_ag and new.vendedor_id is distinct from v_ag then
    insert into public.agente_asignaciones (oportunidad_id, accion, vendedor_id) values (new.id, 'traspaso', new.vendedor_id);
  end if;
  return null;
exception when others then
  raise warning 'agente_asignaciones_trg: %', sqlerrm;
  return null;
end $$;

drop trigger if exists trg_agente_asignaciones on public.oportunidades;
create trigger trg_agente_asignaciones
  after insert or update of vendedor_id on public.oportunidades
  for each row execute function public.agente_asignaciones_trg();

-- -----------------------------------------------------------------------------
-- 3. El lead sigue a quien atiende el chat
-- -----------------------------------------------------------------------------
create or replace function public.agente_reparto_trg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ag      bigint;
  v_op      bigint;
  v_dueno   bigint;
  v_etapa   text;
  v_estado  text;
  v_cierre  date;
  v_humano  bigint;
begin
  if new.cliente_id is null or new.agente_activo is not distinct from old.agente_activo then
    return null;
  end if;
  v_ag := public.agente_vendedor_id();
  if v_ag is null then
    return null;
  end if;

  select o.id, o.vendedor_id, e.nombre, es.nombre, o.fecha_cierre
    into v_op, v_dueno, v_etapa, v_estado, v_cierre
    from public.oportunidades o
    left join public.etapas  e  on e.id  = o.etapa_id
    left join public.estados es on es.id = o.estado_id
   where o.cliente_id = new.cliente_id
   order by o.id desc
   limit 1;

  if v_op is null or v_cierre is not null
     or coalesce(v_estado, 'activo') !~* '^activo'
     or coalesce(v_etapa, '') ~* '^(ganad|perdid)' then
    return null;
  end if;

  if new.agente_activo then
    -- Empieza a atender: toma el lead si es nuevo y nadie lo está trabajando.
    if v_dueno is distinct from v_ag
       and (v_etapa is null or v_etapa ~* '^(prospectos|primer contacto)$')
       and (v_dueno is null or v_dueno in (select r.id from public.vendedores_para_reparto() r))
       and not public.agente_escribio_una_persona(new.cliente_id, now() - interval '7 days') then
      update public.oportunidades set vendedor_id = v_ag where id = v_op;
    end if;
    return null;
  end if;

  -- Deja de atender: el lead abierto pasa a una persona.
  if v_dueno is distinct from v_ag then
    return null;
  end if;

  -- Quien acaba de responder en este chat...
  select v.id into v_humano
    from public.mensajes m
    join public.vendedores v on v.usuario_id = m.enviado_por
   where m.conversacion_id = new.id
     and m.direccion = 'saliente'
     and m.enviado_por is not null
     and m.creado_en > now() - interval '10 minutes'
     and v.activo and not v.academico and not v.es_agente
   order by m.creado_en desc
   limit 1;

  -- ...o quien cambió el modo desde el CRM...
  if v_humano is null then
    select v.id into v_humano
      from public.vendedores v
     where v.id = public.mi_vendedor_id()
       and v.activo and not v.academico and not v.es_agente;
  end if;

  -- ...o el reparto de siempre.
  if v_humano is null then
    select r.id into v_humano from public.vendedores_para_reparto() r order by random() limit 1;
  end if;

  if v_humano is not null then
    update public.oportunidades set vendedor_id = v_humano where id = v_op;
  end if;
  return null;
exception when others then
  -- Nunca frenar al agente por esto.
  raise warning 'agente_reparto_trg: %', sqlerrm;
  return null;
end $$;

drop trigger if exists trg_agente_reparto on public.conversaciones;
create trigger trg_agente_reparto
  after update of agente_activo on public.conversaciones
  for each row execute function public.agente_reparto_trg();

-- -----------------------------------------------------------------------------
-- 4. El agente ordena su Pipeline
-- -----------------------------------------------------------------------------
create or replace function public.agente_pipeline_trg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ag    bigint;
  v_op    bigint;
  v_etapa text;
  v_nueva bigint;
begin
  if coalesce(new.privado, false) or coalesce(new.origen->>'agente_ia', 'false') <> 'true' then
    return null;
  end if;
  v_ag := public.agente_vendedor_id();
  if v_ag is null then
    return null;
  end if;

  select o.id, e.nombre into v_op, v_etapa
    from public.conversaciones c
    join public.oportunidades o on o.cliente_id = c.cliente_id
    left join public.etapas  e  on e.id  = o.etapa_id
    left join public.estados es on es.id = o.estado_id
   where c.id = new.conversacion_id
     and o.vendedor_id = v_ag
     and o.fecha_cierre is null
     and coalesce(es.nombre, 'activo') ~* '^activo'
   order by o.id desc
   limit 1;
  if v_op is null then
    return null;
  end if;

  if coalesce(new.texto, '') ~ '\$\s?[0-9]' and (v_etapa is null or v_etapa ~* '^(prospectos|primer contacto)$') then
    select id into v_nueva from public.etapas where nombre ~* '^propuesta$' order by orden limit 1;
  elsif v_etapa is null or v_etapa ~* '^prospectos$' then
    select id into v_nueva from public.etapas where nombre ~* '^primer contacto$' order by orden limit 1;
  end if;

  if v_nueva is not null then
    update public.oportunidades set etapa_id = v_nueva where id = v_op;
  end if;
  return null;
exception when others then
  raise warning 'agente_pipeline_trg: %', sqlerrm;
  return null;
end $$;

drop trigger if exists trg_agente_pipeline on public.mensajes;
create trigger trg_agente_pipeline
  after insert on public.mensajes
  for each row when (new.direccion = 'saliente' and new.enviado_por is null)
  execute function public.agente_pipeline_trg();

-- -----------------------------------------------------------------------------
-- 5. Las métricas
-- -----------------------------------------------------------------------------
-- Quién las ve: el Tablero (Dirección) y quienes entrenan al agente o son
-- administradores (el panel de Mathieu en el Dashboard).
create or replace function public.agente_puede_ver_metricas()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.es_admin() or public.puede('tablero', 'ver') then
    return true;
  end if;
  if to_regprocedure('public.puede_entrenar_agente()') is not null then
    return coalesce((select public.puede_entrenar_agente()), false);
  end if;
  return false;
exception when others then
  return false;
end $$;

revoke execute on function public.agente_puede_ver_metricas() from public, anon;
grant  execute on function public.agente_puede_ver_metricas() to authenticated;

-- Las ventas cerradas del periodo en las que trabajó el agente, una por fila.
create or replace function public.agente_cierres(p_desde date, p_hasta date)
returns table (
  oportunidad_id bigint,
  codigo         text,
  cliente        text,
  programa       text,
  fecha_cierre   date,
  monto          numeric,
  vendedor       text,
  tipo           text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.agente_puede_ver_metricas() then
    return;
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 450 then
    raise exception 'Rango de fechas no válido.' using errcode = '22023';
  end if;

  return query
  with ganados as (
    select o.id, o.codigo, o.cliente_id, o.fecha_cierre, o.vendedor_id, o.producto_id,
           coalesce(o.venta_cerrada, o.valor_oportunidad, 0) monto,
           ((o.fecha_cierre + 1)::timestamp at time zone 'America/El_Salvador') hasta,
           ((o.fecha_cierre - 120)::timestamp at time zone 'America/El_Salvador') desde
      from public.oportunidades o
      join public.estados es on es.id = o.estado_id
     where es.nombre ilike 'ganad%'
       and o.fecha_cierre between p_desde and p_hasta
  )
  select g.id, g.codigo::text, cl.nombre::text, p.nombre::text, g.fecha_cierre, g.monto, v.nombre::text,
         case when public.agente_escribio_una_persona(g.cliente_id, g.desde, g.hasta)
              then 'agente_asesor' else 'solo_agente' end
    from ganados g
    left join public.clientes   cl on cl.id = g.cliente_id
    left join public.productos  p  on p.id  = g.producto_id
    left join public.vendedores v  on v.id  = g.vendedor_id
   where exists (
           select 1
             from public.conversaciones c
             join public.mensajes m on m.conversacion_id = c.id
            where c.cliente_id = g.cliente_id
              and m.direccion = 'saliente'
              and not coalesce(m.privado, false)
              and coalesce(m.origen->>'agente_ia', 'false') = 'true'
              and m.creado_en >= g.desde and m.creado_en < g.hasta)
   order by g.fecha_cierre desc, g.id desc;
end $$;

revoke execute on function public.agente_cierres(date, date) from public, anon;
grant  execute on function public.agente_cierres(date, date) to authenticated;

-- El resumen del periodo: lo que recibió, lo que pasó a una persona, cómo está
-- su Pipeline hoy y los cierres de las dos clases.
create or replace function public.agente_resumen_comercial(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ag  bigint := public.agente_vendedor_id();
  v_a   timestamptz := (p_desde::timestamp at time zone 'America/El_Salvador');
  v_b   timestamptz := ((p_hasta + 1)::timestamp at time zone 'America/El_Salvador');
  v_res jsonb;
begin
  if v_ag is null or not public.agente_puede_ver_metricas() then
    return null;
  end if;

  with cierres as (select * from public.agente_cierres(p_desde, p_hasta)),
  todos as (
    select count(*) n, coalesce(sum(coalesce(o.venta_cerrada, o.valor_oportunidad, 0)), 0) monto
      from public.oportunidades o join public.estados es on es.id = o.estado_id
     where es.nombre ilike 'ganad%' and o.fecha_cierre between p_desde and p_hasta),
  pipe as (
    select e.nombre etapa, e.orden, count(*) n
      from public.oportunidades o
      left join public.etapas  e  on e.id  = o.etapa_id
      left join public.estados es on es.id = o.estado_id
     where o.vendedor_id = v_ag
       and o.fecha_cierre is null
       and coalesce(es.nombre, 'activo') ~* '^activo'
     group by 1, 2)
  select jsonb_build_object(
    'vendedor_id', v_ag,
    'nombre', (select nombre from public.vendedores where id = v_ag),
    'desde', p_desde,
    'hasta', p_hasta,
    'asignados', (select count(distinct a.oportunidad_id) from public.agente_asignaciones a
                   where a.accion = 'asignado' and a.creado_en >= v_a and a.creado_en < v_b),
    'traspasados', (select count(distinct a.oportunidad_id) from public.agente_asignaciones a
                     where a.accion = 'traspaso' and a.creado_en >= v_a and a.creado_en < v_b),
    'pipeline', coalesce((select jsonb_agg(jsonb_build_object('etapa', coalesce(etapa, 'Sin etapa'), 'n', n) order by orden nulls first) from pipe), '[]'::jsonb),
    'solo_agente', jsonb_build_object(
        'n', (select count(*) from cierres where tipo = 'solo_agente'),
        'monto', (select coalesce(sum(monto), 0) from cierres where tipo = 'solo_agente')),
    'agente_asesor', jsonb_build_object(
        'n', (select count(*) from cierres where tipo = 'agente_asesor'),
        'monto', (select coalesce(sum(monto), 0) from cierres where tipo = 'agente_asesor')),
    'total_cierres', jsonb_build_object('n', (select n from todos), 'monto', (select monto from todos))
  ) into v_res;

  return v_res;
end $$;

revoke execute on function public.agente_resumen_comercial(date, date) from public, anon;
grant  execute on function public.agente_resumen_comercial(date, date) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. La revisión del equipo no trata al agente como alguien de baja
-- -----------------------------------------------------------------------------
--
-- La ficha del agente no tiene cuenta a propósito. Sin esto, «Revisión del
-- equipo» lo marcaba «de baja con leads y chats» (y ofrecía traspasar su
-- cartera) y «ficha sin cuenta». Igual que en 20261119120000, salvo esas dos
-- condiciones.
create or replace function public.revision_del_equipo()
returns table (tipo text, vendedor_id bigint, nombre text, cantidad bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with es as (select public.es_admin() as admin),
  abiertas as (
    select o.id, o.vendedor_id, o.cliente_id, o.fecha_registro
      from public.oportunidades o
      left join public.estados s on s.id = o.estado_id
     where o.fecha_cierre is null and not coalesce(s.es_final, false)
  ),
  fichas as (
    select v.id, v.nombre, v.activo and (v.es_agente or coalesce(u.activo, false)) as trabaja, v.usuario_id, u.activo as cuenta_activa
      from public.vendedores v
      left join public.usuarios u on u.id = v.usuario_id
  )
  select * from (
    select 'baja_con_leads'::text, f.id, f.nombre, count(*)
      from fichas f join abiertas a on a.vendedor_id = f.id
     where not f.trabaja
     group by f.id, f.nombre
    union all
    select 'baja_con_chats', f.id, f.nombre, count(*)
      from fichas f join public.conversaciones c on c.vendedor_id = f.id
     where not f.trabaja and not coalesce(c.archivada, false)
     group by f.id, f.nombre
    union all
    select 'chat_de_otra', f.id, f.nombre, count(*)
      from public.conversaciones c
      join fichas f on f.id = c.vendedor_id
     where not coalesce(c.archivada, false)
       and c.cliente_id is not null
       and exists (
         select 1 from abiertas a
          where a.cliente_id = c.cliente_id
            and a.vendedor_id is not null
            and a.vendedor_id <> c.vendedor_id
       )
     group by f.id, f.nombre
    union all
    select 'cuenta_sin_ficha', null::bigint, coalesce(u.nombre, u.correo), 1::bigint
      from public.usuarios u
      join public.roles r on r.id = u.rol_id
     where u.activo and r.recibe_leads
       and not exists (
         select 1 from public.vendedores v where v.usuario_id = u.id and v.activo
       )
    union all
    select 'ficha_sin_cuenta', f.id, f.nombre, 1::bigint
      from public.vendedores v
      join fichas f on f.id = v.id
     where v.activo and not v.es_agente and (f.usuario_id is null or not coalesce(f.cuenta_activa, false))
  ) x
  where (select admin from es)
  order by 1, 4 desc;
$$;

revoke all on function public.revision_del_equipo() from public;
revoke all on function public.revision_del_equipo() from anon;
grant execute on function public.revision_del_equipo() to authenticated;

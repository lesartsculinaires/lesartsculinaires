-- =============================================================================
-- «Conocimientos de Mathieu»: lo que sabe el agente, visible y corregible desde
-- el CRM (11/12/2026, LAC)
-- =============================================================================
--
-- Las tablas y funciones de abajo las creó en producción el 11/12 quien
-- trabaja en el agente, sin migración. Se copian acá tal cual (con `if not
-- exists` y `create or replace` con el mismo cuerpo) para que el repositorio y
-- el banco de pruebas tengan lo mismo que producción.
--
--   agente_conocimiento            Lo que Mathieu sabe, por tema. n8n lee los
--                                  temas activos. El tema «Aprendido de las
--                                  asesoras (diario)» lo escribe el aprendizaje
--                                  diario (7:43 am) en bloques por fecha:
--                                  «[11/12/2026]» o «[11/12/2026 · aprobado]».
--   agente_aprendizaje_pendiente   Lo que el aprendizaje diario no se anima a
--                                  usar sin permiso (promociones, descuentos,
--                                  datos que no coinciden), con la razón.
--
-- Lo único que cambia respecto de producción: el permiso. Se pidió que lo usen
-- los administradores y los entrenadores del agente —los mismos que ven
-- «Entrenamiento Mathieu» (`puede_entrenar_agente`)—, y la función sólo miraba
-- el módulo «conocimientos» de los roles, que nadie tiene: Raquel y Alexandra
-- quedaban afuera. Se suma `puede_entrenar_agente()`; lo de los roles queda.

create table if not exists public.agente_conocimiento (
  id             bigint generated always as identity primary key,
  tema           text not null,
  contenido      text not null,
  activo         boolean not null default true,
  orden          smallint not null default 100,
  actualizado_en timestamptz not null default now(),
  editado_por    uuid
);
alter table public.agente_conocimiento enable row level security;

create table if not exists public.agente_aprendizaje_pendiente (
  id           bigint generated always as identity primary key,
  fecha        date not null default ((now() at time zone 'America/El_Salvador'))::date,
  tema         text not null,
  contenido    text not null,
  razon        text,
  estado       text not null default 'pendiente' check (estado in ('pendiente', 'aprobado', 'rechazado')),
  revisado_por uuid,
  revisado_en  timestamptz,
  creado_en    timestamptz not null default now()
);
alter table public.agente_aprendizaje_pendiente enable row level security;

-- Quién puede. Administradores, entrenadores del agente, o un rol con el
-- módulo «conocimientos».
create or replace function public.agente_puede_conocimientos(p_accion text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.es_admin() then
    return true;
  end if;
  if to_regprocedure('public.puede_entrenar_agente()') is not null then
    if coalesce((select public.puede_entrenar_agente()), false) then
      return true;
    end if;
  end if;
  return exists (
    select 1 from public.usuarios u
      join public.rol_permisos rp on rp.rol_id = u.rol_id and rp.modulo = 'conocimientos'
     where u.id = (select auth.uid()) and u.activo
       and case p_accion when 'ver' then rp.ver when 'crear' then rp.crear
                         when 'editar' then rp.editar when 'eliminar' then rp.eliminar else false end);
end $$;

create or replace function public.agente_conocimiento_listar()
returns table (id bigint, tema text, contenido text, activo boolean, orden smallint, actualizado_en timestamptz, aprendido_diario boolean)
language plpgsql
stable
security definer
set search_path = 'public'
as $function$
begin
  if not public.agente_puede_conocimientos('ver') then raise exception 'Sin permiso para ver los conocimientos de Mathieu.' using errcode = '42501'; end if;
  return query select k.id, k.tema, k.contenido, k.activo, k.orden, k.actualizado_en, k.tema = 'Aprendido de las asesoras (diario)'
    from public.agente_conocimiento k order by (k.tema = 'Aprendido de las asesoras (diario)') desc, k.orden, k.id;
end $function$;

create or replace function public.agente_conocimiento_guardar(p_id bigint, p_tema text, p_contenido text, p_activo boolean default true)
returns bigint
language plpgsql
security definer
set search_path = 'public'
as $function$
declare v_id bigint;
begin
  if not public.agente_puede_conocimientos('editar') then raise exception 'Sin permiso para editar los conocimientos de Mathieu.' using errcode = '42501'; end if;
  if coalesce(btrim(p_tema),'') = '' or coalesce(btrim(p_contenido),'') = '' then raise exception 'El tema y el contenido son obligatorios.'; end if;
  if p_id is null then
    insert into public.agente_conocimiento (tema, contenido, activo, editado_por) values (btrim(p_tema), p_contenido, coalesce(p_activo,true), auth.uid()) returning id into v_id;
  else
    update public.agente_conocimiento set tema = btrim(p_tema), contenido = p_contenido, activo = coalesce(p_activo, activo),
           actualizado_en = now(), editado_por = auth.uid() where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Conocimiento no encontrado.'; end if;
  end if;
  return v_id;
end $function$;

create or replace function public.agente_aprendizaje_pendientes(p_estado text default 'pendiente')
returns table (id bigint, fecha date, tema text, contenido text, razon text, estado text, revisado_en timestamptz)
language plpgsql
stable
security definer
set search_path = 'public'
as $function$
begin
  if not public.agente_puede_conocimientos('ver') then raise exception 'Sin permiso para ver los conocimientos de Mathieu.' using errcode = '42501'; end if;
  return query select p.id, p.fecha, p.tema, p.contenido, p.razon, p.estado, p.revisado_en
    from public.agente_aprendizaje_pendiente p where p_estado is null or p.estado = p_estado order by p.fecha desc, p.id desc;
end $function$;

create or replace function public.agente_aprendizaje_resolver(p_id bigint, p_aprobar boolean, p_contenido text default null)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $function$
declare p public.agente_aprendizaje_pendiente%rowtype; v_txt text;
begin
  if not public.agente_puede_conocimientos('editar') then raise exception 'Sin permiso para editar los conocimientos de Mathieu.' using errcode = '42501'; end if;
  select * into p from public.agente_aprendizaje_pendiente where id = p_id for update;
  if not found then raise exception 'Pendiente no encontrado.'; end if;
  if p.estado <> 'pendiente' then raise exception 'Este pendiente ya fue revisado.'; end if;
  v_txt := coalesce(nullif(btrim(p_contenido),''), p.contenido);
  if p_aprobar then
    update public.agente_conocimiento
       set contenido = regexp_replace(contenido, E'\n\n', E'\n\n[' || to_char((now() at time zone 'America/El_Salvador')::date,'DD/MM/YYYY') || E' · aprobado]\n- ' || p.tema || ': ' || v_txt || E'\n\n', ''),
           actualizado_en = now(), editado_por = auth.uid()
     where tema = 'Aprendido de las asesoras (diario)';
  end if;
  update public.agente_aprendizaje_pendiente set estado = case when p_aprobar then 'aprobado' else 'rechazado' end,
         contenido = v_txt, revisado_por = auth.uid(), revisado_en = now() where id = p_id;
  return jsonb_build_object('ok', true, 'estado', case when p_aprobar then 'aprobado' else 'rechazado' end);
end $function$;

revoke execute on function public.agente_puede_conocimientos(text) from public, anon;
revoke execute on function public.agente_conocimiento_listar() from public, anon;
revoke execute on function public.agente_conocimiento_guardar(bigint, text, text, boolean) from public, anon;
revoke execute on function public.agente_aprendizaje_pendientes(text) from public, anon;
revoke execute on function public.agente_aprendizaje_resolver(bigint, boolean, text) from public, anon;
grant execute on function public.agente_puede_conocimientos(text) to authenticated;
grant execute on function public.agente_conocimiento_listar() to authenticated;
grant execute on function public.agente_conocimiento_guardar(bigint, text, text, boolean) to authenticated;
grant execute on function public.agente_aprendizaje_pendientes(text) to authenticated;
grant execute on function public.agente_aprendizaje_resolver(bigint, boolean, text) to authenticated;

-- n8n entra con la llave de servicio: que nada de esto le cambie.
grant execute on function public.agente_puede_conocimientos(text) to service_role;
grant execute on function public.agente_conocimiento_listar() to service_role;
grant execute on function public.agente_conocimiento_guardar(bigint, text, text, boolean) to service_role;
grant execute on function public.agente_aprendizaje_pendientes(text) to service_role;
grant execute on function public.agente_aprendizaje_resolver(bigint, boolean, text) to service_role;

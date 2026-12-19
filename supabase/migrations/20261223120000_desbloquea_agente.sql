-- ============================================================================
-- «PUEDE DESBLOQUEAR AL AGENTE Y CONTESTAR», UNA CASILLA DEL ROL (19/12/2026)
-- ============================================================================
--
-- Desde el 17/12 los chats que atiende el agente de IA quedan bloqueados para
-- el equipo hasta que el agente pide ayuda con la viñeta «Necesita atención»,
-- y sólo dirección (`es_admin`) podía entrar igual o poner esa viñeta.
--
-- Pedido: que ciertas personas, sin ser administradoras, puedan intervenir y
-- contestar en esos chats. Es una casilla del rol, como «ve todo» o «solo sus
-- envíos»: se marca en Usuarios y Roles y vale para todas las personas de ese
-- rol.
--
-- Con la casilla, como dirección:
--   - escribe en los chats que atiende el agente (el servidor deja pasar);
--   - pone o quita «Necesita atención» (el disparador de abajo deja pasar).

alter table public.roles
  add column if not exists desbloquea_agente boolean not null default false;

comment on column public.roles.desbloquea_agente is
  'Puede contestar en los chats que atiende el agente de IA y poner o quitar «Necesita atención», como dirección.';

-- ¿Quien pide puede desbloquear al agente? Dirección, o un rol con la casilla.
create or replace function public.puede_desbloquear_agente()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.es_admin(), false) or coalesce((
    select r.desbloquea_agente
      from public.usuarios u
      join public.roles r on r.id = u.rol_id
     where u.id = (select auth.uid()) and u.activo and r.activo is not false
  ), false);
$$;

revoke execute on function public.puede_desbloquear_agente() from public, anon;
grant execute on function public.puede_desbloquear_agente() to authenticated;

-- La viñeta «Necesita atención»: dirección o quien tenga la casilla.
-- (En una base sin el disparador —HC— esto lo deja creado igual, inofensivo:
-- sin la viñeta en la marca no hay nada que frenar.)
create or replace function public.vineta_atencion_solo_direccion_trg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol text := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
begin
  if v_rol = 'authenticated'
     and exists (
       select 1 from public.etiquetas e
        where e.id = new.etiqueta_id and lower(e.nombre) = lower('Necesita atención')
     )
     and not coalesce(public.puede_desbloquear_agente(), false) then
    raise exception 'Sólo dirección o quien tenga «Desbloquear agente» en su rol puede desbloquear un chat del agente («Necesita atención»).'
      using errcode = '42501';
  end if;
  return new;
end $$;

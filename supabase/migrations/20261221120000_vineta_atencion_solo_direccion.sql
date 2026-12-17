-- =============================================================================
-- «Necesita atención» sólo la ponen dirección o el agente (17/12/2026)
-- =============================================================================
--
-- La viñeta «Necesita atención» es lo que desbloquea para las asesoras un
-- chat que atiende el agente de IA (ver `src/lib/agente/bloqueo.ts`). Pedido:
-- que sólo los administradores puedan desbloquear. Sin esto, una asesora
-- podía ponerse la viñeta a mano y entrar.
--
--   PUEDEN   dirección (`es_admin()`), el agente y todo lo que corre con la
--            llave de servicio o sin sesión (n8n, webhooks, tareas programadas).
--   NO       una persona con sesión que no es de dirección.
--
-- Sacarla sí puede cualquiera: sacarla vuelve a bloquear, y además la base la
-- saca sola cuando alguien del equipo contesta (`agente_quitar_atencion_trg`).
-- Es un disparador aparte: no toca los del agente.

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
     and not coalesce(public.es_admin(), false) then
    raise exception 'Sólo dirección puede desbloquear un chat del agente («Necesita atención»).'
      using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists trg_vineta_atencion_solo_direccion on public.conversacion_etiquetas;
create trigger trg_vineta_atencion_solo_direccion
  before insert or update on public.conversacion_etiquetas
  for each row execute function public.vineta_atencion_solo_direccion_trg();

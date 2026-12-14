-- =============================================================================
-- «Solicitudes» en el Inbox, como en Instagram y Messenger (14/12/2026)
-- =============================================================================
--
-- Pedido: que en el CRM, igual que en las apps de Meta, los mensajes de gente
-- nueva por Instagram y Messenger caigan en una sección «Solicitudes» para
-- aceptarlos, y no mezclados en la bandeja principal.
--
-- Qué es una solicitud:
--
--   Entra     el PRIMER mensaje de un chat de Instagram o Messenger, de una
--             persona que no es cliente ni escribió antes por otro chat, y que
--             NO viene de un anuncio. Lo que viene de un anuncio queda en la
--             bandeja principal: son los leads que se pagan y no pueden quedar
--             esperando a que alguien acepte.
--   Sale      con «Aceptar» en el CRM, o en cuanto alguien le contesta
--             (una asesora o el agente): contestar es aceptar, como en Meta.
--
-- WhatsApp no tiene solicitudes y no cambia.
--
-- Lo decide la base al guardar el mensaje, así vale para los dos webhooks y
-- para cualquier camino que guarde mensajes.

alter table public.conversaciones
  add column if not exists solicitud boolean not null default false;

comment on column public.conversaciones.solicitud is
  'Solicitud de mensaje: primer mensaje de alguien nuevo por Instagram o Messenger, sin anuncio. Sale al aceptar o al contestar.';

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

  -- Alguien le contestó: queda aceptada.
  if new.direccion = 'saliente' then
    if v_solicitud and not coalesce(new.privado, false) then
      update public.conversaciones set solicitud = false where id = new.conversacion_id;
    end if;
    return null;
  end if;

  if new.direccion <> 'entrante' or v_solicitud then
    return null;
  end if;

  -- Sólo el primer mensaje del chat.
  if exists (select 1 from public.mensajes x where x.conversacion_id = new.conversacion_id and x.id <> new.id) then
    return null;
  end if;

  -- De un anuncio: a la bandeja principal.
  if coalesce(new.origen->>'red', '') = 'anuncio' then
    return null;
  end if;

  -- Alguien que ya conocemos: otro chat suyo, o un lead que ya tenía.
  if v_cliente is not null and (
       exists (select 1 from public.conversaciones o where o.cliente_id = v_cliente and o.id <> new.conversacion_id)
       or exists (select 1 from public.oportunidades op where op.cliente_id = v_cliente and op.created_at < now() - interval '1 minute')) then
    return null;
  end if;

  update public.conversaciones set solicitud = true where id = new.conversacion_id;
  return null;
exception when others then
  -- Nunca frenar la entrada de un mensaje por esto.
  raise warning 'solicitud_de_mensaje_trg: %', sqlerrm;
  return null;
end $$;

drop trigger if exists trg_solicitud_de_mensaje on public.mensajes;
create trigger trg_solicitud_de_mensaje
  after insert on public.mensajes
  for each row execute function public.solicitud_de_mensaje_trg();

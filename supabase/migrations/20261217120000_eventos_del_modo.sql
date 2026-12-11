-- =============================================================================
-- El cambio de modo del agente queda en su historial (11/12/2026)
-- =============================================================================
--
-- El botón de modos («Mi respuesta», «Sugerencias», «Agente de IA») anotaba el
-- cambio en `agente_eventos` desde la pantalla, con la sesión de quien lo
-- tocaba. Esa tabla tiene seguridad por filas y ninguna regla para usuarios
-- del CRM, así que la base rechazaba la fila sin avisar: de los 10 chats con
-- modo elegido hasta hoy, ninguno quedó en el historial del agente. El cambio
-- de modo sí se aplicaba; lo que faltaba era el registro.
--
-- Ahora lo anota la base, como el resto de los eventos del agente, y la tabla
-- sigue cerrada para los usuarios.

create or replace function public.agente_evento_del_modo_trg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if to_regclass('public.agente_eventos') is null
     or new.agente_modo is null
     or new.agente_modo is not distinct from old.agente_modo
     or coalesce(new.agente_motivo, '') not like 'modo elegido en el CRM%' then
    return null;
  end if;

  insert into public.agente_eventos (conversacion_id, tipo, detalle)
  values (new.id,
          case when new.agente_modo = 'agente' then 'activado' else 'pausado' end,
          jsonb_build_object('motivo', new.agente_motivo, 'modo', new.agente_modo, 'usuario', auth.uid()));
  return null;
exception when others then
  raise warning 'agente_evento_del_modo_trg: %', sqlerrm;
  return null;
end $$;

drop trigger if exists trg_agente_evento_del_modo on public.conversaciones;
create trigger trg_agente_evento_del_modo
  after update of agente_modo on public.conversaciones
  for each row execute function public.agente_evento_del_modo_trg();

-- Los que se perdieron: el último cambio de cada chat, con su hora. Una sola
-- vez (si ya está anotado, no se repite).
do $$
begin
  if to_regclass('public.agente_eventos') is not null then
    insert into public.agente_eventos (conversacion_id, tipo, detalle, creado_en)
    select c.id,
           case when c.agente_modo = 'agente' then 'activado' else 'pausado' end,
           jsonb_build_object('motivo', c.agente_motivo, 'modo', c.agente_modo, 'recuperado', true),
           coalesce(c.agente_cambiado_en, now())
      from public.conversaciones c
     where c.agente_modo is not null
       and c.agente_motivo like 'modo elegido en el CRM%'
       and not exists (select 1 from public.agente_eventos e
                        where e.conversacion_id = c.id and e.detalle->>'motivo' like 'modo elegido en el CRM%');
  end if;
end $$;

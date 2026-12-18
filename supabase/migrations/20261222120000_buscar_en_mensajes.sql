-- =============================================================================
-- Buscar palabras clave en todos los mensajes (18/12/2026)
-- =============================================================================
--
-- Pedido: que el buscador del Inbox no busque sólo nombres, sino también
-- palabras clave dentro de las conversaciones («beca», «sábado», «pastelería»).
-- La bandeja no tiene todos los mensajes cargados (trae los últimos), así que
-- la búsqueda en el texto la hace la base.
--
--   CÓMO COMPARA   Sin tildes y sin mayúsculas, como el resto del buscador:
--                  las palabras llegan ya normalizadas desde el CRM y el texto
--                  se pasa por `translate` acá. Todas las palabras tienen que
--                  estar en el mismo mensaje, en cualquier orden.
--   QUIÉN VE QUÉ   `security invoker`: corre con los permisos de quien busca,
--                  así que una asesora sólo encuentra lo que ya puede ver.
--   QUÉ DEVUELVE   Por conversación, el mensaje más nuevo que coincide (para
--                  mostrarlo en la fila), las más recientes primero.

create or replace function public.buscar_en_mensajes(
  p_palabras text[],
  p_limite integer default 300
)
returns table (conversacion_id bigint, texto text, creado_en timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  select x.conversacion_id, x.texto, x.creado_en
    from (
      select distinct on (m.conversacion_id) m.conversacion_id, m.texto, m.creado_en
        from public.mensajes m
       where m.texto is not null
         and coalesce(array_length(p_palabras, 1), 0) > 0
         and not exists (
           select 1 from unnest(p_palabras) w
            where strpos(
                    translate(lower(m.texto), 'áéíóúüñàèìòùâêîôûäëïö', 'aeiouunaeiouaeiouaeio'),
                    w
                  ) = 0
         )
       order by m.conversacion_id, m.creado_en desc
    ) x
   order by x.creado_en desc
   limit least(greatest(coalesce(p_limite, 300), 1), 1000);
$$;

grant execute on function public.buscar_en_mensajes(text[], integer) to authenticated;

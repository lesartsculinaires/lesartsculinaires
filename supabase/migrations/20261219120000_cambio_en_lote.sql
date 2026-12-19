-- ============================================================================
-- CAMBIAR VARIOS LEADS DE UNA VEZ, SIN EL TOPE DE 300 (19/12/2026)
-- ============================================================================
--
-- La barra de Clientes («Asignar vendedor», «Cambiar etapa», «Cambiar
-- programa», «Cambiar estado») hacía un `update ... where id in (...)` desde la
-- aplicación, con los ids en la dirección del pedido. Por eso tenía un tope de
-- 300: con miles de ids la dirección se hace demasiado larga, y la respuesta
-- vuelve cortada en mil filas, así que la cuenta de «cuántas se cambiaron»
-- salía mal.
--
-- Sussy armó una base de 874 leads y no pudo cambiarles el programa de una vez.
--
-- Esta función hace lo mismo en UNA sentencia —o cambian todas o ninguna— con
-- los ids en el cuerpo del pedido, y devuelve cuántas filas cambió.
--
-- SEGURIDAD
--   - `security invoker`: corre con los permisos de quien llama, así que las
--     reglas de cada rol (qué leads ve y puede tocar) siguen valiendo igual.
--   - Sólo cuatro columnas, de una lista fija. El nombre de la columna sale de
--     esa lista, nunca del pedido, así que no se puede colar otra.
--   - Sólo se ponen en el `set` las columnas pedidas: hay disparadores
--     `after update of vendedor_id` (el chat sigue al lead, el reparto del
--     agente) que no tienen que saltar cuando se cambia la etapa.

create or replace function public.cambiar_oportunidades_en_lote(p_ids bigint[], p_cambio jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  permitidas constant text[] := array['vendedor_id', 'etapa_id', 'producto_id', 'estado_id'];
  col text;
  partes text[] := array[]::text[];
  n integer;
begin
  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;
  if cardinality(p_ids) > 20000 then
    raise exception 'Son demasiadas de una vez: el tope es 20000.';
  end if;

  foreach col in array permitidas loop
    if p_cambio ? col then
      -- %I pone el nombre entre comillas; el valor va como texto a bigint.
      partes := partes || format('%I = (%L)::bigint', col, p_cambio ->> col);
    end if;
  end loop;

  if cardinality(partes) = 0 then
    raise exception 'No se pidió ningún cambio.';
  end if;

  execute format(
    'update public.oportunidades set %s where id = any($1)',
    array_to_string(partes, ', ')
  ) using p_ids;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.cambiar_oportunidades_en_lote(bigint[], jsonb) from public, anon;
grant execute on function public.cambiar_oportunidades_en_lote(bigint[], jsonb) to authenticated;

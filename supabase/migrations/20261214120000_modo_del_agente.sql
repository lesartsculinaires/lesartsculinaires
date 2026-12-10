-- =============================================================================
-- El modo del agente por chat, como en Meta (pedido el 10/12/2026)
-- =============================================================================
--
--   Mi respuesta    No hay asistencia de la IA. El agente no contesta ni se
--                   prende solo en este chat.
--   Sugerencias     La IA sugiere, la persona envía. n8n arma la respuesta y la
--                   deja en `agente_sugerencias` en vez de mandarla.
--   Agente de IA    La IA escribe y envía (lo de siempre, `agente_activo`).
--
-- `agente_modo` guarda lo que alguien ELIGIÓ a mano. Nulo = nadie eligió, y
-- manda la regla automática de siempre (horario, diplomados, campañas). El modo
-- que se ve en pantalla sale de las dos columnas:
--   agente_activo           → Agente de IA
--   agente_modo = sugerencias → Sugerencias
--   todo lo demás           → Mi respuesta
--
-- La regla del agente (`agente_mensajes_trg`) vive sólo en la base de
-- producción y no está escrita en el repositorio; acá NO se reescribe entera:
-- se le hacen cuatro cambios puntuales con `replace`, y si algún punto no se
-- encuentra la migración se detiene sin tocar nada. En una base sin agente (HC,
-- el banco de pruebas) esa parte se saltea.
--
-- LAS SUGERENCIAS NECESITAN UN CAMBIO EN N8N. Hasta que el workflow sepa leer
-- `modo = 'sugerencias'` y guardar la respuesta en vez de mandarla, el aviso a
-- n8n en ese modo está apagado (`agente_config.sugerencias_n8n` ≠ 'on'): sin
-- eso, un n8n que no mira el modo contestaría solo, que es justo lo contrario.

alter table public.conversaciones
  add column if not exists agente_modo text
    check (agente_modo is null or agente_modo in ('manual', 'sugerencias', 'agente'));

comment on column public.conversaciones.agente_modo is
  'Modo del agente elegido a mano en el CRM: manual, sugerencias o agente. Nulo: manda la regla automática.';

create table if not exists public.agente_sugerencias (
  id              bigint generated always as identity primary key,
  conversacion_id bigint not null references public.conversaciones(id) on delete cascade,
  mensaje_id      bigint,
  texto           text not null,
  estado          text not null default 'pendiente' check (estado in ('pendiente', 'usada', 'descartada')),
  creado_en       timestamptz not null default now(),
  resuelto_en     timestamptz,
  resuelto_por    uuid
);
create index if not exists agente_sugerencias_conv_idx on public.agente_sugerencias (conversacion_id, creado_en desc);

alter table public.agente_sugerencias enable row level security;

-- Quien ve el chat ve sus sugerencias y las puede usar o descartar. La
-- subconsulta pasa por las políticas de `conversaciones`, así que una asesora
-- ve sólo las de sus chats. Las escribe n8n con la llave de servicio.
drop policy if exists agente_sugerencias_ver on public.agente_sugerencias;
create policy agente_sugerencias_ver on public.agente_sugerencias
  for select to authenticated
  using (exists (select 1 from public.conversaciones c where c.id = conversacion_id));
drop policy if exists agente_sugerencias_resolver on public.agente_sugerencias;
create policy agente_sugerencias_resolver on public.agente_sugerencias
  for update to authenticated
  using (exists (select 1 from public.conversaciones c where c.id = conversacion_id))
  with check (exists (select 1 from public.conversaciones c where c.id = conversacion_id));

do $$
declare
  d text;
  antes text;
begin
  if to_regprocedure('public.agente_mensajes_trg()') is null then
    raise notice 'Sin agente en esta base: sólo se agregan la columna y la tabla.';
    return;
  end if;

  d := pg_get_functiondef('public.agente_mensajes_trg'::regproc);
  if position('v_modo' in d) > 0 then
    raise notice 'La regla del agente ya tiene el modo: no se toca.';
    return;
  end if;

  -- 1. Leer el modo elegido.
  antes := d;
  d := replace(d, E'  v_es_prueba boolean := false;\nbegin',
                  E'  v_es_prueba boolean := false;\n  v_modo text;\nbegin');
  d := replace(d, E'select agente_activo, canal, agente_cambiado_en, agente_motivo, telefono\n    into v_activo, v_canal, v_cambiado, v_motivo, v_tel',
                  E'select agente_activo, canal, agente_cambiado_en, agente_motivo, telefono, agente_modo\n    into v_activo, v_canal, v_cambiado, v_motivo, v_tel, v_modo');
  if d = antes then raise exception 'modo del agente: no se encontró dónde leer el modo'; end if;

  -- 2. «Mi respuesta» y «Sugerencias» elegidos a mano: no se prende solo.
  antes := d;
  d := replace(d, E'  if not coalesce(v_activo, false)\n     and new.direccion = \'entrante\'\n     and new.tipo in (\'text\', \'interactive\', \'button\')',
                  E'  if not coalesce(v_activo, false)\n     and coalesce(v_modo, \'\') not in (\'manual\', \'sugerencias\')\n     and new.direccion = \'entrante\'\n     and new.tipo in (\'text\', \'interactive\', \'button\')');
  if d = antes then raise exception 'modo del agente: no se encontró la activación automática'; end if;

  -- 3. «Sugerencias»: se le avisa a n8n con modo = sugerencias, sólo si n8n ya
  --    sabe qué hacer con eso (agente_config.sugerencias_n8n = 'on').
  antes := d;
  d := replace(d, E'  if not coalesce(v_activo, false) then\n    return new;\n  end if;', $r$  if not coalesce(v_activo, false) and v_modo = 'sugerencias'
     and new.direccion = 'entrante' and not coalesce(new.privado, false)
     and new.tipo not in ('reaction', 'system', 'unsupported', 'llamada')
     and coalesce((select g.valor from public.agente_config g where g.clave = 'sugerencias_n8n'), 'off') = 'on' then
    select valor into v_url from public.agente_config where clave = 'n8n_webhook_url';
    if coalesce(v_url, '') <> '' then
      select net.http_post(
        url := v_url,
        body := jsonb_build_object('mensaje_id', new.id, 'conversacion_id', new.conversacion_id,
                                   'canal', v_canal, 'tipo', new.tipo, 'modo', 'sugerencias'),
        headers := '{"Content-Type": "application/json"}'::jsonb,
        timeout_milliseconds := 5000
      ) into v_req;
      insert into public.agente_eventos (conversacion_id, mensaje_id, tipo, detalle)
      values (new.conversacion_id, new.id, 'enviado_a_n8n', jsonb_build_object('request_id', v_req, 'modo', 'sugerencias'));
    end if;
    return new;
  end if;

  if not coalesce(v_activo, false) then
    return new;
  end if;$r$);
  if d = antes then raise exception 'modo del agente: no se encontró dónde salir sin agente'; end if;

  -- 4. El aviso de siempre lleva el modo, para que n8n distinga los dos casos.
  antes := d;
  d := replace(d, E'''tipo'', new.tipo\n      ),\n      headers',
                  E'''tipo'', new.tipo,\n        ''modo'', ''agente''\n      ),\n      headers');
  if d = antes then raise exception 'modo del agente: no se encontró el aviso a n8n'; end if;

  -- 5. Si una persona contesta a mano con el agente encendido a mano, el chat
  --    vuelve a la regla automática (que lo deja quieto 7 días, como siempre).
  antes := d;
  d := replace(d, 'agente_motivo = ''un asesor respondió a mano''',
                  'agente_motivo = ''un asesor respondió a mano'', agente_modo = case when agente_modo = ''agente'' then null else agente_modo end');
  if d = antes then raise exception 'modo del agente: no se encontró la pausa por respuesta a mano'; end if;

  execute d;
end $$;

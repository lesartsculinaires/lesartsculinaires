-- =============================================================================
-- El agente toma más chats (pedido el 11/12/2026)
-- =============================================================================
--
-- En los últimos 30 días el agente no tomó 346 chats que llegaron desde un
-- anuncio (199 dentro de su horario): casi todos de cursos cortos —«¿Cuánto
-- cuesta?», «Hola» desde el anuncio «CURSO CORTO»—, porque la regla sólo
-- reconoce diplomados. Y el agente ya atiende y cierra cursos cortos (Bowls,
-- Petit Four, Mixología 360, workshops).
--
-- Se suman tres casos, siempre dentro del horario del agente:
--
--   anuncio   el primer mensaje viene de un anuncio de Meta (con titular), salvo
--             los que la configuración ya deja fuera (`anuncio_otro_regex`:
--             workshops que no son de Navidad, master class, dark kitchen);
--   curso     pregunta por cursos, talleres o clases;
--   saludo    el primer mensaje de un contacto nuevo es sólo un saludo.
--
-- Con los mismos filtros de siempre: nada de lo que excluye la configuración
-- (`ignorar_regex`, `auto_excluir_regex`: alumnos, empleo, quejas…, `otros_
-- programas_regex`), ni chats donde una persona escribió en los últimos 7
-- días, ni leads en manos de una asesora, ni ex-alumnos (alguna venta ganada),
-- ni chats en «Mi respuesta» o «Sugerencias», ni en modo prueba.
--
-- Cómo, sin tocar la regla del agente: este trigger corre ANTES que
-- `trg_agente_mensajes` (los AFTER van en orden alfabético) y prende el chat con
-- un motivo que empieza con «auto: ventana programada». La regla del agente lo
-- encuentra prendido y le avisa a n8n como a cualquier otro.
--
-- Se apaga con `agente_config.ampliar_auto` ≠ 'on'.

do $$
begin
  if to_regclass('public.agente_config') is not null then
    insert into public.agente_config (clave, valor) values ('ampliar_auto', 'on')
    on conflict (clave) do nothing;
  end if;
end $$;

create or replace function public.agente_ampliar_trg()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  c       record;
  v_cfg   jsonb;
  v_tz    text;
  v_hd    time;
  v_hh    time;
  v_local timestamp;
  v_en    boolean;
  v_txt   text := coalesce(new.texto, '');
  v_tit   text := coalesce(new.origen->>'titular', '');
  v_ctx   text;
  v_cat   text;
begin
  if new.direccion <> 'entrante' or coalesce(new.privado, false)
     or new.tipo not in ('text', 'interactive', 'button') then
    return null;
  end if;
  if to_regclass('public.agente_config') is null then
    return null;
  end if;

  select jsonb_object_agg(clave, valor) into v_cfg from public.agente_config;
  if coalesce(v_cfg->>'ampliar_auto', 'off') <> 'on'
     or coalesce(v_cfg->>'auto_activar', 'off') <> 'on'
     or coalesce(btrim(v_cfg->>'numeros_prueba'), '') <> '' then
    return null;
  end if;

  select cv.id, cv.canal, cv.cliente_id, cv.agente_activo, cv.agente_modo into c
    from public.conversaciones cv where cv.id = new.conversacion_id;
  if c.id is null or coalesce(c.agente_activo, false)
     or c.canal not in ('whatsapp', 'messenger', 'instagram')
     or c.agente_modo in ('manual', 'sugerencias') then
    return null;
  end if;

  -- El horario del agente, leído igual que en su regla.
  if coalesce(v_cfg->>'ventana_tipo', 'fechas') = 'diaria' then
    v_tz := coalesce(nullif(v_cfg->>'zona_horaria', ''), 'America/El_Salvador');
    v_hd := nullif(v_cfg->>'ventana_diaria_desde', '')::time;
    v_hh := nullif(v_cfg->>'ventana_diaria_hasta', '')::time;
    v_local := now() at time zone v_tz;
    v_en := case when v_hd <= v_hh then v_local::time >= v_hd and v_local::time < v_hh
                 else v_local::time >= v_hd or v_local::time < v_hh end;
  else
    v_en := (nullif(v_cfg->>'ventana_desde', '') is null or now() >= (v_cfg->>'ventana_desde')::timestamptz)
        and (nullif(v_cfg->>'ventana_hasta', '') is null or now() < (v_cfg->>'ventana_hasta')::timestamptz);
  end if;
  if not coalesce(v_en, false) then
    return null;
  end if;

  -- Los filtros de siempre.
  v_ctx := v_txt;
  if to_regprocedure('public.agente_contexto_reciente(bigint,bigint,text)') is not null then
    v_ctx := coalesce(public.agente_contexto_reciente(new.conversacion_id, new.id, new.texto), v_txt);
  end if;
  if coalesce(v_cfg->>'ignorar_regex', '') <> '' and v_txt ~* (v_cfg->>'ignorar_regex') then
    return null;
  end if;
  if coalesce(v_cfg->>'auto_excluir_regex', '') <> '' and v_ctx ~* (v_cfg->>'auto_excluir_regex') then
    return null;
  end if;
  if coalesce(v_cfg->>'otros_programas_regex', '') <> '' and v_txt ~* (v_cfg->>'otros_programas_regex')
     and v_txt !~* '\mcocin' then
    return null;
  end if;
  -- En dos pasos: SQL no corta un `and` a la mitad, y donde no existe la
  -- función (el banco de pruebas) la llamada fallaría aunque no hiciera falta.
  if to_regprocedure('public.agente_lead_en_manos_asesora(bigint)') is not null then
    if public.agente_lead_en_manos_asesora(c.id) then
      return null;
    end if;
  end if;
  if exists (select 1 from public.mensajes x
              where x.conversacion_id = c.id and x.direccion = 'saliente' and not coalesce(x.privado, false)
                and x.enviado_por is not null and x.creado_en > now() - interval '7 days') then
    return null;
  end if;
  if c.cliente_id is not null and (
       public.agente_escribio_una_persona(c.cliente_id, now() - interval '7 days')
       or exists (select 1 from public.oportunidades o join public.estados es on es.id = o.estado_id
                   where o.cliente_id = c.cliente_id and es.nombre ilike 'ganad%')) then
    return null;
  end if;

  -- Los tres casos nuevos.
  if v_tit <> '' and (coalesce(v_cfg->>'anuncio_otro_regex', '') = '' or v_tit !~* (v_cfg->>'anuncio_otro_regex')) then
    v_cat := 'anuncio';
  elsif v_txt ~* '(\mcursos?\M|\mtaller(es)?\M|workshop|clases?\s+de\s+(cocina|pasteler|reposter|cocteler|mixolog|barismo|caf))' then
    v_cat := 'curso';
  elsif v_txt ~* '^\W*(hola+|holi|buen[oa]s?(\s+(d[ií]as?|tardes?|noches?))?|saludos|qu[eé]\s+tal)[\s\W]*(buen[oa]s?(\s+(d[ií]as?|tardes?|noches?))?)?[\s\W]*$'
        and not exists (select 1 from public.mensajes x where x.conversacion_id = c.id and x.id <> new.id) then
    v_cat := 'saludo';
  else
    return null;
  end if;

  update public.conversaciones
     set agente_activo = true, agente_cambiado_en = now(),
         agente_motivo = 'auto: ventana programada (ampliación: ' || v_cat || ')'
   where id = c.id and not agente_activo;

  if to_regclass('public.agente_eventos') is not null then
    insert into public.agente_eventos (conversacion_id, mensaje_id, tipo, detalle)
    values (c.id, new.id, 'activado', jsonb_build_object('motivo', 'auto', 'modo', 'ampliacion', 'caso', v_cat));
  end if;
  return null;
exception when others then
  -- Nunca frenar la entrada del mensaje por esto.
  raise warning 'agente_ampliar_trg: %', sqlerrm;
  return null;
end $$;

-- El nombre importa: tiene que ir antes que `trg_agente_mensajes`.
drop trigger if exists trg_agente_ampliar on public.mensajes;
create trigger trg_agente_ampliar
  after insert on public.mensajes
  for each row when (new.direccion = 'entrante')
  execute function public.agente_ampliar_trg();

"use server";

import { conversacionesOcultas, hayInstagram } from "@/lib/instagram/enviar";
import { conversacionDeMeta, guardarEntranteMeta } from "@/lib/meta/bandeja";
import { INSTAGRAM } from "@/lib/meta/canales";
import { getAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/supabase/server";

/**
 * «Solicitudes ocultas» de Instagram (17/12/2026).
 *
 * Trae al CRM las conversaciones que Instagram filtró como posible spam, para
 * que nadie pierda un cliente que quedó escondido ahí. Las guarda como el
 * webhook guarda cualquier mensaje (mismo hilo, mismo lead, sin duplicar) y
 * las marca como solicitud oculta hasta que alguien las acepta o les contesta.
 *
 * ============================================================================
 * SE PREGUNTA CADA DIEZ MINUTOS COMO MUCHO
 * ============================================================================
 *
 * La bandeja lo pide al abrir la sección de Instagram, y la abren varias
 * personas muchas veces por día. La última revisión queda en
 * `revision_ocultas`: si fue hace menos de diez minutos, se contesta con esa.
 * El botón «Buscar ahora» la salta.
 */

export interface RevisionOcultas {
  ok: boolean;
  encontradas: number;
  nuevas: number;
  error: string | null;
  revisadoEn: string | null;
}

const DIEZ_MINUTOS = 10 * 60 * 1000;

export async function revisarSolicitudesOcultas(forzar = false): Promise<RevisionOcultas> {
  const nada = (error: string): RevisionOcultas => ({
    ok: false,
    encontradas: 0,
    nuevas: 0,
    error,
    revisadoEn: null,
  });
  if (!(await getUser())) return nada("Sesión no válida.");
  if (!hayInstagram()) return nada("Instagram no está conectado en este CRM.");
  const admin = getAdminClient();
  if (!admin) return nada("Falta la llave de servicio en el servidor.");

  const { data: ultima, error: sinTabla } = await admin
    .from("revision_ocultas")
    .select("revisado_en, ok, encontradas, nuevas, error")
    .order("revisado_en", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (sinTabla) return nada("Falta la migración 20261220120000_solicitudes_ocultas.sql.");
  if (!forzar && ultima && Date.now() - new Date(ultima.revisado_en).getTime() < DIEZ_MINUTOS) {
    return {
      ok: ultima.ok,
      encontradas: ultima.encontradas,
      nuevas: ultima.nuevas,
      error: ultima.error,
      revisadoEn: ultima.revisado_en,
    };
  }

  const anotar = async (r: Omit<RevisionOcultas, "revisadoEn">): Promise<RevisionOcultas> => {
    const { data } = await admin
      .from("revision_ocultas")
      .insert({ ok: r.ok, encontradas: r.encontradas, nuevas: r.nuevas, error: r.error })
      .select("revisado_en")
      .maybeSingle();
    return { ...r, revisadoEn: data?.revisado_en ?? new Date().toISOString() };
  };

  const respuesta = await conversacionesOcultas();
  if (!respuesta.ok) {
    console.warn(`[ocultas] ${respuesta.error}`);
    return anotar({ ok: false, encontradas: 0, nuevas: 0, error: respuesta.error });
  }

  let nuevas = 0;
  try {
    for (const c of respuesta.conversaciones) {
      const { data: antes } = await admin
        .from("conversaciones")
        .select("id, solicitud")
        .eq("canal", INSTAGRAM.clave)
        .eq("identificador", c.igsid)
        .maybeSingle();

      const yaContestada = c.mensajes.some((m) => m.deLaMarca);
      const esconder = (!antes || antes.solicitud === true) && !yaContestada;

      /*
       * El chat nuevo se crea ANTES de guardar sus mensajes, ya marcado como
       * oculto y en modo «Mi respuesta». Si no, al entrar el primer mensaje el
       * agente de IA podría tomarlo solo y contestarle a algo que Instagram
       * filtró como spam (y contestar lo aceptaría). Con el modo manual la
       * guardia del agente no lo deja activarse solo; el equipo decide.
       */
      if (!antes && esconder) {
        const id = await conversacionDeMeta(admin, INSTAGRAM, c.igsid);
        if (id != null) {
          const conModo = await admin
            .from("conversaciones")
            .update({ solicitud: true, solicitud_oculta: true, agente_modo: "manual" })
            .eq("id", id);
          // La base de HC no tiene el modo del agente (no tiene agente).
          if (conModo.error) {
            await admin.from("conversaciones").update({ solicitud: true, solicitud_oculta: true }).eq("id", id);
          }
        }
      }

      for (const m of c.mensajes) {
        await guardarEntranteMeta(admin, INSTAGRAM, {
          mid: m.mid,
          igsid: c.igsid,
          esEco: m.deLaMarca,
          tipo: m.texto ? "text" : "fallback",
          texto: m.texto,
          enviadoEn: m.enviadoEn,
          media: null,
          cita: null,
          crudo: { traidoDe: "carpeta_spam_de_meta" },
          origen: null,
        });
      }

      // Se marca oculta sólo si es nueva o si todavía nadie la aceptó: un chat
      // que el equipo ya está atendiendo no se esconde porque Meta lo filtre.
      if (esconder) {
        await admin
          .from("conversaciones")
          .update({ solicitud: true, solicitud_oculta: true })
          .eq("canal", INSTAGRAM.clave)
          .eq("identificador", c.igsid);
      }
      if (!antes) nuevas++;
    }
  } catch (e) {
    const error = `Se trajeron de Meta pero no se pudieron guardar todas: ${
      e instanceof Error ? e.message : String(e)
    }`;
    console.warn(`[ocultas] ${error}`);
    return anotar({ ok: false, encontradas: respuesta.conversaciones.length, nuevas, error });
  }

  return anotar({ ok: true, encontradas: respuesta.conversaciones.length, nuevas, error: null });
}

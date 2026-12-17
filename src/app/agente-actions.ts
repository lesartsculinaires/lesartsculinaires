"use server";

/**
 * El modo del agente por chat, como en Meta (pedido el 10/12/2026).
 *
 *   manual       «Mi respuesta»   No hay asistencia de la IA.
 *   sugerencias  «Sugerencias»    La IA sugiere, la persona envía.
 *   agente       «Agente de IA»   La IA escribe y envía.
 *
 * Lo que decide si el agente contesta sigue siendo `agente_activo`, que es lo
 * que lee la regla de la base y n8n. `agente_modo` recuerda lo que alguien
 * eligió, para que la regla automática no lo pise. Ver la migración
 * `20261214120000_modo_del_agente.sql`.
 */

import {
  leerCierres,
  leerResumenComercial,
  type CierreDelAgente,
  type ResumenComercialAgente,
} from "@/lib/agente/comercial";
import { bloqueoDelAgente } from "@/lib/agente/bloqueo";
import { getServerClient, getUser } from "@/lib/supabase/server";

export type ModoAgente = "manual" | "sugerencias" | "agente";

const MOTIVO: Record<ModoAgente, string> = {
  manual: "modo elegido en el CRM: Mi respuesta",
  sugerencias: "modo elegido en el CRM: Sugerencias",
  agente: "modo elegido en el CRM: Agente de IA",
};

export async function cambiarModoAgente(
  conversacionId: number,
  modo: ModoAgente,
): Promise<{ ok: boolean; error: string | null }> {
  const supabase = await getServerClient();
  const user = await getUser();
  if (!supabase || !user) return { ok: false, error: "Sesión no válida. Volvé a iniciar sesión." };
  if (!["manual", "sugerencias", "agente"].includes(modo)) return { ok: false, error: "Modo desconocido." };
  // Sacarle el chat al agente es justo lo que el bloqueo impide (17/12/2026).
  if (modo !== "agente") {
    const bloqueo = await bloqueoDelAgente(supabase, conversacionId);
    if (bloqueo) return { ok: false, error: bloqueo };
  }

  const { data, error } = await supabase
    .from("conversaciones")
    .update({
      agente_modo: modo,
      agente_activo: modo === "agente",
      agente_cambiado_en: new Date().toISOString(),
      agente_motivo: MOTIVO[modo],
    })
    .eq("id", conversacionId)
    .select("id");
  if (error) {
    if (error.code === "42703" || error.code === "PGRST204") {
      return { ok: false, error: "Este CRM todavía no tiene el agente de IA." };
    }
    return { ok: false, error: error.message };
  }
  if (!data || data.length === 0) return { ok: false, error: "No tenés permiso para cambiar este chat." };

  // El historial del agente (`agente_eventos`) lo anota la base al cambiar
  // `agente_modo`: desde acá la tabla rechaza la fila (20261217120000).

  // Al salir de «Sugerencias», las que quedaron sin usar ya no sirven.
  if (modo !== "sugerencias") {
    await supabase
      .from("agente_sugerencias")
      .update({ estado: "descartada", resuelto_en: new Date().toISOString(), resuelto_por: user.id })
      .eq("conversacion_id", conversacionId)
      .eq("estado", "pendiente")
      .then(
        () => undefined,
        () => undefined,
      );
  }
  return { ok: true, error: null };
}

export interface Sugerencia {
  id: number;
  texto: string;
  creadoEn: string;
}

/** La sugerencia pendiente más nueva del chat, o ninguna. */
export async function sugerenciaDelChat(conversacionId: number): Promise<Sugerencia | null> {
  const supabase = await getServerClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from("agente_sugerencias")
    .select("id, texto, creado_en")
    .eq("conversacion_id", conversacionId)
    .eq("estado", "pendiente")
    .order("creado_en", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return { id: Number(data.id), texto: String(data.texto), creadoEn: String(data.creado_en) };
}

export async function resolverSugerencia(
  id: number,
  estado: "usada" | "descartada",
): Promise<{ ok: boolean; error: string | null }> {
  const supabase = await getServerClient();
  const user = await getUser();
  if (!supabase || !user) return { ok: false, error: "Sesión no válida." };
  const { error } = await supabase
    .from("agente_sugerencias")
    .update({ estado, resuelto_en: new Date().toISOString(), resuelto_por: user.id })
    .eq("id", id)
    .eq("estado", "pendiente");
  return { ok: !error, error: error?.message ?? null };
}

/**
 * El trabajo comercial del agente en un periodo (Dashboard y Tablero).
 * Nulo si no hay agente (HC), si quien mira no tiene permiso o si falta la
 * migración `20261215120000_agente_ficha_y_reparto.sql`: el panel no aparece.
 */
export async function trabajoComercialDelAgente(
  desde: string,
  hasta: string,
): Promise<{ resumen: ResumenComercialAgente; cierres: CierreDelAgente[] } | null> {
  const supabase = await getServerClient();
  if (!supabase) return null;
  const [r, c] = await Promise.all([
    supabase.rpc("agente_resumen_comercial", { p_desde: desde, p_hasta: hasta }),
    supabase.rpc("agente_cierres", { p_desde: desde, p_hasta: hasta }),
  ]);
  if (r.error || c.error) return null;
  const resumen = leerResumenComercial(r.data);
  if (!resumen) return null;
  return { resumen, cierres: leerCierres(c.data) };
}

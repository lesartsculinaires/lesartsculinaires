import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * El chat que atiende el agente de IA queda bloqueado para las asesoras
 * (17/12/2026).
 *
 * Pedido: que la asesora no intervenga mientras el agente vende, para que
 * pueda llevar la venta hasta el cierre. El agente se desbloquea solo cuando
 * necesita ayuda, y lo dice poniéndole al chat la viñeta «Necesita atención»
 * (también cuando el cliente manda un comprobante que no puede validar). Con
 * esa viñeta la asesora contesta, y al contestar la base la quita sola
 * (`agente_quitar_atencion_trg`).
 *
 *   BLOQUEADO     agente_activo y sin la viñeta «Necesita atención».
 *   QUIÉN PUEDE   Dirección (`es_admin`) siempre: es quien responde si algo sale
 *                 mal y no puede quedar sin manera de entrar. Y desde el
 *                 19/12/2026, los roles con la casilla «Desbloquear agente y
 *                 contestar» (`roles.desbloquea_agente`).
 *   QUÉ SE PUEDE  Las notas internas: no le llegan al cliente. Lo que no se
 *                 puede es apagar el agente con una nota «#agente off».
 *
 * Se comprueba en el servidor, en cada camino que le escribe al cliente: la
 * pantalla también lo muestra, pero la pantalla no es la que manda.
 */

/** Cómo se llama la viñeta con que el agente pide ayuda. */
export const VINETA_ATENCION = "necesita atención";

export const MENSAJE_BLOQUEO =
  "Este chat lo está atendiendo el agente de IA y está bloqueado para el equipo. " +
  "Se desbloquea cuando el agente marca «Necesita atención». Puedes dejar una nota interna.";

const normal = (s: string) => s.trim().toLowerCase().normalize("NFC");

/**
 * ¿Quien está en sesión puede entrar a los chats del agente? Dirección, o un
 * rol con la casilla «Desbloquear agente y contestar» (19/12/2026,
 * `puede_desbloquear_agente`). Sin esa función en la base —todavía sin la
 * migración 20261223120000— vale lo de antes: sólo dirección.
 */
export async function puedeDesbloquearAgente(supabase: SupabaseClient): Promise<boolean> {
  const { data, error } = await supabase.rpc("puede_desbloquear_agente");
  if (!error) return data === true;
  const { data: esAdmin } = await supabase.rpc("es_admin");
  return esAdmin === true;
}

/**
 * Null si quien está en sesión puede escribirle al cliente de este chat; el
 * motivo, si el agente lo tiene bloqueado.
 */
export async function bloqueoDelAgente(
  supabase: SupabaseClient,
  conversacionId: number,
): Promise<string | null> {
  try {
    if (await puedeDesbloquearAgente(supabase)) return null;

    const { data: conv, error } = await supabase
      .from("conversaciones")
      .select("agente_activo")
      .eq("id", conversacionId)
      .maybeSingle();
    // Sin la columna (una base sin agente) no hay nada que bloquear.
    if (error || conv?.agente_activo !== true) return null;

    /*
     * Sin la viñeta en la marca no se bloquea: el agente no tendría cómo pedir
     * ayuda y el chat quedaría trabado para siempre. Hoy la tiene LAC; HC
     * (Miranda) todavía no.
     */
    const { data: todas } = await supabase.from("etiquetas").select("id, nombre");
    const atencion = (todas ?? []).find(
      (e) => typeof e.nombre === "string" && normal(e.nombre) === VINETA_ATENCION,
    );
    if (!atencion) return null;

    const { data: puesta } = await supabase
      .from("conversacion_etiquetas")
      .select("etiqueta_id")
      .eq("conversacion_id", conversacionId)
      .eq("etiqueta_id", atencion.id)
      .limit(1);
    return (puesta ?? []).length > 0 ? null : MENSAJE_BLOQUEO;
  } catch {
    // Si no se puede averiguar, no se bloquea: peor sería dejar un cliente
    // sin respuesta por una consulta que falló.
    return null;
  }
}

/** Una nota que apaga o pausa el agente («#agente off»). */
export const esNotaQueApagaAlAgente = (texto: string): boolean =>
  /^\s*#agente\s+(off|pausar|apagar)/i.test(texto);

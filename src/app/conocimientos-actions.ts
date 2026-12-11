"use server";

/**
 * «Conocimientos de Mathieu» (11/12/2026, LAC): ver y corregir lo que sabe el
 * agente, aprobar o rechazar lo que el aprendizaje diario no se anima a usar
 * solo, y crear temas nuevos.
 *
 * Todo pasa por las funciones de la base, que deciden quién puede: los
 * administradores y los entrenadores del agente (ver
 * `20261218120000_conocimientos_de_mathieu.sql`). Sin agente (HC) o sin
 * permiso, `resumenConocimientos` dice que no y la fila del Inbox no aparece.
 */

import {
  leerConocimientos,
  leerPendientes,
  type Conocimiento,
  type EstadoPendiente,
  type Pendiente,
} from "@/lib/agente/conocimientos";
import { getServerClient } from "@/lib/supabase/server";

/** El mensaje de la base, sin el «CONTEXT:» ni el código. */
const claro = (e: { message?: string } | null | undefined, porDefecto: string) =>
  (e?.message ?? porDefecto).split("\n")[0];

export interface ResumenConocimientos {
  puede: boolean;
  pendientes: number;
}

export async function resumenConocimientos(): Promise<ResumenConocimientos> {
  const supabase = await getServerClient();
  if (!supabase) return { puede: false, pendientes: 0 };
  const { data: puede, error } = await supabase.rpc("agente_puede_conocimientos", { p_accion: "ver" });
  if (error || puede !== true) return { puede: false, pendientes: 0 };
  const { data } = await supabase.rpc("agente_aprendizaje_pendientes", { p_estado: "pendiente" });
  return { puede: true, pendientes: Array.isArray(data) ? data.length : 0 };
}

export async function listarConocimientos(): Promise<{ temas: Conocimiento[]; error: string | null }> {
  const supabase = await getServerClient();
  if (!supabase) return { temas: [], error: "Sin sesión." };
  const { data, error } = await supabase.rpc("agente_conocimiento_listar");
  if (error) return { temas: [], error: claro(error, "No se pudieron traer los conocimientos.") };
  return { temas: leerConocimientos(data), error: null };
}

export async function listarPendientes(
  estado: EstadoPendiente | null,
): Promise<{ pendientes: Pendiente[]; error: string | null }> {
  const supabase = await getServerClient();
  if (!supabase) return { pendientes: [], error: "Sin sesión." };
  const { data, error } = await supabase.rpc("agente_aprendizaje_pendientes", { p_estado: estado });
  if (error) return { pendientes: [], error: claro(error, "No se pudieron traer los pendientes.") };
  return { pendientes: leerPendientes(data), error: null };
}

export async function resolverPendiente(
  id: number,
  aprobar: boolean,
  contenido: string,
): Promise<{ ok: boolean; error: string | null }> {
  const supabase = await getServerClient();
  if (!supabase) return { ok: false, error: "Sin sesión." };
  const { error } = await supabase.rpc("agente_aprendizaje_resolver", {
    p_id: id,
    p_aprobar: aprobar,
    p_contenido: contenido.trim() || null,
  });
  return error ? { ok: false, error: claro(error, "No se pudo guardar.") } : { ok: true, error: null };
}

export async function guardarConocimiento(
  id: number | null,
  tema: string,
  contenido: string,
  activo: boolean,
): Promise<{ id: number | null; error: string | null }> {
  const supabase = await getServerClient();
  if (!supabase) return { id: null, error: "Sin sesión." };
  const { data, error } = await supabase.rpc("agente_conocimiento_guardar", {
    p_id: id,
    p_tema: tema,
    p_contenido: contenido,
    p_activo: activo,
  });
  if (error) return { id: null, error: claro(error, "No se pudo guardar.") };
  return { id: Number(data), error: null };
}

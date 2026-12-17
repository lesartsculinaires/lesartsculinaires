import "server-only";

import { MARCAS } from "@/lib/marcas";
import { getAdminClient } from "@/lib/supabase/admin";
import { marcaDelPedido } from "@/lib/marca/servidor";

/**
 * Quién es la persona destacada de la marca (17/12/2026): Alexandra en LAC,
 * Raquel en HC. Sus mensajes salen en el Inbox de otro color y con su nombre
 * arriba, como los del agente.
 *
 * Se busca por el comienzo del nombre en `usuarios` (con la llave de servicio:
 * no todos los roles pueden leer esa tabla) y se guarda una hora en memoria.
 * Si no aparece, no se destaca nada.
 */
export interface Destacada {
  id: string;
  /** El nombre como se escribe arriba de la burbuja. */
  nombre: string;
}

const UNA_HORA = 60 * 60 * 1000;
const guardada = new Map<string, { hasta: number; valor: Destacada | null }>();

export async function personaDestacada(): Promise<Destacada | null> {
  const marca = marcaDelPedido();
  const buscado = MARCAS[marca].destacada;
  const ya = guardada.get(marca);
  if (ya && ya.hasta > Date.now()) return ya.valor;

  let valor: Destacada | null = null;
  try {
    const admin = getAdminClient();
    const { data } = admin
      ? await admin.from("usuarios").select("id, nombre").ilike("nombre", `${buscado}%`).limit(1)
      : { data: null };
    const fila = (data ?? [])[0] as { id?: unknown; nombre?: unknown } | undefined;
    if (fila?.id) valor = { id: String(fila.id), nombre: buscado };
  } catch {
    // Sin la base, no se destaca a nadie.
  }
  guardada.set(marca, { hasta: Date.now() + UNA_HORA, valor });
  return valor;
}

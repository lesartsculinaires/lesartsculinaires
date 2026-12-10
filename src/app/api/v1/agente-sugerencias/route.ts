import { NextResponse, type NextRequest } from "next/server";

import { abrir, cuerpo, entero, falla, manejar, ok, texto } from "@/lib/api/http";

/**
 * POST /api/v1/agente-sugerencias — n8n deja una respuesta sugerida.
 *
 * Pedido el 10/12/2026 con el botón de modos del agente («Mi respuesta»,
 * «Sugerencias», «Agente de IA»). En «Sugerencias» la base le avisa a n8n con
 * `modo: "sugerencias"`; n8n arma la respuesta como siempre pero, en vez de
 * mandarla por WhatsApp, la deja acá. La asesora la ve arriba de la caja de
 * texto y decide si la usa.
 *
 *   { "conversacion_id": 123, "mensaje_id": 456, "texto": "¡Hola! El diplomado…" }
 *
 * Con la llave de la API (CRM_API_KEYS), igual que el resto de /api/v1.
 */

export const dynamic = "force-dynamic";

export const POST = manejar(async (req: NextRequest) => {
  const paso = abrir(req.headers);
  if (paso instanceof NextResponse) return paso;
  const { supabase } = paso;

  const d = await cuerpo(req);
  if (!d) return falla(400, "cuerpo_invalido", "El cuerpo tiene que ser un objeto JSON.");

  const conversacionId = entero(d.conversacion_id);
  const sugerido = texto(d.texto ?? d.respuesta);
  if (conversacionId == null) return falla(400, "falta_conversacion", "Falta «conversacion_id».");
  if (!sugerido) return falla(400, "falta_texto", "Falta «texto» con la respuesta sugerida.");

  // Si mientras n8n pensaba alguien cambió el chat de modo, la sugerencia ya
  // no tiene a quién servirle: no se guarda.
  const { data: conv } = await supabase
    .from("conversaciones")
    .select("id, agente_modo")
    .eq("id", conversacionId)
    .maybeSingle();
  if (!conv) return falla(404, "sin_conversacion", `No existe la conversación ${conversacionId}.`);
  if ((conv as { agente_modo: string | null }).agente_modo !== "sugerencias") {
    return ok({ ok: true, guardada: false, motivo: "el chat ya no está en modo Sugerencias" });
  }

  // Una sola pendiente por chat: la nueva reemplaza a la anterior.
  await supabase
    .from("agente_sugerencias")
    .update({ estado: "descartada", resuelto_en: new Date().toISOString() })
    .eq("conversacion_id", conversacionId)
    .eq("estado", "pendiente");

  const { data, error } = await supabase
    .from("agente_sugerencias")
    .insert({ conversacion_id: conversacionId, mensaje_id: entero(d.mensaje_id), texto: sugerido.slice(0, 4000) })
    .select("id")
    .single();
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") {
      return falla(503, "sin_configurar", "Falta correr la migración del modo del agente.");
    }
    return falla(500, "no_se_guardo", error.message);
  }
  return ok({ ok: true, guardada: true, id: (data as { id: number }).id }, 201);
});

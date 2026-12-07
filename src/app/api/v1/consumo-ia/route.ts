import { NextResponse, type NextRequest } from "next/server";

import { abrir, cuerpo, decimal, entero, falla, manejar, ok, texto } from "@/lib/api/http";

/**
 * POST /api/v1/consumo-ia — n8n avisa cuántos tokens gastó una llamada a la IA.
 *
 * Pedido el 07/12/2026 para el módulo «Consumo y costos»: el agente vive en n8n
 * y el CRM no tenía forma de saber cuánto gastaba. En cada workflow, después del
 * nodo de la IA, se agrega un HTTP Request a esta dirección con la llave de la
 * API (la misma de CRM_API_KEYS).
 *
 * Acepta tres formas, para que en n8n alcance con pasar lo que devolvió el
 * modelo sin armar nada:
 *
 *   { "modelo": "gpt-4o-mini", "tokens_entrada": 812, "tokens_salida": 96,
 *     "flujo": "Agente LAC", "costo_usd": 0.00018, "conversacion_id": 123 }
 *
 *   { "model": "gpt-4o-mini", "usage": { "prompt_tokens": 812, "completion_tokens": 96 } }   (OpenAI)
 *   { "model": "claude-…",    "usage": { "input_tokens": 812,  "output_tokens": 96 } }       (Anthropic)
 *
 * También acepta una lista de esas cosas, para mandar varias llamadas juntas.
 */

export const dynamic = "force-dynamic";

interface Fila {
  modelo: string;
  tokens_entrada: number;
  tokens_salida: number;
  flujo: string | null;
  costo_usd: number | null;
  conversacion_id: number | null;
  en: string | null;
}

function leer(d: Record<string, unknown>): Fila | string {
  const uso = (d.usage ?? d.uso ?? {}) as Record<string, unknown>;
  const modelo = texto(d.modelo) ?? texto(d.model);
  if (!modelo) return "Falta «modelo» (o «model»).";
  const entrada =
    entero(d.tokens_entrada) ?? entero(uso.prompt_tokens) ?? entero(uso.input_tokens) ?? entero(uso.promptTokens);
  const salida =
    entero(d.tokens_salida) ?? entero(uso.completion_tokens) ?? entero(uso.output_tokens) ?? entero(uso.completionTokens);
  if (entrada == null && salida == null) return "Faltan los tokens: «tokens_entrada» y «tokens_salida», o «usage».";
  if ((entrada ?? 0) < 0 || (salida ?? 0) < 0) return "Los tokens no pueden ser negativos.";
  const costo = decimal(d.costo_usd);
  const en = texto(d.en);
  if (en && Number.isNaN(Date.parse(en))) return `No se entiende la fecha «${en}». Usá formato ISO.`;
  return {
    modelo: modelo.slice(0, 120),
    tokens_entrada: entrada ?? 0,
    tokens_salida: salida ?? 0,
    flujo: texto(d.flujo)?.slice(0, 120) ?? null,
    costo_usd: costo != null && costo >= 0 ? costo : null,
    conversacion_id: entero(d.conversacion_id),
    en,
  };
}

export const POST = manejar(async (req: NextRequest) => {
  const paso = abrir(req.headers);
  if (paso instanceof NextResponse) return paso;
  const { supabase, identidad } = paso;

  let crudo: unknown;
  try {
    crudo = await req.clone().json();
  } catch {
    crudo = await cuerpo(req);
  }
  const lista = Array.isArray(crudo) ? crudo : crudo && typeof crudo === "object" ? [crudo] : null;
  if (!lista || lista.length === 0) return falla(400, "cuerpo_invalido", "El cuerpo tiene que ser un objeto JSON o una lista.");
  if (lista.length > 500) return falla(400, "demasiados", "Como mucho 500 llamadas por envío.");

  const filas: (Fila & { fuente: string })[] = [];
  for (const [i, x] of lista.entries()) {
    if (!x || typeof x !== "object") return falla(400, "cuerpo_invalido", `El elemento ${i} no es un objeto.`);
    const f = leer(x as Record<string, unknown>);
    if (typeof f === "string") return falla(400, "dato_invalido", lista.length > 1 ? `Elemento ${i}: ${f}` : f);
    filas.push({ ...f, fuente: identidad.nombre });
  }

  const { error } = await supabase
    .from("consumo_ia")
    .insert(filas.map(({ en, ...resto }) => (en ? { ...resto, en } : resto)));
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") {
      return falla(503, "sin_configurar", "Falta correr la migración del consumo en esta base.");
    }
    return falla(500, "no_se_guardo", error.message);
  }
  return ok({ ok: true, guardadas: filas.length }, 201);
});

import "server-only";

import { env, marcaDelPedido } from "@/lib/marca/servidor";
import { leerDeMeta, textoLimpio } from "@/lib/meta/cuentaDeLaMarca";
import { baseDeGraph, VERSION_DE_GRAPH } from "@/lib/whatsapp/enviar";

/**
 * EL LÍMITE DE META, LEÍDO EN VIVO (18/12/2026)
 * ==========================================================================
 *
 * Pedido: saber si se puede mandar un masivo grande sin tener que entrar a
 * WhatsApp Manager. Hasta hoy el tope del día estaba escrito a mano en
 * @/lib/envios (`TOPE_DIARIO`, comprobado el 2/9/2026): si Meta subía o bajaba
 * el nivel, el CRM no se enteraba.
 *
 * Ahora se le pregunta al número de WhatsApp de la marca:
 *
 *   - el límite de conversaciones que puede iniciar en 24 horas
 *     (`whatsapp_business_manager_messaging_limit`, el campo nuevo, y si Meta
 *     no lo conoce, `messaging_limit_tier`, el de antes);
 *   - la calidad del número (verde, amarilla o roja).
 *
 * Se guarda diez minutos para no preguntar en cada pantalla. Si Meta no
 * contesta, queda `null` y el CRM sigue con el número escrito a mano.
 *
 * El token va en la cabecera y nunca sale del servidor.
 */

export type Calidad = "verde" | "amarilla" | "roja" | "desconocida";

export interface LimiteDeMeta {
  /** Conversaciones por 24 h. `Infinity` si Meta dice «ilimitado». */
  tope: number;
  /** Lo que dice Meta tal cual, p. ej. «TIER_2K». */
  nivel: string;
  calidad: Calidad;
  numero: string | null;
  nombre: string | null;
  /** Cuándo se le preguntó a Meta (ISO). */
  leidoEn: string;
}

const DIEZ_MINUTOS = 10 * 60 * 1000;
const guardado = new Map<string, { hasta: number; valor: LimiteDeMeta | null }>();

/** «TIER_2K» → 2000, «TIER_250» → 250, «TIER_UNLIMITED» → Infinity. */
export function topeDelNivel(nivel: string): number | null {
  const n = nivel.toUpperCase();
  if (n.includes("UNLIMITED")) return Infinity;
  const m = n.match(/(\d+(?:\.\d+)?)\s*(K|M)?\b/);
  if (!m) return null;
  const base = Number(m[1]);
  const por = m[2] === "M" ? 1_000_000 : m[2] === "K" ? 1000 : 1;
  return Number.isFinite(base) ? Math.round(base * por) : null;
}

function calidadDe(v: unknown): Calidad {
  const c = String(v ?? "").toUpperCase();
  if (c === "GREEN" || c === "HIGH") return "verde";
  if (c === "YELLOW" || c === "MEDIUM") return "amarilla";
  if (c === "RED" || c === "LOW") return "roja";
  return "desconocida";
}

/** El nivel, venga como texto o dentro de un objeto. */
function nivelDe(v: unknown): string | null {
  if (typeof v === "string") return textoLimpio(v);
  if (v && typeof v === "object") {
    for (const x of Object.values(v as Record<string, unknown>)) {
      const t = nivelDe(x);
      if (t && /TIER|UNLIMITED|\d/i.test(t)) return t;
    }
  }
  return null;
}

async function preguntar(): Promise<LimiteDeMeta | null> {
  const token = env("WHATSAPP_TOKEN");
  const numero = env("WHATSAPP_PHONE_NUMBER_ID");
  if (!token || !numero) return null;

  const url = (campos: string) =>
    `${baseDeGraph()}/${VERSION_DE_GRAPH}/${encodeURIComponent(numero)}?fields=${campos}`;
  const comunes = "quality_rating,display_phone_number,verified_name";

  // Primero con el campo nuevo; si Meta no lo acepta, con el de antes.
  let r = await leerDeMeta(url(`whatsapp_business_manager_messaging_limit,messaging_limit_tier,${comunes}`), token);
  if (!r) r = await leerDeMeta(url(`messaging_limit_tier,${comunes}`), token);
  if (!r) return null;

  const nivel = nivelDe(r.whatsapp_business_manager_messaging_limit) ?? nivelDe(r.messaging_limit_tier);
  const tope = nivel ? topeDelNivel(nivel) : null;
  if (!nivel || tope == null) {
    console.warn("[límite de Meta] Meta contestó sin un nivel que se entienda");
    return null;
  }
  return {
    tope,
    nivel,
    calidad: calidadDe(r.quality_rating),
    numero: textoLimpio(r.display_phone_number),
    nombre: textoLimpio(r.verified_name),
    leidoEn: new Date().toISOString(),
  };
}

/** El límite del número de la marca del pedido. `forzar` salta la memoria. */
export async function limiteDeMeta(forzar = false): Promise<LimiteDeMeta | null> {
  const clave = marcaDelPedido();
  const ya = guardado.get(clave);
  if (!forzar && ya && ya.hasta > Date.now()) return ya.valor;
  let valor: LimiteDeMeta | null = null;
  try {
    valor = await preguntar();
  } catch (e) {
    console.warn(`[límite de Meta] ${e instanceof Error ? e.message : String(e)}`);
  }
  // Sin respuesta se vuelve a probar al minuto, no a los diez.
  guardado.set(clave, { hasta: Date.now() + (valor ? DIEZ_MINUTOS : 60_000), valor });
  return valor;
}

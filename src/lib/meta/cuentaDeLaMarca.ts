import "server-only";

/**
 * Con qué cuenta habla el CRM en cada red (17/12/2026).
 *
 * Pedido para los videos de la revisión de Meta: que en la bandeja, junto a
 * «Instagram» y «Messenger», se vea la cuenta de la marca —el @usuario de
 * Instagram y el nombre de la Página—, así el revisor ve con qué cuenta se
 * está trabajando sin salir del CRM. Es justo lo que pide demostrar
 * `instagram_basic`: que la app lee el @usuario de la cuenta conectada.
 *
 * ============================================================================
 * SE PREGUNTA A META, PERO POCO
 * ============================================================================
 *
 * La cuenta casi nunca cambia, y la bandeja se abre muchas veces por día. Por
 * eso la respuesta se guarda en la memoria del servidor seis horas; si Meta no
 * contesta, se vuelve a intentar a los diez minutos, no en cada carga. Un
 * error acá nunca rompe nada: la fila se ve como antes, sin la cuenta.
 *
 * Se puede fijar a mano con una variable (`INSTAGRAM_USUARIO`,
 * `MESSENGER_NOMBRE_PAGINA`) y entonces no se pregunta nada.
 */

const SEIS_HORAS = 6 * 60 * 60 * 1000;
const DIEZ_MINUTOS = 10 * 60 * 1000;

const guardado = new Map<string, { hasta: number; valor: string | null }>();

/** La pregunta a Meta, con su respuesta guardada. `clave` identifica la cuenta. */
export async function preguntarConMemoria(
  clave: string,
  preguntar: () => Promise<string | null>,
): Promise<string | null> {
  const ya = guardado.get(clave);
  if (ya && ya.hasta > Date.now()) return ya.valor;

  let valor: string | null = null;
  try {
    valor = await preguntar();
  } catch (e) {
    console.warn(`[cuenta de la marca] ${e instanceof Error ? e.message : String(e)}`);
  }
  guardado.set(clave, {
    hasta: Date.now() + (valor ? SEIS_HORAS : DIEZ_MINUTOS),
    valor,
  });
  return valor;
}

/** Un GET a Meta que devuelve el JSON o null, con un tope de cuatro segundos. */
export async function leerDeMeta(
  url: string,
  token: string,
): Promise<Record<string, unknown> | null> {
  const r = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(4000),
    cache: "no-store",
  });
  const cuerpo = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (!r.ok) {
    // El motivo de Meta, sin el token (va en la cabecera, no en la dirección),
    // para poder saber en los registros por qué una cuenta no se muestra.
    const error = (cuerpo?.error ?? null) as Record<string, unknown> | null;
    const sinConsulta = url.replace(/\?.*$/, "");
    console.warn(
      `[cuenta de la marca] Meta contestó ${r.status} a ${sinConsulta}: ${String(error?.message ?? "sin detalle")}`,
    );
    return null;
  }
  return cuerpo;
}

export const textoLimpio = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;

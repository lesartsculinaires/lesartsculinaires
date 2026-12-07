import "server-only";

import { env } from "@/lib/marca/servidor";

/**
 * Lo que se lee afuera del CRM: Netlify y n8n, por su API.
 *
 * Las dos son OPCIONALES. Sin sus variables el módulo sigue andando y dice qué
 * falta poner; con ellas, cada vez que un administrador abre el módulo o toca
 * «Actualizar» se guarda la medida del día en `consumo_medidas`.
 *
 *   NETLIFY_API_TOKEN   Token personal de Netlify (User settings → Applications).
 *   NETLIFY_TEAM_SLUG   El equipo, tal como aparece en la dirección de Netlify.
 *   N8N_API_URL         La dirección de n8n, sin /api al final.
 *   N8N_API_KEY         n8n → Settings → n8n API.
 *
 * Se leen con `env()`, así que en crm-peñagroup van con prefijo (LAC_ / HC_).
 */

export interface Medida {
  herramienta: string;
  metrica: string;
  valor: number;
  /** Para lo que se mide por día (ejecuciones de n8n), el día; si no, hoy. */
  dia?: string;
}

export interface Lectura {
  medidas: Medida[];
  /** Límite que informa la propia herramienta, si lo dice. */
  limites: Record<string, Record<string, number>>;
  faltan: string[];
  errores: string[];
}

const ESPERA_MS = 12_000;

async function pedir(url: string, cabeceras: Record<string, string>): Promise<unknown> {
  const r = await fetch(url, { headers: cabeceras, cache: "no-store", signal: AbortSignal.timeout(ESPERA_MS) });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
  return r.json();
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

async function netlify(l: Lectura): Promise<void> {
  const token = env("NETLIFY_API_TOKEN");
  const equipo = env("NETLIFY_TEAM_SLUG");
  if (!token || !equipo) {
    l.faltan.push("NETLIFY_API_TOKEN y NETLIFY_TEAM_SLUG");
    return;
  }
  const h = { Authorization: `Bearer ${token}` };
  const base = "https://api.netlify.com/api/v1";

  try {
    const bw = (await pedir(`${base}/accounts/${encodeURIComponent(equipo)}/bandwidth`, h)) as Record<string, unknown>;
    const usado = num(bw.used);
    const incluido = num(bw.included);
    if (usado != null) l.medidas.push({ herramienta: "netlify", metrica: "ancho_de_banda_gb", valor: usado / 1024 ** 3 });
    if (incluido != null && incluido > 0) {
      (l.limites.netlify ??= {}).ancho_de_banda_gb = incluido / 1024 ** 3;
    }
  } catch (e) {
    l.errores.push(`Netlify, ancho de banda: ${(e as Error).message}`);
  }

  try {
    const st = (await pedir(`${base}/${encodeURIComponent(equipo)}/builds/status`, h)) as Record<string, unknown>;
    const min = (st.minutes ?? {}) as Record<string, unknown>;
    const actual = num(min.current);
    const incluidos = num(min.included_minutes_with_packs) ?? num(min.included_minutes);
    if (actual != null) l.medidas.push({ herramienta: "netlify", metrica: "minutos_build", valor: actual });
    if (incluidos != null && incluidos > 0) (l.limites.netlify ??= {}).minutos_build = incluidos;
  } catch (e) {
    l.errores.push(`Netlify, minutos de build: ${(e as Error).message}`);
  }
}

/**
 * Las ejecuciones de n8n desde `desde`, contadas por día.
 *
 * La API devuelve de a 250, de la más nueva a la más vieja; se pide hasta pasar
 * la fecha o hasta un tope de páginas, para no colgar la pantalla con una
 * instancia enorme. Si se llega al tope se dice.
 */
async function n8n(l: Lectura, desde: string): Promise<void> {
  const url = (env("N8N_API_URL") ?? "").replace(/\/+$/, "").replace(/\/api(\/v1)?$/, "");
  const llave = env("N8N_API_KEY");
  if (!url || !llave) {
    l.faltan.push("N8N_API_URL y N8N_API_KEY");
    return;
  }
  const porDia = new Map<string, { total: number; errores: number }>();
  let cursor: string | null = null;
  let paginas = 0;
  const TOPE = 60;
  const limiteFecha = Date.parse(`${desde}T00:00:00-06:00`);

  try {
    for (;;) {
      paginas += 1;
      const q = new URLSearchParams({ limit: "250" });
      if (cursor) q.set("cursor", cursor);
      const r = (await pedir(`${url}/api/v1/executions?${q}`, { "X-N8N-API-KEY": llave })) as {
        data?: { startedAt?: string; status?: string }[];
        nextCursor?: string | null;
      };
      let pasamos = false;
      for (const e of r.data ?? []) {
        const t = e.startedAt ? Date.parse(e.startedAt) : NaN;
        if (!Number.isFinite(t)) continue;
        if (t < limiteFecha) {
          pasamos = true;
          continue;
        }
        const dia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/El_Salvador" }).format(new Date(t));
        const c = porDia.get(dia) ?? { total: 0, errores: 0 };
        c.total += 1;
        if (e.status === "error" || e.status === "crashed") c.errores += 1;
        porDia.set(dia, c);
      }
      cursor = r.nextCursor ?? null;
      if (pasamos || !cursor) break;
      if (paginas >= TOPE) {
        l.errores.push(`n8n: se contaron ${TOPE * 250} ejecuciones y se cortó; el total real es mayor.`);
        break;
      }
    }
  } catch (e) {
    l.errores.push(`n8n: ${(e as Error).message}`);
    return;
  }

  for (const [dia, c] of porDia) {
    l.medidas.push({ herramienta: "n8n", metrica: "ejecuciones", valor: c.total, dia });
    l.medidas.push({ herramienta: "n8n", metrica: "ejecuciones_con_error", valor: c.errores, dia });
  }
}

export async function leerHerramientas(desde: string): Promise<Lectura> {
  const l: Lectura = { medidas: [], limites: {}, faltan: [], errores: [] };
  await Promise.all([netlify(l), n8n(l, desde)]);
  return l;
}

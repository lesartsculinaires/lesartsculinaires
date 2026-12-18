"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  cambiarModoAgente,
  resolverSugerencia,
  sugerenciaDelChat,
  type ModoAgente,
  type Sugerencia,
} from "@/app/agente-actions";
import { useT } from "@/lib/i18n/idioma";
import { T } from "@/lib/theme";

/**
 * El botón de modos del agente, como el de Meta (pedido el 10/12/2026).
 *
 *   Mi respuesta    No hay asistencia de la IA.
 *   Sugerencias     La IA sugiere, tú envías.
 *   Agente de IA    La IA escribe y envía mensajes por ti.
 *
 * Va justo arriba de la caja de texto, que es donde se decide quién contesta.
 * En «Sugerencias», la última respuesta que armó la IA aparece acá con
 * «Usar» (la pasa a la caja para revisarla y mandarla) y «Descartar».
 */

const OPCIONES: { modo: ModoAgente; titulo: string; detalle: string; icono: string }[] = [
  { modo: "manual", titulo: "Mi respuesta", detalle: "No hay asistencia de la IA.", icono: "M4 20l4-1 11-11-3-3L5 16l-1 4zM14 6l3 3" },
  {
    modo: "sugerencias",
    titulo: "Sugerencias",
    detalle: "La IA sugiere, tú envías",
    icono: "M4 20l4-1 9-9-3-3-9 9-1 4zM12 9l3 3M18 14v4M16 16h4",
  },
  {
    modo: "agente",
    titulo: "Agente de IA",
    detalle: "La IA escribe y envía mensajes por ti",
    icono: "M10 4l1.5 4L15 9.5 11.5 11 10 15 8.5 11 5 9.5 8.5 8zM17 13l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8zM16 4.5a1.2 1.2 0 1 0 0 .01",
  },
];

function Icono({ d, color }: { d: string; color: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/** El modo que se ve: el agente encendido manda; si no, lo elegido. */
export function modoVisible(c: { agenteActivo?: boolean; agenteModo?: ModoAgente | null }): ModoAgente {
  if (c.agenteActivo) return "agente";
  if (c.agenteModo === "sugerencias") return "sugerencias";
  return "manual";
}

export function ModoDelAgente({
  conversacionId,
  agenteActivo,
  agenteModo,
  accent,
  onCambio,
  onUsar,
}: {
  conversacionId: number;
  agenteActivo: boolean;
  agenteModo: ModoAgente | null;
  accent: string;
  onCambio: () => void;
  /** Pasa el texto sugerido a la caja de texto. */
  onUsar: (texto: string) => void;
}) {
  const t = useT();
  const modo = modoVisible({ agenteActivo, agenteModo });
  const [abierto, setAbierto] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sugerencia, setSugerencia] = useState<Sugerencia | null>(null);
  const caja = useRef<HTMLDivElement>(null);

  const elegir = async (m: ModoAgente) => {
    setAbierto(false);
    if (m === modo) return;
    setGuardando(true);
    setError(null);
    const r = await cambiarModoAgente(conversacionId, m).catch(() => ({ ok: false, error: t("No se pudo hablar con el servidor.") }));
    setGuardando(false);
    if (!r.ok) setError(r.error);
    onCambio();
  };

  // Las sugerencias llegan solas desde n8n: se pregunta cada 6 segundos
  // mientras el chat está en ese modo.
  const leer = useCallback(async () => {
    setSugerencia(await sugerenciaDelChat(conversacionId).catch(() => null));
  }, [conversacionId]);
  useEffect(() => {
    setSugerencia(null);
    if (modo !== "sugerencias") return;
    void leer();
    const reloj = window.setInterval(() => void leer(), 6000);
    return () => window.clearInterval(reloj);
  }, [modo, leer]);

  // Cerrar el menú al tocar afuera.
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => {
      if (caja.current && !caja.current.contains(e.target as Node)) setAbierto(false);
    };
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, [abierto]);

  const actual = OPCIONES.find((o) => o.modo === modo)!;

  return (
    <div data-modo-agente={modo} style={{ borderTop: `1px solid ${T.border}`, padding: "7px 12px", background: T.surface }}>
      <div ref={caja} style={{ position: "relative", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          data-boton-modo
          aria-haspopup="menu"
          aria-expanded={abierto}
          disabled={guardando}
          onClick={() => setAbierto((x) => !x)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "4px 10px",
            borderRadius: 99,
            border: `1px solid ${modo === "agente" ? accent : T.border}`,
            background: modo === "agente" ? accent : T.surface,
            color: modo === "agente" ? "#fff" : T.ink,
            fontSize: 12.5,
            fontWeight: 600,
            cursor: guardando ? "wait" : "pointer",
          }}
        >
          <Icono d={actual.icono} color={modo === "agente" ? "#fff" : T.ink} />
          {guardando ? t("Cambiando…") : t(actual.titulo)}
          <span aria-hidden style={{ fontSize: 10, opacity: 0.8 }}>▾</span>
        </button>
        <span style={{ fontSize: 11.5, color: T.muted }}>{t(actual.detalle)}</span>
        {error && <span style={{ fontSize: 11.5, color: "#9E2F29" }}>{error}</span>}

        {abierto && (
          <div
            role="menu"
            data-menu-modo
            style={{
              position: "absolute",
              bottom: "calc(100% + 6px)",
              left: 0,
              zIndex: 30,
              width: "min(320px, calc(calc(100 * var(--vw, 1vw)) - 40px))",
              background: T.surface,
              border: `1px solid ${T.border}`,
              borderRadius: 12,
              boxShadow: "0 10px 28px rgba(0,0,0,0.16)",
              padding: 6,
            }}
          >
            {OPCIONES.map((o) => (
              <button
                key={o.modo}
                type="button"
                role="menuitemradio"
                aria-checked={o.modo === modo}
                data-opcion-modo={o.modo}
                onClick={() => void elegir(o.modo)}
                style={{
                  display: "flex",
                  gap: 12,
                  alignItems: "flex-start",
                  width: "100%",
                  padding: "10px 10px",
                  border: "none",
                  borderRadius: 8,
                  background: o.modo === modo ? T.paper : "transparent",
                  textAlign: "left",
                  cursor: "pointer",
                  color: T.ink,
                }}
              >
                <span style={{ marginTop: 2 }}>
                  <Icono d={o.icono} color={o.modo === modo ? accent : T.muted} />
                </span>
                <span style={{ flex: 1 }}>
                  <span style={{ display: "block", fontSize: 14, fontWeight: 600 }}>{t(o.titulo)}</span>
                  <span style={{ display: "block", fontSize: 12.5, color: T.muted }}>{t(o.detalle)}</span>
                </span>
                {o.modo === modo && <span aria-hidden style={{ color: accent, fontWeight: 700 }}>✓</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      {modo === "sugerencias" && (
        <div data-sugerencia style={{ marginTop: 7 }}>
          {sugerencia ? (
            <div style={{ border: `1px dashed ${accent}`, borderRadius: 9, padding: "8px 10px", background: T.paper }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: T.muted, marginBottom: 4 }}>✨ {t("Sugerencia de la IA")}</div>
              <div data-texto-sugerido style={{ fontSize: 13, whiteSpace: "pre-wrap", lineHeight: 1.45 }}>{sugerencia.texto}</div>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button
                  type="button"
                  data-usar-sugerencia
                  onClick={() => {
                    onUsar(sugerencia.texto);
                    void resolverSugerencia(sugerencia.id, "usada");
                    setSugerencia(null);
                  }}
                  style={{ padding: "4px 12px", borderRadius: 6, border: `1px solid ${accent}`, background: accent, color: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                >
                  {t("Usar")}
                </button>
                <button
                  type="button"
                  data-descartar-sugerencia
                  onClick={() => {
                    void resolverSugerencia(sugerencia.id, "descartada");
                    setSugerencia(null);
                  }}
                  style={{ padding: "4px 12px", borderRadius: 6, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontSize: 12, cursor: "pointer" }}
                >
                  {t("Descartar")}
                </button>
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 11.5, color: T.faint }}>{t("Cuando el cliente escriba, la sugerencia de la IA aparece acá.")}</div>
          )}
        </div>
      )}
    </div>
  );
}

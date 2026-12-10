"use client";

/**
 * El trabajo comercial del agente IA en el mes (10/12/2026): los leads que
 * recibió, los que pasó a una asesora, cómo está su Pipeline y las ventas
 * cerradas en las que trabajó, separadas en «agente + asesora» y «solo el
 * agente».
 *
 * Va en el Dashboard (debajo del panel de Mathieu) y en el Tablero Comercial.
 * Si no hay agente (HC), si quien mira no tiene permiso o si falta la
 * migración, la base contesta nulo y el panel no aparece.
 */
import { useEffect, useState } from "react";

import { trabajoComercialDelAgente } from "@/app/agente-actions";
import { finDeMes, type CierreDelAgente, type ResumenComercialAgente } from "@/lib/agente/comercial";

const MORADO = "#5B3FC4";
const MORADO_FONDO = "#EEEBFB";
const VERDE = "#1F8A52";
const VERDE_FONDO = "#E6F4EC";
const TINTA = "var(--crm-ink, #141826)";
const SUAVE = "var(--crm-muted, #5B6478)";
const TENUE = "var(--crm-faint, #8A93A6)";
const BORDE = "var(--crm-border, #DADFE8)";
const PISTA = "var(--crm-paper, #EEF1F6)";
const SUPERFICIE = "var(--crm-surface, #FFFFFF)";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const nombreDeMes = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;
const cifra = (n: number) => n.toLocaleString("en-US");
const dinero = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const parte = (n: number, total: number) => (total > 0 ? `${Math.round((n / total) * 100)}% de las ventas del mes` : "sin ventas en el mes");
const fecha = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "");

function Dato({ titulo, valor, nota, dato }: { titulo: string; valor: string; nota?: string; dato: string }) {
  return (
    <div data-dato-agente={dato} style={{ padding: "12px 14px", borderRadius: 10, background: PISTA, display: "flex", flexDirection: "column", gap: 3 }}>
      <span style={{ fontSize: 11.5, color: SUAVE }}>{titulo}</span>
      <span style={{ fontSize: 24, fontWeight: 700, color: TINTA, lineHeight: 1.1 }}>{valor}</span>
      {nota && <span style={{ fontSize: 11, color: TENUE }}>{nota}</span>}
    </div>
  );
}

function Cierre({ titulo, explica, n, monto, total, color, fondo, dato }: {
  titulo: string;
  explica: string;
  n: number;
  monto: number;
  total: number;
  color: string;
  fondo: string;
  dato: string;
}) {
  return (
    <div data-cierres={dato} style={{ padding: "14px 16px", borderRadius: 12, background: fondo, border: `1px solid ${color}33`, display: "flex", flexDirection: "column", gap: 4 }}>
      <span style={{ fontSize: 12.5, fontWeight: 700, color }}>{titulo}</span>
      <span style={{ fontSize: 11.5, color: SUAVE }}>{explica}</span>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginTop: 4, flexWrap: "wrap" }}>
        <span data-cierres-n style={{ fontSize: 30, fontWeight: 800, color: TINTA, lineHeight: 1 }}>{cifra(n)}</span>
        <span style={{ fontSize: 13, color: TINTA }}>{n === 1 ? "venta" : "ventas"} · <b>{dinero(monto)}</b></span>
      </div>
      <span style={{ fontSize: 11, color: TENUE }}>{parte(n, total)}</span>
    </div>
  );
}

export function TrabajoDelAgente({ mes }: { mes: string }) {
  const [datos, setDatos] = useState<{ resumen: ResumenComercialAgente; cierres: CierreDelAgente[] } | null | undefined>(undefined);

  useEffect(() => {
    let vivo = true;
    setDatos(undefined);
    void trabajoComercialDelAgente(mes, finDeMes(mes))
      .then((r) => vivo && setDatos(r))
      .catch(() => vivo && setDatos(null));
    return () => {
      vivo = false;
    };
  }, [mes]);

  if (!datos) return null;
  const { resumen: r, cierres } = datos;
  const enPipeline = r.pipeline.reduce((s, p) => s + p.n, 0);
  const maxEtapa = Math.max(1, ...r.pipeline.map((p) => p.n));

  return (
    <section data-trabajo-agente style={{ background: SUPERFICIE, border: `1px solid ${BORDE}`, borderRadius: 12, padding: 18, marginBottom: 18 }}>
      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: TINTA }}>🤖 {r.nombre} en ventas · {nombreDeMes(mes)}</h3>
      <p style={{ margin: "2px 0 0", fontSize: 12, color: SUAVE }}>
        Los leads que el agente recibió y atendió como asesor, y las ventas cerradas en las que trabajó.
      </p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10, marginTop: 14 }}>
        <Cierre
          dato="agente_asesor"
          titulo="Cierres: agente + asesora"
          explica="El agente atendió y una asesora también escribió en el chat."
          n={r.agenteAsesor.n}
          monto={r.agenteAsesor.monto}
          total={r.total.n}
          color={MORADO}
          fondo={MORADO_FONDO}
        />
        <Cierre
          dato="solo_agente"
          titulo="Cierres: solo el agente"
          explica="Ninguna persona escribió en el chat: el agente lo llevó todo."
          n={r.soloAgente.n}
          monto={r.soloAgente.monto}
          total={r.total.n}
          color={VERDE}
          fondo={VERDE_FONDO}
        />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginTop: 10 }}>
        <Dato dato="asignados" titulo="Leads que recibió" valor={cifra(r.asignados)} nota="del reparto del mes" />
        <Dato dato="traspasados" titulo="Pasados a una asesora" valor={cifra(r.traspasados)} nota="cuando una persona tomó el chat" />
        <Dato dato="pipeline" titulo="En su Pipeline hoy" valor={cifra(enPipeline)} nota="leads abiertos a su nombre" />
        <Dato dato="ventas" titulo="Ventas del mes (todas)" valor={cifra(r.total.n)} nota={dinero(r.total.monto)} />
      </div>

      {r.pipeline.length > 0 && (
        <>
          <h4 style={{ margin: "18px 0 8px", fontSize: 13, fontWeight: 700, color: TINTA }}>Su Pipeline por etapa</h4>
          <div data-pipeline-agente style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {r.pipeline.map((p) => (
              <div key={p.etapa} style={{ display: "grid", gridTemplateColumns: "minmax(90px, 130px) 1fr 40px", gap: 10, alignItems: "center" }}>
                <span style={{ fontSize: 12, color: SUAVE }}>{p.etapa}</span>
                <div style={{ height: 10, borderRadius: 5, background: PISTA, overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${(p.n / maxEtapa) * 100}%`, background: MORADO, borderRadius: 5 }} />
                </div>
                <span style={{ fontSize: 12, color: TINTA, textAlign: "right" }}>{cifra(p.n)}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <h4 style={{ margin: "18px 0 8px", fontSize: 13, fontWeight: 700, color: TINTA }}>Ventas en las que trabajó</h4>
      {cierres.length === 0 ? (
        <p style={{ margin: 0, fontSize: 12.5, color: SUAVE }}>Todavía no hay ventas cerradas este mes en las que haya trabajado el agente.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table data-cierres-lista style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
            <thead>
              <tr style={{ color: SUAVE, textAlign: "left" }}>
                {["Fecha", "Cliente", "Programa", "Monto", "Quién trabajó", "Lead a nombre de"].map((t) => (
                  <th key={t} style={{ padding: "6px 8px", borderBottom: `1px solid ${BORDE}`, fontWeight: 600, whiteSpace: "nowrap" }}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {cierres.map((c) => (
                <tr key={c.oportunidadId} data-cierre={c.tipo}>
                  <td style={{ padding: "6px 8px", borderBottom: `1px solid ${BORDE}`, whiteSpace: "nowrap" }}>{fecha(c.fechaCierre)}</td>
                  <td style={{ padding: "6px 8px", borderBottom: `1px solid ${BORDE}` }}>
                    {c.cliente ?? "—"}
                    {c.codigo && <span style={{ color: TENUE }}> · {c.codigo}</span>}
                  </td>
                  <td style={{ padding: "6px 8px", borderBottom: `1px solid ${BORDE}` }}>{c.programa ?? "—"}</td>
                  <td style={{ padding: "6px 8px", borderBottom: `1px solid ${BORDE}`, whiteSpace: "nowrap" }}>{dinero(c.monto)}</td>
                  <td style={{ padding: "6px 8px", borderBottom: `1px solid ${BORDE}`, whiteSpace: "nowrap" }}>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        padding: "2px 8px",
                        borderRadius: 9,
                        background: c.tipo === "solo_agente" ? VERDE_FONDO : MORADO_FONDO,
                        color: c.tipo === "solo_agente" ? VERDE : MORADO,
                      }}
                    >
                      {c.tipo === "solo_agente" ? "Solo el agente" : "Agente + asesora"}
                    </span>
                  </td>
                  <td style={{ padding: "6px 8px", borderBottom: `1px solid ${BORDE}` }}>{c.vendedor ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

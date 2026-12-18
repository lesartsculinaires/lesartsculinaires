"use client";

import { useCallback, useEffect, useState } from "react";

import { limiteEnVivo, type LimiteEnVivo } from "@/app/envios-actions";
import { enSalvador } from "@/lib/format";
import { MARGEN } from "@/lib/envios";
import { T } from "@/lib/theme";

/**
 * «Límite de Meta», arriba de Envíos (18/12/2026).
 *
 * Para saber si un masivo entra hoy sin entrar a WhatsApp Manager: el límite
 * del número y su calidad, leídos de Meta, lo que ya salió en las últimas 24
 * horas y lo que queda. Ver @/lib/whatsapp/limite.
 */

const CALIDAD: Record<string, { texto: string; color: string; fondo: string; ayuda: string }> = {
  verde: { texto: "Alta", color: "#14532D", fondo: "#E8F6EE", ayuda: "La gente responde bien: se puede mandar con tranquilidad." },
  amarilla: {
    texto: "Media",
    color: "#7A4B00",
    fondo: "#FFF4DB",
    ayuda: "Varias personas bloquearon o reportaron mensajes. Conviene mandar menos y a gente que conoce la escuela.",
  },
  roja: {
    texto: "Baja",
    color: "#9E2F29",
    fondo: "#FDECEA",
    ayuda: "Meta puede bajar el límite. Mejor no mandar masivos hasta que vuelva a amarillo o verde.",
  },
  desconocida: { texto: "Sin dato", color: T.muted, fondo: T.paper, ayuda: "Meta no dijo la calidad del número." },
};

const numero = (n: number) => (Number.isFinite(n) ? n.toLocaleString("es-SV") : "sin tope");

export function LimiteDeMeta() {
  const [datos, setDatos] = useState<LimiteEnVivo | null>(null);
  const [cargando, setCargando] = useState(true);

  const leer = useCallback(async (forzar: boolean) => {
    setCargando(true);
    try {
      setDatos(await limiteEnVivo(forzar));
    } catch {
      setDatos(null);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void leer(false);
  }, [leer]);

  const meta = datos?.meta ?? null;
  const calidad = CALIDAD[meta?.calidad ?? "desconocida"];
  const chip = (color: string, fondo: string) => ({
    display: "inline-block",
    padding: "2px 9px",
    borderRadius: 999,
    fontSize: 11.5,
    fontWeight: 700,
    color,
    background: fondo,
  });

  return (
    <section
      aria-label="Límite de Meta"
      data-limite-meta={meta ? meta.nivel : "sin-respuesta"}
      style={{
        padding: "12px 14px",
        border: `1px solid ${T.border}`,
        borderRadius: 10,
        background: T.surface,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <p style={{ margin: 0, fontSize: 13.5, fontWeight: 700, color: T.ink }}>Límite de WhatsApp (Meta)</p>
        {meta && (
          <span style={{ fontSize: 11.5, color: T.faint }}>
            {meta.nombre ?? ""}
            {meta.numero ? ` · ${meta.numero}` : ""}
          </span>
        )}
        <button
          type="button"
          data-limite-actualizar
          onClick={() => void leer(true)}
          disabled={cargando}
          style={{
            marginLeft: "auto",
            height: 28,
            padding: "0 10px",
            borderRadius: 7,
            fontSize: 12,
            border: `1px solid ${T.border}`,
            background: T.surface,
            color: T.ink,
            cursor: cargando ? "default" : "pointer",
            opacity: cargando ? 0.6 : 1,
          }}
        >
          {cargando ? "Preguntando…" : "Actualizar"}
        </button>
      </div>

      {datos && (
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "flex-end" }}>
          <Dato titulo="Puede iniciar por día" valor={numero(datos.tope)} marca="data-limite-tope" />
          <Dato titulo="Salieron en 24 h" valor={numero(datos.mandadosHoy)} marca="data-limite-hoy" />
          <Dato titulo="Quedan hoy para un masivo" valor={numero(datos.quedanHoy)} marca="data-limite-quedan" fuerte />
          <div>
            <p style={{ margin: "0 0 3px", fontSize: 11, color: T.muted }}>Calidad del número</p>
            <span data-limite-calidad={meta?.calidad ?? "desconocida"} style={chip(calidad.color, calidad.fondo)}>
              {calidad.texto}
            </span>
          </div>
        </div>
      )}

      <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.5, color: T.muted }}>
        {meta ? (
          <>
            {calidad.ayuda} «Quedan hoy» guarda un {Math.round((1 - MARGEN) * 100)} % para lo que contesten las
            asesoras desde el Inbox. Meta cuenta el límite por empresa: si otra marca de la misma cuenta de Meta
            manda un masivo el mismo día, usa parte de este número. Leído de Meta el{" "}
            {enSalvador(new Date(meta.leidoEn), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.
          </>
        ) : datos ? (
          <>
            Meta no contestó ahora, así que se usa el límite anotado a mano ({numero(datos.tope)} por día). Se puede
            revisar en WhatsApp Manager → Números de teléfono → Límite de mensajes.
          </>
        ) : cargando ? (
          "Preguntándole a Meta…"
        ) : (
          "No se pudo leer el límite."
        )}
      </p>
    </section>
  );
}

function Dato({ titulo, valor, marca, fuerte }: { titulo: string; valor: string; marca: string; fuerte?: boolean }) {
  return (
    <div {...{ [marca]: valor }}>
      <p style={{ margin: "0 0 1px", fontSize: 11, color: T.muted }}>{titulo}</p>
      <p style={{ margin: 0, fontSize: fuerte ? 22 : 18, fontWeight: 700, color: T.ink, lineHeight: 1.1 }}>{valor}</p>
    </div>
  );
}

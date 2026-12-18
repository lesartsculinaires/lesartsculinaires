"use client";

import { useEffect, useState } from "react";

import { useT } from "@/lib/i18n/idioma";
import { EVENTO_TAMANO, NIVELES, guardarTamano, tamanoAutomatico, tamanoGuardado } from "@/lib/tamanoDePantalla";

/**
 * «Tamaño: A− 90 % A+ · Auto», en la barra lateral (18/12/2026).
 *
 * Achica o agranda todo el CRM en ESTA computadora, y lo recuerda. «Auto»
 * vuelve al tamaño que el CRM elige según la pantalla. Ver
 * @/lib/tamanoDePantalla.
 */
export function SelectorDeTamano() {
  const t = useT();
  const [estado, setEstado] = useState<{ nivel: number; auto: boolean } | null>(null);

  useEffect(() => {
    const leer = () => {
      const g = tamanoGuardado();
      setEstado({ nivel: g ?? tamanoAutomatico(window.innerWidth, window.innerHeight), auto: g == null });
    };
    leer();
    window.addEventListener("resize", leer);
    window.addEventListener(EVENTO_TAMANO, leer);
    return () => {
      window.removeEventListener("resize", leer);
      window.removeEventListener(EVENTO_TAMANO, leer);
    };
  }, []);

  if (!estado) return null;
  const i = NIVELES.findIndex((n) => n >= estado.nivel);
  const pos = i === -1 ? NIVELES.length - 1 : i;
  const mover = (paso: number) => {
    // Desde un tamaño que no está en la lista, el paso va al vecino real.
    const exacto = NIVELES[pos] === estado.nivel;
    const destino = paso < 0 ? pos - 1 : exacto ? pos + 1 : pos;
    const n = NIVELES[Math.max(0, Math.min(NIVELES.length - 1, destino))];
    guardarTamano(n);
  };

  const boton = (activo: boolean) => ({
    padding: "3px 7px",
    borderRadius: 5,
    border: "1px solid currentColor",
    background: "transparent",
    color: "currentColor",
    cursor: activo ? "pointer" : "default",
    opacity: activo ? 1 : 0.35,
    fontSize: 11.5,
    lineHeight: 1.2,
  });

  return (
    <div
      role="group"
      aria-label={t("Tamaño de la pantalla")}
      data-selector-tamano={estado.nivel}
      data-tamano-auto={estado.auto ? "si" : "no"}
      style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11.5, marginTop: 8, flexWrap: "wrap" }}
    >
      <span style={{ marginRight: 2 }}>{t("Tamaño")}</span>
      <button
        type="button"
        data-tamano-menos
        title={t("Más chico: entra más en la pantalla")}
        disabled={estado.nivel <= NIVELES[0]}
        onClick={() => mover(-1)}
        style={boton(estado.nivel > NIVELES[0])}
      >
        A−
      </button>
      <span style={{ minWidth: 38, textAlign: "center", fontWeight: 700 }}>{estado.nivel} %</span>
      <button
        type="button"
        data-tamano-mas
        title={t("Más grande: se lee mejor")}
        disabled={estado.nivel >= NIVELES[NIVELES.length - 1]}
        onClick={() => mover(1)}
        style={boton(estado.nivel < NIVELES[NIVELES.length - 1])}
      >
        A+
      </button>
      <button
        type="button"
        data-tamano-auto-boton
        aria-pressed={estado.auto}
        title={t("El CRM elige el tamaño según esta pantalla")}
        onClick={() => guardarTamano(null)}
        style={{
          ...boton(true),
          fontWeight: estado.auto ? 700 : 400,
          background: estado.auto ? "rgba(128,128,128,0.18)" : "transparent",
          opacity: estado.auto ? 1 : 0.7,
        }}
      >
        {t("Auto")}
      </button>
    </div>
  );
}

"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { T } from "@/lib/theme";

/**
 * Los envíos masivos en segundo plano (pedido el 08/12/2026).
 *
 * ============================================================================
 * POR QUÉ
 * ============================================================================
 *
 * El bucle que manda las tandas vivía en la ventana de «Escribirles por
 * WhatsApp», y mientras mandaba la ventana no se dejaba cerrar: con una campaña
 * de trescientos, quien la lanzaba se quedaba mirando la barra varios minutos
 * sin poder hacer otra cosa.
 *
 * Ahora el bucle vive acá, en un contexto que envuelve TODO el CRM. La ventana
 * lo lanza y se cierra; se puede ir a la bandeja, al pipeline o a donde sea, y
 * el envío sigue. Abajo a la derecha queda la barra, y al terminar avisa —con
 * una notificación del sistema si el navegador lo permite—.
 *
 * ============================================================================
 * LO QUE NO CAMBIA
 * ============================================================================
 *
 * Sigue siendo el navegador quien pide las tandas, porque una función de
 * Netlify tiene diez segundos. Si se cierra la pestaña o se recarga la página,
 * el envío se detiene donde estaba —cada destinatario se marca al salir, así
 * que nadie recibe dos veces— y en Envíos queda «Seguir mandando». Por eso,
 * mientras haya uno en curso, el navegador pregunta antes de cerrar la pestaña.
 */

export interface TandaHecha {
  ok: boolean;
  error: string | null;
  enviados: number;
  fallidos: number;
  faltan: number;
}

export interface EnvioEnCurso {
  envioId: number;
  nombre: string;
  /** Cuántos había que mandar al arrancar esta corrida. */
  total: number;
  hechos: number;
  fallidos: number;
  estado: "mandando" | "terminado" | "detenido";
  /** El resumen al terminar, o el motivo si se detuvo. */
  mensaje: string | null;
}

interface Lanzamiento {
  envioId: number;
  nombre: string;
  total: number;
  /** Una tanda: `mandarTanda` la primera vez, `reanudarTanda` al seguir. */
  paso: () => Promise<TandaHecha>;
  /** Cuántos se pueden mandar hoy como mucho (el tope de Meta). */
  tope?: number;
  /** Se agrega al resumen final («quedaron a tu nombre…»). */
  nota?: string;
  alTerminar?: () => void;
}

interface Contexto {
  envios: EnvioEnCurso[];
  lanzar: (l: Lanzamiento) => boolean;
  enCurso: (envioId: number) => EnvioEnCurso | null;
  cerrar: (envioId: number) => void;
}

const Ctx = createContext<Contexto | null>(null);

export function useEnviosEnSegundoPlano(): Contexto {
  const c = useContext(Ctx);
  if (!c) throw new Error("useEnviosEnSegundoPlano fuera de EnviosEnSegundoPlano");
  return c;
}

/** Igual que el hook, pero sin explotar donde no hay proveedor (pruebas, pantallas sueltas). */
export function useEnviosEnSegundoPlanoSiHay(): Contexto | null {
  return useContext(Ctx);
}

function avisarAlSistema(titulo: string, cuerpo: string) {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    new Notification(titulo, { body: cuerpo, tag: `envio-${titulo}` });
  } catch {
    // Sin notificaciones del sistema queda el aviso de la pantalla.
  }
}

export function EnviosEnSegundoPlano({
  children,
  onVerEnvios,
}: {
  children: ReactNode;
  /** Lleva al módulo Envíos desde el aviso. */
  onVerEnvios?: () => void;
}) {
  const [envios, setEnvios] = useState<EnvioEnCurso[]>([]);
  const corriendo = useRef(new Set<number>());

  const actualizar = useCallback((envioId: number, cambio: Partial<EnvioEnCurso>) => {
    setEnvios((xs) => xs.map((e) => (e.envioId === envioId ? { ...e, ...cambio } : e)));
  }, []);

  const lanzar = useCallback(
    (l: Lanzamiento): boolean => {
      if (corriendo.current.has(l.envioId)) return false;
      corriendo.current.add(l.envioId);

      // Se pide ahora, que es cuando hubo un clic: los navegadores sólo dejan
      // pedir permiso en respuesta a algo que hizo la persona.
      try {
        if (typeof Notification !== "undefined" && Notification.permission === "default") {
          void Notification.requestPermission().catch(() => {});
        }
      } catch {
        // Ídem.
      }

      setEnvios((xs) => [
        ...xs.filter((e) => e.envioId !== l.envioId),
        { envioId: l.envioId, nombre: l.nombre, total: l.total, hechos: 0, fallidos: 0, estado: "mandando", mensaje: null },
      ]);

      void (async () => {
        let hechos = 0;
        let fallidos = 0;
        let motivo: string | null = null;
        let porTope = false;
        try {
          // Un tope de vueltas por si algo devolviera siempre lo mismo.
          for (let vuelta = 0; vuelta < 500; vuelta++) {
            const r = await l.paso();
            hechos += r.enviados;
            fallidos += r.fallidos;
            actualizar(l.envioId, { hechos, fallidos });
            if (!r.ok) {
              motivo = r.error;
              break;
            }
            if (r.faltan === 0) break;
            if (r.enviados === 0 && r.fallidos === 0) break;
            if (l.tope != null && hechos >= l.tope) {
              porTope = true;
              break;
            }
          }
        } catch (e) {
          motivo =
            "Se cortó la comunicación con el servidor" +
            (e instanceof Error && e.message ? ` (${e.message})` : "") +
            ". Lo que salió, salió: en Envíos, «Seguir mandando» sigue desde donde quedó.";
        } finally {
          corriendo.current.delete(l.envioId);
        }

        const resumen =
          `${hechos} ${hechos === 1 ? "mensaje enviado" : "mensajes enviados"}` +
          (fallidos > 0 ? `, ${fallidos} no llegaron` : "") +
          "." +
          (porTope
            ? " Se llegó al tope que Meta deja por día: el resto quedó pendiente para reanudar mañana desde Envíos."
            : "") +
          (motivo ? ` ${motivo}` : "") +
          (l.nota ? ` ${l.nota}` : "");
        const detenido = motivo != null || porTope;
        actualizar(l.envioId, { hechos, fallidos, estado: detenido ? "detenido" : "terminado", mensaje: resumen });
        avisarAlSistema(
          detenido ? `El envío «${l.nombre}» se detuvo` : `Terminó el envío «${l.nombre}»`,
          resumen,
        );
        l.alTerminar?.();
      })();
      return true;
    },
    [actualizar],
  );

  const enCurso = useCallback((envioId: number) => envios.find((e) => e.envioId === envioId) ?? null, [envios]);
  const cerrar = useCallback((envioId: number) => setEnvios((xs) => xs.filter((e) => e.envioId !== envioId)), []);

  // Cerrar la pestaña con un envío a la mitad lo detiene: se pregunta antes.
  const hayAlguno = envios.some((e) => e.estado === "mandando");
  useEffect(() => {
    if (!hayAlguno) return;
    const antes = (ev: BeforeUnloadEvent) => {
      ev.preventDefault();
      ev.returnValue = "";
    };
    window.addEventListener("beforeunload", antes);
    return () => window.removeEventListener("beforeunload", antes);
  }, [hayAlguno]);

  return (
    <Ctx.Provider value={{ envios, lanzar, enCurso, cerrar }}>
      {children}
      {envios.length > 0 && (
        <div
          data-envios-en-curso
          role="status"
          style={{
            position: "fixed",
            right: 16,
            bottom: 16,
            zIndex: 80,
            width: "min(340px, calc(calc(100 * var(--vw, 1vw)) - 32px))",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {envios.map((e) => (
            <TarjetaFlotante key={e.envioId} e={e} onCerrar={() => cerrar(e.envioId)} onVerEnvios={onVerEnvios} />
          ))}
        </div>
      )}
    </Ctx.Provider>
  );
}

export function BarraDeEnvio({ hechos, fallidos, total, color }: { hechos: number; fallidos: number; total: number; color: string }) {
  const ok = total > 0 ? Math.min(1, hechos / total) : 0;
  const mal = total > 0 ? Math.min(1 - ok, fallidos / total) : 0;
  return (
    <div data-barra-envio style={{ height: 8, borderRadius: 99, background: T.paper, overflow: "hidden", display: "flex" }}>
      <div style={{ width: `${ok * 100}%`, background: color, transition: "width .4s" }} />
      <div style={{ width: `${mal * 100}%`, background: "#B42318", transition: "width .4s" }} />
    </div>
  );
}

function TarjetaFlotante({ e, onCerrar, onVerEnvios }: { e: EnvioEnCurso; onCerrar: () => void; onVerEnvios?: () => void }) {
  const color = e.estado === "detenido" ? "#B54708" : "var(--crm-acento)";
  return (
    <div
      data-envio-flotante={e.envioId}
      data-estado-envio={e.estado}
      style={{
        background: T.surface,
        border: `1px solid ${T.border}`,
        borderRadius: 10,
        padding: 12,
        boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
        fontSize: 12.5,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <strong style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {e.estado === "mandando" ? "Enviando" : e.estado === "terminado" ? "Envío terminado" : "Envío detenido"} · {e.nombre}
        </strong>
        {e.estado !== "mandando" && (
          <button type="button" aria-label="Cerrar aviso" onClick={onCerrar} style={{ border: "none", background: "transparent", cursor: "pointer", color: T.muted, fontSize: 15, lineHeight: 1 }}>
            ×
          </button>
        )}
      </div>
      <div style={{ margin: "8px 0 6px" }}>
        <BarraDeEnvio hechos={e.hechos} fallidos={e.fallidos} total={e.total} color={color} />
      </div>
      <div style={{ color: T.muted }}>
        {e.hechos + e.fallidos} de {e.total}
        {e.fallidos > 0 ? ` · ${e.fallidos} no llegaron` : ""}
        {e.estado === "mandando" ? " · podés seguir trabajando" : ""}
      </div>
      {e.mensaje && <div data-resumen-envio style={{ marginTop: 6, lineHeight: 1.45 }}>{e.mensaje}</div>}
      {e.estado !== "mandando" && onVerEnvios && (
        <button
          type="button"
          onClick={() => {
            onVerEnvios();
            onCerrar();
          }}
          style={{ marginTop: 8, padding: "4px 10px", borderRadius: 6, border: `1px solid ${T.border}`, background: T.surface, cursor: "pointer", fontSize: 12, fontWeight: 600, color: T.ink }}
        >
          Ver en Envíos
        </button>
      )}
    </div>
  );
}

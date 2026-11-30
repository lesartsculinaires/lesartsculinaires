import type { Metadata } from "next";

import { marcaDelPedido } from "@/lib/marca/servidor";
import { MARCAS } from "@/lib/marcas";
import { leerRecibo, type Recibo } from "@/lib/supabase/recibo";

/** Cada apertura se cuenta y el detalle puede haber cambiado: nunca de caché. */
export const dynamic = "force-dynamic";

/**
 * Que ningún buscador lo indexe.
 *
 * Un enlace con el teléfono y el monto de una persona no tiene por qué
 * aparecer en Google. El token ya lo hace imposible de adivinar, pero basta con
 * que alguien lo pegue en un lugar público para que un rastreador lo siga.
 */
export const metadata: Metadata = {
  title: "Detalle de inscripción",
  robots: { index: false, follow: false, nocache: true },
};

/**
 * El recibo que abre el área académica.
 *
 * Es texto plano a propósito: se lee en el celular, se copia a mano al sistema
 * de cobro y se imprime sin que se descuadre. No hay botones ni nada que
 * apretar; lo único que tiene que hacer esta página es decir a quién cobrarle
 * y cuánto, sin ambigüedad.
 */
export default async function PaginaRegistro({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const { estado, recibo } = await leerRecibo(token);

  if (estado !== "ok" || !recibo) {
    return <Aviso estado={estado} />;
  }

  return <ReciboImpreso recibo={recibo} />;
}

const HOJA: React.CSSProperties = {
  maxWidth: 560,
  margin: "0 auto",
  padding: "32px 20px 60px",
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  fontSize: 14,
  lineHeight: 1.65,
  color: "#111",
  background: "#fff",
};

function ReciboImpreso({ recibo: r }: { recibo: Recibo }) {
  // Menor de 18: los datos del responsable son parte de lo que académica
  // necesita para inscribir, no un adorno.
  const esMenor = r.edad != null && r.edad < 18;

  /*
   * El monto de este pago. Si ventas no lo cargó aparte, el de la venta
   * cerrada: es lo que el link decía antes, y mejor eso que un hueco.
   */
  const monto = r.montoPago ?? r.valor;

  /*
   * El país va pegado a la dirección cuando lo hay (alumnos del extranjero).
   * Se había pedido aparte porque «Extranjero» solo no distingue Guatemala de
   * España; en la ficha nueva no tiene línea propia, así que viaja acá.
   */
  const direccion =
    r.direccion && r.pais && !r.direccion.toLowerCase().includes(r.pais.toLowerCase())
      ? `${r.direccion} (${r.pais})`
      : (r.direccion ?? r.pais ?? "—");

  return (
    <main style={HOJA}>
      <Titulo>{MARCAS[marcaDelPedido()].rotulo}</Titulo>
      <p style={{ margin: "0 0 18px", textAlign: "center" }}>DETALLE DE INSCRIPCIÓN</p>

      {/* La referencia: con qué se busca esta inscripción en el CRM y en el
          archivo de la escuela, y qué programa es. Arriba y chica, para que lo
          principal sea la ficha. */}
      <p style={{ margin: "0 0 2px", fontSize: 12.5, color: "#555" }}>
        {r.codigo}
        {r.correlativo ? ` · Correlativo ${r.correlativo}` : ""}
        {r.asesor ? ` · Asesor: ${r.asesor}` : ""}
      </p>
      {r.programa && (
        <p style={{ margin: "0 0 2px", fontSize: 12.5, color: "#555" }}>Programa: {r.programa}</p>
      )}

      <Regla />
      {/*
        La ficha, en el orden que pidió académica el 30/11/2026. Todas las
        líneas van siempre, aunque falte el dato: con «—» quien la lee ve qué
        falta y lo pide, en vez de no darse cuenta de que no estaba.
      */}
      <Linea etiqueta="Alumno" valor={r.cliente || "—"} />
      <Linea etiqueta="Contacto" valor={r.telefono ?? "—"} />
      <Linea etiqueta="DUI" valor={r.dui ?? "—"} />
      <Linea etiqueta="Correo" valor={r.correo ?? "—"} />
      <Linea etiqueta="Dirección" valor={direccion} />
      <Linea etiqueta="Horario" valor={r.horario ?? "—"} />
      <Linea etiqueta="Método de pago" valor={r.metodoPago ?? "—"} />
      <Linea etiqueta="Monto de pago" valor={dinero(monto)} />
      <Linea etiqueta="Promoción" valor={r.descuento ?? "—"} />
      <Linea etiqueta="Fecha de pago" valor={r.fechaPago ? fechaConGuiones(r.fechaPago) : "—"} />
      <Linea etiqueta="Solicita" valor={r.solicita ?? "—"} />
      <Linea etiqueta="Medio de inscripción" valor={r.canal ? r.canal.toUpperCase() : "—"} />

      {esMenor && (
        <>
          <Regla />
          <Bloque>RESPONSABLE (el alumno es menor de edad)</Bloque>
          <Linea etiqueta="Nombre" valor={r.responsableNombre ?? "— falta —"} />
          <Linea etiqueta="Celular" valor={r.responsableTelefono ?? "— falta —"} />
          <Linea etiqueta="Correo" valor={r.responsableCorreo ?? "— falta —"} />
        </>
      )}

      <Regla />
      <p style={{ margin: "14px 0 0", fontSize: 11, color: "#666", lineHeight: 1.6 }}>
        Emitido el {fechaHora(r.emitidoEn)}. Este detalle es informativo: no es
        una factura ni un comprobante de pago.
      </p>
    </main>
  );
}

function Titulo({ children }: { children: React.ReactNode }) {
  return (
    <h1
      style={{
        margin: "0 0 2px",
        fontSize: 16,
        fontWeight: 700,
        letterSpacing: "0.12em",
        textAlign: "center",
      }}
    >
      {children}
    </h1>
  );
}

function Regla() {
  return (
    <div
      aria-hidden
      style={{ margin: "12px 0", borderTop: "1px dashed #999", height: 0 }}
    />
  );
}

function Bloque({ children }: { children: React.ReactNode }) {
  return (
    <p style={{ margin: "0 0 6px", fontWeight: 700, letterSpacing: "0.06em" }}>{children}</p>
  );
}

/**
 * Una línea del recibo.
 *
 * La etiqueta va con ancho fijo para que los valores queden alineados en
 * columna, que es lo que hace que un recibo se lea de un vistazo. En pantalla
 * angosta se apilan en vez de apretarse.
 */
function Linea({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <p style={{ margin: "0 0 2px", display: "flex", gap: 10, flexWrap: "wrap" }}>
      <span style={{ minWidth: 190, color: "#555" }}>{etiqueta}:</span>
      <span style={{ fontWeight: 600, wordBreak: "break-word" }}>{valor}</span>
    </p>
  );
}

function Aviso({ estado }: { estado: string }) {
  const texto: Record<string, string> = {
    "no-existe": "Este enlace no existe. Puede estar mal copiado: revisá que no le falte el final.",
    vencido: "Este enlace venció. Pedile uno nuevo al asesor.",
    anulado: "Este enlace fue anulado. Pedile uno nuevo al asesor.",
    "sin-configurar": "El servidor no está configurado para abrir estos enlaces.",
  };

  return (
    <main style={{ ...HOJA, textAlign: "center" }}>
      <Titulo>{MARCAS[marcaDelPedido()].rotulo}</Titulo>
      <p style={{ marginTop: 24, lineHeight: 1.7 }}>
        {texto[estado] ?? "No se pudo abrir este enlace."}
      </p>
    </main>
  );
}

/** "2026-11-20" → "20-11-2026", como lo escribe académica. Se parte el texto para no correr un día por la zona horaria. */
function fechaConGuiones(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
}

function fechaHora(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} a las ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function dinero(n: number | null): string {
  if (n == null) return "—";
  return `$${n.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

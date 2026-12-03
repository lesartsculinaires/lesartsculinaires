/**
 * El PDF del llenado del Tablero: el de un día y el del mes.
 *
 * Se arma en el navegador (jsPDF) con lo que la pantalla ya tiene, así que el
 * PDF dice exactamente lo que se ve. Mismo diseño que los status que recibe
 * Dirección: azul #031B4F, dorado #CE9847, filas de una marca en tinte azul y
 * de la otra en tinte dorado.
 *
 * Sólo caracteres que las letras estándar del PDF tienen (Latin-1): nada de
 * flechas ni marcas de verificación, que saldrían como cuadros.
 */

import type { CambioTablero, Encargado, MarcaDelDia, MarcaLeida } from "@/app/llenado-actions";
import {
  avisosDelDia,
  diaCorto,
  diaDe,
  diaLargo,
  diasDelMes,
  esDe,
  horaDe,
  mesLargo,
  nombreDelCampo,
  otrasPersonas,
  tramosDe,
  ultimoGuardado,
  valorLegible,
} from "@/lib/tablero/llenado";

type RGB = [number, number, number];
const AZUL: RGB = [3, 27, 79];
const DORADO: RGB = [206, 152, 71];
const T_AZUL: RGB = [238, 242, 249];
const T_DORADO: RGB = [251, 245, 236];
const ROJO: RGB = [158, 47, 41];
const VERDE: RGB = [31, 122, 77];
const GRIS: RGB = [91, 100, 117];
const TINTA: RGB = [28, 35, 51];

const limpio = (t: string) => t.replace(/[—–]/g, "-").replace(/[→]/g, "->").replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

async function nuevo() {
  const [{ jsPDF }, autotable] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  return { doc, tabla: autotable.default };
}

type Doc = Awaited<ReturnType<typeof nuevo>>["doc"];
type Tabla = Awaited<ReturnType<typeof nuevo>>["tabla"];

const M = 48;

function encabezado(doc: Doc, titulo: string, sub: string): number {
  doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...GRIS);
  doc.text("DIRECCIÓN · LES ARTS CULINAIRES + HAUTE COUTURE", M, 46);
  doc.setFont("helvetica", "bold").setFontSize(18).setTextColor(...AZUL);
  const lineas = doc.splitTextToSize(limpio(titulo), 612 - 2 * M);
  doc.text(lineas, M, 70);
  let y = 70 + lineas.length * 21;
  doc.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(...GRIS);
  const s = doc.splitTextToSize(limpio(sub), 612 - 2 * M);
  doc.text(s, M, y);
  return y + s.length * 12 + 10;
}

function subtitulo(doc: Doc, texto: string, y: number): number {
  if (y > 700) {
    doc.addPage();
    y = 60;
  }
  doc.setFont("helvetica", "bold").setFontSize(12).setTextColor(...AZUL);
  doc.text(limpio(texto), M, y);
  return y + 8;
}

function vinetas(doc: Doc, lista: string[], y: number, color: RGB = TINTA): number {
  doc.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(...color);
  for (const t of lista) {
    const l = doc.splitTextToSize(limpio(t), 612 - 2 * M - 14);
    if (y + l.length * 13 > 740) {
      doc.addPage();
      y = 60;
    }
    doc.text("-", M, y);
    doc.text(l, M + 12, y);
    y += l.length * 13 + 3;
  }
  return y;
}

function pie(doc: Doc, texto: string) {
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(...GRIS);
    doc.text(limpio(texto), M, 770);
    doc.text(`Página ${i} de ${n}`, 612 - M, 770, { align: "right" });
  }
}

const finDe = (doc: Doc): number => (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 100;

function tabla(t: Tabla, doc: Doc, y: number, head: string[], body: (string | number)[][], opciones: {
  anchos?: number[];
  tintes?: (RGB | null)[];
  colorDeCelda?: (fila: number, col: number) => RGB | null;
} = {}): number {
  t(doc, {
    startY: y + 4,
    margin: { left: M, right: M },
    head: [head.map(limpio)],
    body: body.map((f) => f.map((c) => limpio(String(c)))),
    theme: "grid",
    styles: { font: "helvetica", fontSize: 8, cellPadding: 3.5, textColor: TINTA, lineColor: [213, 218, 227], lineWidth: 0.4, overflow: "linebreak" },
    headStyles: { fillColor: AZUL, textColor: [255, 255, 255], fontStyle: "bold", lineColor: DORADO },
    columnStyles: Object.fromEntries((opciones.anchos ?? []).map((w, i) => [i, { cellWidth: w }])),
    didParseCell: (d) => {
      if (d.section !== "body") return;
      const tinte = opciones.tintes?.[d.row.index];
      if (tinte) d.cell.styles.fillColor = tinte;
      const color = opciones.colorDeCelda?.(d.row.index, d.column.index);
      if (color) {
        d.cell.styles.textColor = color;
        d.cell.styles.fontStyle = "bold";
      }
    },
  });
  return finDe(doc) + 14;
}

const tinteDe = (marcas: readonly string[], marca: string): RGB | null =>
  marcas.indexOf(marca) === 0 ? T_AZUL : marcas.indexOf(marca) === 1 ? T_DORADO : null;

const FORMATO: Record<string, (n: number) => string> = {
  dinero: (n) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`,
  porcentaje: (n) => `${(n * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })} %`,
  decimal: (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 }),
  numero: (n) => n.toLocaleString("en-US", { maximumFractionDigits: 0 }),
};
const fmt = (formato: string, n: number | null) => (n == null ? "-" : (FORMATO[formato] ?? FORMATO.numero)(n));

// ------------------------------------------------------------------ el día

export async function pdfDelDia(a: {
  dia: string;
  cambios: readonly CambioTablero[];
  todos: readonly CambioTablero[];
  encargados: readonly Encargado[];
  marcas: readonly MarcaLeida[];
  detalle: readonly MarcaDelDia[] | null;
  corte: string;
}) {
  const { doc, tabla: t } = await nuevo();
  const nombres = a.marcas.map((m) => m.nombre);
  let y = encabezado(doc, "Llenado del Tablero Comercial", `${diaLargo(a.dia)} · ${a.corte} · hora de El Salvador`);

  // En resumen
  y = subtitulo(doc, "En resumen", y);
  const resumen: string[] = [];
  for (const e of a.encargados) {
    const suyos = a.cambios.filter((c) => esDe(c, e));
    if (suyos.length === 0) {
      resumen.push(`${e.nombre} (${e.area}) no llenó nada este día.`);
      continue;
    }
    const tramos = tramosDe(suyos).map((tr) => `${tr.marca}: ${tr.datos} ${tr.datos === 1 ? "dato" : "datos"} ${tr.desde === tr.hasta ? `a las ${tr.desde}` : `de ${tr.desde} a ${tr.hasta}`} (${tr.hojas.join(", ")})`);
    resumen.push(`${e.nombre} (${e.area}) llenó ${suyos.length} ${suyos.length === 1 ? "dato" : "datos"}. ${tramos.join(" · ")}.`);
  }
  const otros = otrasPersonas(a.cambios, a.encargados);
  if (otros.length) resumen.push(`También guardaron datos: ${otros.join(", ")}.`);
  if (a.cambios.some((c) => c.reconstruido)) resumen.push("Parte de este día está reconstruida: se ve el último guardado de cada dato, no todos.");
  y = vinetas(doc, resumen, y + 10);

  // Qué llenó cada encargado
  for (const e of a.encargados) {
    y = subtitulo(doc, `${e.nombre}: qué llenó y a qué hora`, y + 8);
    const suyos = a.cambios.filter((c) => esDe(c, e));
    if (suyos.length === 0) {
      doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(...ROJO);
      doc.text("No llenó nada este día.", M, y + 12);
      y += 22;
      continue;
    }
    y = tabla(t, doc, y, ["Marca", "Hora", "Hoja", "Dato", "Valor", "Antes"],
      suyos.map((c) => [c.marca, horaDe(c.en), c.hoja, [nombreDelCampo(c), c.contexto].filter(Boolean).join(" · "), valorLegible(c, c.valor), c.anterior == null ? "-" : valorLegible(c, c.anterior)]),
      { anchos: [70, 58, 82, 180, 62, 64], tintes: suyos.map((c) => tinteDe(nombres, c.marca)) });
  }

  // Otras personas
  const ajenos = a.cambios.filter((c) => !a.encargados.some((e) => esDe(c, e)));
  if (ajenos.length) {
    y = subtitulo(doc, "Otras personas que guardaron datos", y + 4);
    y = tabla(t, doc, y, ["Persona", "Marca", "Hora", "Hoja", "Dato", "Valor"],
      ajenos.map((c) => [c.persona, c.marca, horaDe(c.en), c.hoja, nombreDelCampo(c), valorLegible(c, c.valor)]),
      { tintes: ajenos.map((c) => tinteDe(nombres, c.marca)) });
  }

  // Lo que sigue sin llenar
  if (a.detalle?.some((m) => m.pendientes.length)) {
    y = subtitulo(doc, "Lo que sigue sin llenar", y + 4);
    const hojas = a.detalle[0]?.pendientes.map((p) => p.hoja) ?? [];
    const body = hojas.map((h, i) => [h, ...a.detalle!.map((m) => m.pendientes[i] ? `${m.pendientes[i].estado} · ${m.pendientes[i].detalle}` : "-")]);
    y = tabla(t, doc, y, ["Hoja del Tablero", ...a.detalle.map((m) => m.nombre)], body, {
      colorDeCelda: (f, c) => {
        if (c === 0) return null;
        const est = a.detalle![c - 1]?.pendientes[f]?.estado;
        return est === "Sin llenar" ? ROJO : est === "Llenado" ? VERDE : null;
      },
    });
  }

  // Para revisar
  const avisos = avisosDelDia(a.cambios, a.todos, a.encargados, nombres, a.dia);
  if (avisos.length) {
    y = subtitulo(doc, "Para revisar", y + 4);
    y = vinetas(doc, avisos, y + 10, ROJO);
  }

  // Indicadores
  for (const m of a.detalle ?? []) {
    if (!m.indicadores.length) continue;
    y = subtitulo(doc, `Indicadores de ${mesLargo(a.dia.slice(0, 7) + "-01")} al ${diaCorto(a.dia).toLowerCase()} · ${m.nombre}`, y + 4);
    y = tabla(t, doc, y, ["Indicador", "Real", "Meta", "Cómo va", "Mes anterior"],
      m.indicadores.map((k) => [k.nombre, fmt(k.formato, k.real), fmt(k.formato, k.meta), k.estado ?? (k.meta != null ? "Sin dato" : "Sin meta"), fmt(k.formato, k.anterior)]),
      {
        anchos: [200, 70, 70, 90, 86],
        colorDeCelda: (f, c) => (c !== 3 ? null : m.indicadores[f].estado === "Cumple" ? VERDE : m.indicadores[f].estado === "No cumple" ? ROJO : null),
      });
  }

  pie(doc, `Tablero Comercial · Llenado del ${diaCorto(a.dia)} · LAC y HC`);
  doc.save(`Llenado-Tablero-${a.dia}.pdf`);
}

// ------------------------------------------------------------------ el mes

export async function pdfDelMes(a: {
  mes: string;
  hasta: string;
  todos: readonly CambioTablero[];
  encargados: readonly Encargado[];
  marcas: readonly MarcaLeida[];
  corte: string;
}) {
  const { doc, tabla: t } = await nuevo();
  const nombres = a.marcas.map((m) => m.nombre);
  const dias = diasDelMes(a.mes, a.hasta);
  const delMes = a.todos.filter((c) => diaDe(c.en).slice(0, 7) === a.mes.slice(0, 7) && diaDe(c.en) <= a.hasta);
  let y = encabezado(doc, `Llenado del Tablero Comercial · ${mesLargo(a.mes)}`,
    `Del ${diaCorto(dias[0]).toLowerCase()} al ${diaCorto(dias[dias.length - 1]).toLowerCase()} · ${a.corte} · hora de El Salvador`);

  y = subtitulo(doc, "En resumen", y);
  const resumen: string[] = [];
  for (const e of a.encargados) {
    const suyos = delMes.filter((c) => esDe(c, e));
    const conDatos = new Set(suyos.map((c) => diaDe(c.en)));
    resumen.push(suyos.length === 0
      ? `${e.nombre} (${e.area}) no llenó nada en el mes.`
      : `${e.nombre} (${e.area}) llenó ${conDatos.size} ${conDatos.size === 1 ? "día" : "días"} de ${dias.length}, ${suyos.length} datos en total.`);
  }
  if (delMes.some((c) => c.reconstruido)) resumen.push("Los días anteriores al registro completo están reconstruidos: se ve el último guardado de cada dato, no todos.");
  y = vinetas(doc, resumen, y + 10);

  // Por persona y marca
  y = subtitulo(doc, "Por persona y marca", y + 6);
  const filas: string[][] = [];
  const tintes: (RGB | null)[] = [];
  for (const e of a.encargados) {
    for (const marca of nombres) {
      const suyos = delMes.filter((c) => esDe(c, e) && c.marca === marca);
      const dd = [...new Set(suyos.map((c) => diaDe(c.en)))];
      const ultimo = ultimoGuardado(a.todos, e, marca, a.hasta);
      filas.push([
        e.nombre, marca, String(dd.length), String(suyos.length),
        suyos.length ? `${diaCorto(diaDe(suyos[0].en))} ${horaDe(suyos[0].en)}` : "-",
        ultimo ? `${diaCorto(diaDe(ultimo))} ${horaDe(ultimo)}` : "Nunca",
        [...new Set(suyos.map((c) => c.hoja))].join(", ") || "-",
      ]);
      tintes.push(tinteDe(nombres, marca));
    }
  }
  y = tabla(t, doc, y, ["Persona", "Marca", "Días", "Datos", "Primer guardado", "Último guardado", "Hojas"], filas, {
    anchos: [70, 70, 34, 38, 90, 90, 124], tintes,
  });

  // Día por día
  y = subtitulo(doc, "Día por día", y + 4);
  const body = dias.map((d) => {
    const deEse = delMes.filter((c) => diaDe(c.en) === d);
    return [diaCorto(d), ...a.encargados.map((e) => {
      const tr = tramosDe(deEse.filter((c) => esDe(c, e)));
      return tr.length ? tr.map((x) => `${x.marca}: ${x.datos} (${x.desde}${x.desde !== x.hasta ? ` a ${x.hasta}` : ""})`).join("\n") : "Nada";
    }), otrasPersonas(deEse, a.encargados).join(", ") || "-"];
  });
  y = tabla(t, doc, y, ["Día", ...a.encargados.map((e) => `${e.nombre} (${e.area})`), "Otras personas"], body, {
    colorDeCelda: (f, c) => (c > 0 && c <= a.encargados.length && body[f][c] === "Nada" ? ROJO : null),
  });

  // Cada guardado
  if (delMes.length) {
    y = subtitulo(doc, "Cada guardado del mes", y + 4);
    tabla(t, doc, y, ["Día", "Hora", "Persona", "Marca", "Hoja", "Dato", "Valor"],
      delMes.map((c) => [diaCorto(diaDe(c.en)), horaDe(c.en), c.persona, c.marca, c.hoja, [nombreDelCampo(c), c.contexto].filter(Boolean).join(" · "), valorLegible(c, c.valor)]),
      { anchos: [58, 50, 62, 62, 66, 156, 62], tintes: delMes.map((c) => tinteDe(nombres, c.marca)) });
  }

  pie(doc, `Tablero Comercial · Llenado de ${mesLargo(a.mes)} · LAC y HC`);
  doc.save(`Llenado-Tablero-${a.mes.slice(0, 7)}.pdf`);
}

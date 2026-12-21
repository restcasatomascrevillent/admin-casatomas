import { describe, expect, it } from "vitest";
import type { AuditLogEntry } from "@/hooks/useAuditLog";
import {
  diasDelMes,
  eventosDesdeAuditoria,
  eventosDesdeAvisos,
  eventosDesdeFacturas,
  tituloCambio,
} from "../calendario";

const PABLO = "10000000-0000-0000-0000-000000000001";
const nombres = new Map([[PABLO, "Pablo"]]);

function entrada(parcial: Partial<AuditLogEntry> & Pick<AuditLogEntry, "id" | "created_at">): AuditLogEntry {
  return {
    actor_user_id: PABLO,
    actor_email: "pablo@casatomas.local",
    actor_label: "pablo@casatomas.local",
    accion: "crear",
    tabla: null,
    registro_id: null,
    detalles: {},
    user_agent: null,
    ...parcial,
  };
}

describe("eventosDesdeAuditoria", () => {
  it("une la lectura de la etiqueta con la foto del vino que salió de ella", () => {
    const ev = eventosDesdeAuditoria(
      [
        entrada({
          id: "foto",
          created_at: "2026-12-18T10:05:00Z",
          accion: "ejecutar",
          tabla: "control_panel",
          registro_id: "77",
          tipo_evento: "foto_carta",
          detalles: { tipo_evento: "foto_carta", tabla_ficha: "Vinos", lectura_id: "lec-1", nombre: "Carraovejas", foto_final: "https://x/v.webp", recorte: "con_fondo", resultado: "completada" },
        }),
        entrada({
          id: "lector",
          created_at: "2026-12-18T10:00:00Z",
          accion: "ejecutar",
          tabla: "control_panel",
          tipo_evento: "lector_etiqueta_vino",
          detalles: { tipo_evento: "lector_etiqueta_vino", lectura_id: "lec-1", miniatura: "data:image/jpeg;base64,AA", datos: { nombre: "Pago de Carraovejas" }, resultado: "completada" },
        }),
      ],
      nombres,
    );
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ categoria: "vinos", usuario: "Pablo", titulo: "Ha leído la etiqueta de «Pago de Carraovejas»", estado: "ok" });
    expect(ev[0].datos).toMatchObject({ tipo: "lector", miniatura: "data:image/jpeg;base64,AA", foto: { fotoFinal: "https://x/v.webp", fichaId: "77" } });
  });

  it("una lectura fallida sale como fallo y la foto de un plato va a «Fotos de platos» con su aviso", () => {
    const ev = eventosDesdeAuditoria([
      entrada({ id: "l", created_at: "2026-12-18T09:00:00Z", accion: "ejecutar", tabla: "control_panel", detalles: { tipo_evento: "lector_etiqueta_vino", resultado: "fallida", error: "Sin saldo" } }),
      entrada({ id: "p", created_at: "2026-12-18T11:00:00Z", accion: "ejecutar", tabla: "control_panel", detalles: { tipo_evento: "foto_carta", tabla_ficha: "Platos", nombre: "Ostra", resultado: "aviso", aviso: "No se pudo quitar el fondo" } }),
    ]);
    expect(ev.find((e) => e.id === "l")).toMatchObject({ categoria: "vinos", estado: "error", titulo: "El lector de etiquetas no ha podido leer la foto" });
    expect(ev.find((e) => e.id === "p")).toMatchObject({ categoria: "fotos", estado: "aviso", titulo: "Ha subido la foto del plato «Ostra»" });
  });

  it("junta las preguntas a la IA de una conversación y día en una sola, en orden", () => {
    const pregunta = (id: string, hora: string, texto: string, conv = "c1") =>
      entrada({ id, created_at: hora, accion: "ejecutar", tabla: "acciones_servidor", tipo_evento: "consulta_ia", detalles: { pregunta: texto, respuesta: `R ${texto}`, conversacion_id: conv } });
    const ev = eventosDesdeAuditoria([
      pregunta("b", "2026-12-18T10:10:00Z", "¿Y el mes pasado?"),
      pregunta("a", "2026-12-18T10:00:00Z", "¿Cuánto gasté en Casimiro?"),
      pregunta("c", "2026-12-18T12:00:00Z", "Otra cosa", "c2"),
    ]);
    const ia = ev.filter((e) => e.categoria === "ia");
    expect(ia).toHaveLength(2);
    const c1 = ia.find((e) => e.datos.tipo === "conversacion" && e.datos.conversacionId === "c1")!;
    expect(c1.titulo).toBe("2 preguntas a la IA de facturas: «¿Cuánto gasté en Casimiro?»");
    expect(c1.datos.tipo === "conversacion" && c1.datos.mensajes.map((m) => m.pregunta)).toEqual(["¿Cuánto gasté en Casimiro?", "¿Y el mes pasado?"]);
  });

  it("los cambios de novedades, menú, tapas, platos y vinos van a su categoría", () => {
    const ev = eventosDesdeAuditoria([
      entrada({ id: "n", created_at: "2026-12-18T08:00:00Z", tabla: "novedades", detalles: { despues: { titulo: "Nochevieja" } } }),
      entrada({ id: "m", created_at: "2026-12-18T08:00:00Z", tabla: "menus_diarios", accion: "actualizar", detalles: { antes: { fecha: "2026-12-18", primeros: "a" }, despues: { fecha: "2026-12-18", primeros: "b" } } }),
      entrada({ id: "t", created_at: "2026-12-18T08:00:00Z", tabla: "tapas", accion: "eliminar", detalles: { antes: { nombre: "Bravas" } } }),
      entrada({ id: "pl", created_at: "2026-12-18T08:00:00Z", tabla: "Platos", accion: "actualizar", detalles: { antes: { nombre: "Arroz", precio_eur: 18 }, despues: { nombre: "Arroz", precio_eur: 19 } } }),
      entrada({ id: "otro", created_at: "2026-12-18T08:00:00Z", tabla: "reservas" }),
    ]);
    expect(Object.fromEntries(ev.map((e) => [e.id, [e.categoria, e.titulo]]))).toEqual({
      n: ["novedades", "Ha añadido la novedad «Nochevieja»"],
      m: ["menu", "Ha modificado el menú del día «2026-12-18» (primeros)"],
      t: ["tapas", "Ha quitado la tapa «Bravas»"],
      pl: ["carta", "Ha modificado el plato «Arroz» (precio)"],
    });
  });

  it("tituloCambio de un vino nuevo", () => {
    expect(tituloCambio(entrada({ id: "v", created_at: "2026-12-18T08:00:00Z", tabla: "Vinos", detalles: { despues: { nombre: "Albariño" } } }))).toBe(
      "Ha añadido el vino «Albariño»",
    );
  });
});

describe("facturas y avisos", () => {
  it("cada archivo subido con su estado y el motivo del fallo", () => {
    const ev = eventosDesdeFacturas(
      [
        { id: "1", created_at: "2026-12-18T09:00:00Z", nombre_original: "casimiro.pdf", estado: "completado", error: null, factura_id: 5, creado_por: PABLO },
        { id: "2", created_at: "2026-12-18T09:01:00Z", nombre_original: "foto.jpg", estado: "fallido", error: "Ilegible", factura_id: null, creado_por: "x" },
      ],
      nombres,
    );
    expect(ev.map((e) => [e.usuario, e.estado, e.titulo])).toEqual([
      ["Pablo", "ok", "Ha subido «casimiro.pdf»"],
      ["Desconocido", "error", "Ha subido «foto.jpg»"],
    ]);
    expect(ev[1].datos).toMatchObject({ tipo: "factura", error: "Ilegible" });
  });

  it("los avisos de facturas salen como aviso automático", () => {
    const [a] = eventosDesdeAvisos([{ id: "9", created_at: "2026-12-18T07:00:00Z", tipo: "facturas_precio_sube", titulo: "Sube el berberecho", mensaje: "32 €" }]);
    expect(a).toMatchObject({ categoria: "facturas", usuario: "Aviso automático", estado: "aviso", titulo: "Sube el berberecho" });
  });
});

describe("diasDelMes", () => {
  it("semanas de lunes a domingo, con recuento por tipo y fallos, solo del mes", () => {
    const ev = eventosDesdeFacturas([
      { id: "1", created_at: new Date(2026, 11, 18, 10).toISOString(), nombre_original: "a.pdf", estado: "fallido", error: "x", factura_id: null, creado_por: null },
      { id: "2", created_at: new Date(2026, 11, 18, 11).toISOString(), nombre_original: "b.pdf", estado: "completado", error: null, factura_id: 1, creado_por: null },
      { id: "3", created_at: new Date(2026, 10, 30, 11).toISOString(), nombre_original: "noviembre.pdf", estado: "completado", error: null, factura_id: 1, creado_por: null },
    ]);
    const dias = diasDelMes(new Date(2026, 11, 1), ev, new Date(2026, 11, 19));
    expect(dias.length % 7).toBe(0);
    expect(dias[0].fecha.getDay()).toBe(1); // lunes
    expect(dias[0].clave).toBe("2026-11-30");
    expect(dias[0]).toMatchObject({ delMes: false, eventos: [] });
    const d18 = dias.find((d) => d.clave === "2026-12-18")!;
    expect(d18.porCategoria.facturas).toEqual({ total: 2, errores: 1, avisos: 0 });
    expect(d18.eventos.map((e) => e.id)).toEqual(["ocr-2", "ocr-1"]); // el más reciente primero
    expect(dias.find((d) => d.clave === "2026-12-19")?.esHoy).toBe(true);
    expect(dias[dias.length - 1].fecha.getDay()).toBe(0); // domingo
  });
});

describe("historial anterior al registro de control", () => {
  const cambioFoto = (id: string, hora: string, extra: Record<string, unknown> = {}) =>
    entrada({
      id,
      created_at: hora,
      tabla: "Platos",
      registro_id: "5",
      accion: "actualizar",
      detalles: { antes: { nombre: "Ostra", imagen_url: null, ...extra }, despues: { nombre: "Ostra", imagen_url: "https://x/platos/5-carta-jpg.webp?t=1" } },
    });

  it("un cambio de foto de un plato sale en «Fotos de platos» y no se repite en «Platos y vinos»", () => {
    const ev = eventosDesdeAuditoria([cambioFoto("a", "2026-12-15T10:00:00Z")]);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ categoria: "fotos", titulo: "Ha subido la foto del plato «Ostra»" });
    expect(ev[0].datos).toMatchObject({ tipo: "foto", foto: { fotoFinal: "https://x/platos/5-carta-jpg.webp?t=1", miniatura: null, recorte: "con_fondo" } });
  });

  it("si además cambian otros campos, sale en los dos sitios", () => {
    const ev = eventosDesdeAuditoria([cambioFoto("a", "2026-12-15T10:00:00Z", { precio_eur: 3 })]);
    expect(ev.map((e) => e.categoria).sort()).toEqual(["carta", "fotos"]);
  });

  it("no duplica la foto que ya cuenta el registro de control", () => {
    const ev = eventosDesdeAuditoria([
      cambioFoto("a", "2026-12-21T10:00:00Z"),
      entrada({ id: "c", created_at: "2026-12-21T10:00:20Z", accion: "ejecutar", tabla: "control_panel", registro_id: "5", detalles: { tipo_evento: "foto_carta", tabla_ficha: "Platos", nombre: "Ostra" } }),
    ]);
    expect(ev.map((e) => e.id)).toEqual(["c"]);
  });

  it("las lecturas de etiqueta del servidor salen en «Lector de vinos», salvo que ya esté la del control", () => {
    const servidor = (id: string, hora: string, resultado = "completada") =>
      entrada({ id, created_at: hora, accion: "ejecutar", tabla: "acciones_servidor", registro_id: "extraer-vino-foto", resultado, detalles: { operacion: "extraer-vino-foto", resultado } });
    const ev = eventosDesdeAuditoria([
      servidor("s1", "2026-12-15T10:00:00Z"),
      servidor("s2", "2026-12-15T11:00:00Z", "fallida"),
      servidor("s3", "2026-12-21T10:00:00Z"),
      entrada({ id: "c", created_at: "2026-12-21T10:00:02Z", accion: "ejecutar", tabla: "control_panel", detalles: { tipo_evento: "lector_etiqueta_vino", datos: { nombre: "Albariño" } } }),
    ]);
    expect(ev.map((e) => [e.id, e.categoria, e.estado])).toEqual([
      ["c", "vinos", "ok"],
      ["lector-s1", "vinos", "ok"],
      ["lector-s2", "vinos", "error"],
    ]);
  });

  it("la foto de un vino cambiada va a «Lector de vinos»", () => {
    const [ev] = eventosDesdeAuditoria([
      entrada({ id: "v", created_at: "2026-12-15T10:00:00Z", tabla: "Vinos", registro_id: "9", accion: "actualizar", detalles: { antes: { nombre: "Albariño", imagen_url: "https://x/a.webp?t=1" }, despues: { nombre: "Albariño", imagen_url: "https://x/a.webp?t=2" } } }),
    ]);
    expect(ev).toMatchObject({ categoria: "vinos", titulo: "Ha cambiado la foto del vino «Albariño»" });
  });
});

describe("tareas programadas", () => {
  const base = { horario: "*/5 * * * *", primera: "2026-12-20T00:00:00Z", ultima: "2026-12-20T22:55:00Z", ultimo_mensaje: "1 row", ultimo_fallo_en: null, ultimo_fallo: null, segundos_media: 1.5 };

  it("una entrada por tarea y día, con qué hace, cuántas veces y cómo terminó", async () => {
    const { eventosDesdeTareas } = await import("../calendario");
    const ev = eventosDesdeTareas({
      dias: [
        { ...base, dia: "2026-12-20", tarea: "procesar-logs-web", ejecuciones: 288, fallos: 0, ultimo_estado: "succeeded" },
        { ...base, dia: "2026-12-20", tarea: "facturas-alertas", ejecuciones: 1, fallos: 1, ultimo_estado: "failed", ultimo_fallo: "ERROR: x", ultimo_fallo_en: base.ultima },
        { ...base, dia: "2026-12-20", tarea: "reanudar-trabajos-ocr", ejecuciones: 1440, fallos: 3, ultimo_estado: "succeeded" },
        { ...base, dia: "2026-12-20", tarea: "chat-ia-revision-diaria", ejecuciones: 144, fallos: 0, ultimo_estado: "succeeded" },
        { ...base, dia: "2026-12-20", tarea: "tarea-rara", ejecuciones: 2, fallos: 2, ultimo_estado: "failed" },
        { ...base, dia: "2026-12-20", tarea: "sin-ejecuciones", ejecuciones: 0, fallos: 0, ultimo_estado: null },
      ],
      revision_ia: [
        { dia: "2026-12-20", dia_revisado: "2026-12-19", total: 8, revisadas: 8, terminado: true, error: null },
        { dia: "2026-12-19", dia_revisado: "2026-12-18", total: 3, revisadas: 3, terminado: true, error: null },
      ],
    });
    expect(ev.map((e) => [e.estado, e.titulo])).toEqual([
      ["ok", "Agrupa los errores de la web y prepara los tickets: 288 veces, todas bien"],
      ["error", "Revisa las facturas y prepara las alertas de precios: 1 vez, falló"],
      ["aviso", "Retoma la lectura de facturas atascadas: 1.440 veces, 3 con fallo"],
      ["ok", "Revisa las respuestas que dio el chat IA de Facturas el día anterior: 144 veces, todas bien"],
      ["error", "tarea-rara: 2 veces, todas fallaron"],
    ]);
    expect(ev.every((e) => e.categoria === "tareas" && e.usuario === "Tarea automática" && e.fecha === base.ultima)).toBe(true);
    const ia = ev[3].datos;
    expect(ia.tipo === "tarea" && ia.revisionIa.map((r) => r.dia_revisado)).toEqual(["2026-12-19"]);
    expect(eventosDesdeTareas(null)).toEqual([]);
  });
});

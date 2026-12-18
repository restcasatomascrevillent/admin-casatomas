// chat-web · reglas de la ruta Claude (revisión del 17/12/2026): plazo por
// paso, refusal sin repetir con OpenAI, respuesta cortada y uso.
import { describe, expect, it } from "vitest";
import {
  decidirPaso,
  MARGEN_MINIMO_MS,
  PLAZO_CLAUDE_MS,
  sumarUsageClaude,
  TIMEOUT_PASO_CLAUDE_MS,
  timeoutDelPaso,
  trasErrorClaude,
  type UsoChatWeb,
} from "../pasoClaude.ts";

describe("chat-web · plazo de Claude", () => {
  it("cada paso, 25 s como mucho; el plazo global deja margen para el finally (150 s)", () => {
    expect(TIMEOUT_PASO_CLAUDE_MS).toBe(25_000);
    expect(PLAZO_CLAUDE_MS).toBeLessThanOrEqual(110_000);
    const ahora = 1_000_000;
    expect(timeoutDelPaso(ahora + PLAZO_CLAUDE_MS, ahora)).toBe(25_000);
    expect(timeoutDelPaso(ahora + 10_000, ahora)).toBe(10_000);
  });

  it("sin margen lanza «timeout» (la petición contesta el genérico y el finally cierra el uso)", () => {
    const ahora = 1_000_000;
    expect(() => timeoutDelPaso(ahora + MARGEN_MINIMO_MS - 1, ahora)).toThrow(/timeout/);
  });
});

describe("chat-web · errores de Claude", () => {
  const servicio = { repetirConOpenAI: true, motivo: "servicio", message: "Claude 529" };
  const refusal = { repetirConOpenAI: true, motivo: "refusal", message: "Claude rechazó" };

  it("un refusal NO se repite con OpenAI, ni en el primer paso", () => {
    expect(trasErrorClaude(refusal, 0)).toBe("generico");
    expect(trasErrorClaude(refusal, 1)).toBe("generico");
  });

  it("429/5xx: OpenAI solo en el primer paso", () => {
    expect(trasErrorClaude(servicio, 0)).toBe("openai");
    expect(trasErrorClaude(servicio, 1)).toBe("generico");
  });

  it("cualquier otro error (400, timeout): genérico", () => {
    expect(trasErrorClaude(new Error("Claude no respondió a tiempo"), 0)).toBe("generico");
    expect(trasErrorClaude(null, 0)).toBe("generico");
  });
});

describe("chat-web · respuesta de un paso", () => {
  const herramienta = [{ id: "t1", type: "function" as const, function: { name: "buscar_carta", arguments: "{}" } }];

  it("cortada por max_tokens a mitad de herramienta: genérico, no el preámbulo", () => {
    const d = decidirPaso({ msg: { role: "assistant", content: "Voy a mirar la carta…" }, cortada: "herramienta" }, false);
    expect(d.tipo).toBe("generico");
  });

  it("pide herramientas en un paso intermedio: se ejecutan", () => {
    expect(decidirPaso({ msg: { role: "assistant", content: null, tool_calls: herramienta }, cortada: null }, false)).toEqual({ tipo: "herramientas" });
  });

  it("texto final (o cortado sin herramienta): respuesta; vacío → null", () => {
    expect(decidirPaso({ msg: { role: "assistant", content: "Abrimos a las 13:00." }, cortada: null }, true)).toEqual({ tipo: "respuesta", texto: "Abrimos a las 13:00." });
    expect(decidirPaso({ msg: { role: "assistant", content: "Abrimos a las" }, cortada: "texto" }, false)).toEqual({ tipo: "respuesta", texto: "Abrimos a las" });
    expect(decidirPaso({ msg: { role: "assistant", content: "  " }, cortada: null }, true)).toEqual({ tipo: "respuesta", texto: null });
  });
});

describe("chat-web · uso de Claude", () => {
  it("suma el usage (input sin caché + caché) y el de un refusal; null no suma", () => {
    const uso: UsoChatWeb = { prompt: 0, cached: 0, cacheWrite: 0, completion: 0, llamadas: 1 };
    sumarUsageClaude(uso, { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 400, cache_creation_input_tokens: 50 });
    sumarUsageClaude(uso, null);
    expect(uso).toEqual({ prompt: 550, cached: 400, cacheWrite: 50, completion: 20, llamadas: 1 });
  });
});

import { describe, it, expect } from "vitest";
import { envioPermitido, esDemo, correosPermitidosDemo } from "../correos-demo.ts";

const env = (o: Record<string, string>) => (n: string) => o[n];
const DEMO = "https://sfonaclosuafvlhutkon.supabase.co";
const PROD = "https://haqmmdfdzzatdnrrcgez.supabase.co";

describe("correos en la demo", () => {
  it("producción: no cambia nada", () => {
    expect(esDemo(env({ SUPABASE_URL: PROD }))).toBe(false);
    expect(envioPermitido(["cliente@x.es"], env({ SUPABASE_URL: PROD }))).toBe(true);
  });

  it("demo sin lista: no sale ninguno", () => {
    expect(envioPermitido(["cliente@x.es"], env({ SUPABASE_URL: DEMO }))).toBe(false);
  });

  it("demo con lista: solo a los permitidos, sin distinguir mayúsculas ni el nombre", () => {
    const e = env({ SUPABASE_URL: DEMO, CORREOS_DEMO_PERMITIDOS: "Pablo@Gmail.com, otro@x.es" });
    expect(correosPermitidosDemo(e)).toEqual(new Set(["pablo@gmail.com", "otro@x.es"]));
    expect(envioPermitido(["pablo@gmail.com"], e)).toBe(true);
    expect(envioPermitido(["Pablo <PABLO@gmail.com>"], e)).toBe(true);
    expect(envioPermitido(["cliente@x.es"], e)).toBe(false);
    expect(envioPermitido(["pablo@gmail.com", "cliente@x.es"], e)).toBe(false);
    expect(envioPermitido([], e)).toBe(false);
    expect(envioPermitido([null], e)).toBe(false);
  });
});

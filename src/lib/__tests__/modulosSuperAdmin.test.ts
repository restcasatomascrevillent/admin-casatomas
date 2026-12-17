/**
 * Módulos del Super Admin y «quién ve cada módulo» (15/12/2026, «que se pueda elegir qué módulos aparecen en
 * el admin, en el superadmin o se añadan más módulos»). Si alguien añade una página /super-admin sin ponerla
 * en `lib/modulosSuperAdmin.ts`, falla aquí: así no queda un módulo sin interruptor en Control del Panel.
 */
import { describe, expect, it } from "vitest";
import fuenteApp from "../../App.tsx?raw";
import App from "@/App";
import { MODULOS_PANEL } from "@/lib/modulosPanel";
import {
  GRUPOS_SUPER_ADMIN,
  MODULOS_SUPER_ADMIN,
  MODULOS_SUPER_ADMIN_PARA_EQUIPO,
  RUTAS_SUPER_ADMIN_FUERA_DEL_MENU,
  claveDadoAlEquipo,
  claveVistaSuperAdmin,
  moduloDadoAlEquipo,
  moduloSuperAdminDeRutaEquipo,
  moduloSuperAdminVisible,
} from "@/lib/modulosSuperAdmin";

const rutasSuperAdmin = [...fuenteApp.matchAll(/<Route\s+path="(\/super-admin[^"]*)"/g)].map((m) => m[1]);
const modulo = (clave: string) => MODULOS_SUPER_ADMIN.find((m) => m.clave === clave)!;

describe("catálogo del Super Admin", () => {
  it("cada ruta /super-admin de App.tsx es un módulo o está fuera del menú con su motivo", () => {
    expect(App).toBeTypeOf("function");
    expect(rutasSuperAdmin.length).toBeGreaterThan(10);
    const urls = MODULOS_SUPER_ADMIN.map((m) => m.url);
    for (const ruta of rutasSuperAdmin) {
      expect(
        urls.includes(ruta) || !!RUTAS_SUPER_ADMIN_FUERA_DEL_MENU[ruta],
        `La ruta «${ruta}» no está en src/lib/modulosSuperAdmin.ts: añade su módulo (sale en el menú y en Control del Panel) o ponla en RUTAS_SUPER_ADMIN_FUERA_DEL_MENU con el motivo.`,
      ).toBe(true);
    }
    for (const url of urls) expect(rutasSuperAdmin, url).toContain(url);
  });

  it("claves únicas, que no chocan con las del Admin Panel, y grupos conocidos", () => {
    const claves = MODULOS_SUPER_ADMIN.map((m) => m.clave);
    expect(new Set(claves).size).toBe(claves.length);
    for (const m of MODULOS_PANEL) expect(claves, m.clave).not.toContain(m.clave);
    const grupos = GRUPOS_SUPER_ADMIN.map((g) => g.id) as string[];
    for (const m of MODULOS_SUPER_ADMIN) expect(grupos).toContain(m.grupo);
  });

  it("solo Control del Panel no se puede quitar del menú", () => {
    expect(MODULOS_SUPER_ADMIN.filter((m) => !m.ocultable).map((m) => m.clave)).toEqual(["control_panel"]);
  });

  it("en tu menú: sin fila, sí; con la fila apagada, no; Control del Panel, siempre", () => {
    const apagados = new Set([claveVistaSuperAdmin("logs"), claveVistaSuperAdmin("control_panel")]);
    const isEnabled = (k: string) => !apagados.has(k);
    expect(moduloSuperAdminVisible(modulo("informes"), isEnabled)).toBe(true);
    expect(moduloSuperAdminVisible(modulo("logs"), isEnabled)).toBe(false);
    expect(moduloSuperAdminVisible(modulo("control_panel"), isEnabled)).toBe(true);
    expect(claveVistaSuperAdmin("reservas")).toBe("superadmin:reservas");
  });

  it("dar al equipo: hoy ningún módulo está preparado, y sin preparar no cuenta aunque haya fila", () => {
    expect(MODULOS_SUPER_ADMIN_PARA_EQUIPO).toEqual([]);
    const filas = [{ section_key: claveDadoAlEquipo("resenas"), enabled: true }];
    expect(moduloDadoAlEquipo(modulo("resenas"), filas)).toBe(false);
  });

  it("dar al equipo (módulo preparado): sin fila, NO; con la fila encendida, sí; y su ruta se reconoce", () => {
    const preparado = { ...modulo("resenas"), equipo: { seccion: "reservas" as const, ruta: "/resenas" } };
    expect(moduloDadoAlEquipo(preparado, [])).toBe(false);
    expect(moduloDadoAlEquipo(preparado, [{ section_key: "equipo:resenas", enabled: false }])).toBe(false);
    expect(moduloDadoAlEquipo(preparado, [{ section_key: "equipo:resenas", enabled: true }])).toBe(true);
    // Sin módulos preparados, ninguna ruta es de uno.
    expect(moduloSuperAdminDeRutaEquipo("/resenas")).toBeUndefined();
  });
});

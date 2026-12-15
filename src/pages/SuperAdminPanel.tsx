import { useEffect, useMemo, useState } from "react";
import { CircleCheck, CircleOff, Info, LayoutDashboard, Loader2, Lock } from "lucide-react";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { TiraCifras } from "@/components/panel/TiraCifras";
import { useAdminFeatureToggles } from "@/hooks/useAdminFeatureToggles";
import { useAlturaDisponible } from "@/hooks/useAlturaDisponible";
import { haceCuanto } from "@/lib/servicios";
import {
  GRUPOS_MODULOS,
  MODULOS_MENU,
  MODULOS_PANEL,
  moduloActivo,
  type IconoModulo,
  type ModuloPanel,
} from "@/lib/modulosPanel";
import {
  GRUPOS_SUPER_ADMIN,
  MODULOS_SUPER_ADMIN,
  claveDadoAlEquipo,
  claveVistaSuperAdmin,
  moduloDadoAlEquipo,
  moduloSuperAdminVisible,
  type ModuloSuperAdmin,
} from "@/lib/modulosSuperAdmin";
import { cn } from "@/lib/utils";

/**
 * Suelo (px) del alto de la página: por debajo (ventanas muy bajas, teclado
 * abierto en el móvil) deja de encoger y vuelve el scroll de página.
 */
const ALTURA_MINIMA_CONTROL = 360;

/**
 * Control del Panel (14/11/2026, «hay muchos módulos que no aparecen en el control del panel»): TODOS los
 * módulos del Admin Panel salen del catálogo (`lib/modulosPanel.ts`), agrupados y en el orden del menú,
 * tengan o no fila en `admin_feature_toggles`. Sin fila, está activado; la fila se crea al primer cambio.
 * Los que no se pueden apagar para el equipo (Dashboard, Ayuda, Avisos, Mi cuenta) salen como «Siempre activo».
 *
 * 15/12/2026 («que se pueda elegir qué módulos aparecen en el admin, en el superadmin o se añadan más
 * módulos»): cada módulo del Admin Panel lleva un segundo interruptor, «En tu menú», y debajo salen también
 * los módulos del Super Admin (`lib/modulosSuperAdmin.ts`) con el suyo. Quitarlo de tu menú no cierra la página.
 */
interface Interruptor {
  /** Sufijo del id (único por tarjeta). */
  id: string;
  /** Texto corto junto al interruptor («Equipo», «En tu menú»). */
  etiqueta: string;
  /** Nombre accesible del interruptor. */
  nombreAccesible: string;
  activo: boolean;
  /** Estado en palabras («Lo ve el equipo»…). */
  estado: string;
  guardando: boolean;
  /** No se puede cambiar todavía (el estado explica por qué). */
  bloqueado?: boolean;
  onCambiar: (activo: boolean) => void;
}

function FilaInterruptor({ clave, interruptor }: { clave: string; interruptor: Interruptor }) {
  const idInterruptor = `toggle-${clave}-${interruptor.id}`;
  const idEstado = `estado-${clave}-${interruptor.id}`;
  return (
    <div className="flex min-w-0 items-center justify-between gap-3" data-testid={`interruptor-${clave}-${interruptor.id}`}>
      <div className="flex min-w-0 flex-col">
        <Label htmlFor={idInterruptor} className="cursor-pointer text-sm font-medium leading-snug">
          {interruptor.etiqueta}
        </Label>
        <span
          id={idEstado}
          className={cn(
            "inline-flex items-center gap-1 text-xs",
            interruptor.activo ? "text-status-confirmed" : "text-muted-foreground",
          )}
        >
          {interruptor.bloqueado ? (
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          ) : interruptor.activo ? (
            <CircleCheck className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <CircleOff className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {interruptor.estado}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {interruptor.guardando && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Guardando" />}
        <Switch
          id={idInterruptor}
          checked={interruptor.activo}
          disabled={interruptor.guardando || interruptor.bloqueado}
          aria-label={interruptor.nombreAccesible}
          aria-describedby={idEstado}
          className="data-[state=checked]:bg-status-confirmed"
          onCheckedChange={interruptor.onCambiar}
        />
      </div>
    </div>
  );
}

function TarjetaModulo({
  clave,
  nombre,
  descripcion,
  icono: Icono,
  activa,
  interruptores,
  siempre,
  ultimoCambio,
}: {
  clave: string;
  nombre: string;
  descripcion: string;
  icono: IconoModulo;
  /** Aspecto de la tarjeta: atenuada si está apagada para quien manda (equipo o tu menú). */
  activa: boolean;
  interruptores: Interruptor[];
  /** Lo que no se puede apagar: su texto y el porqué. */
  siempre?: { texto: string; motivo?: string };
  ultimoCambio: string | null;
}) {
  return (
    <li
      data-testid={`funcionalidad-${clave}`}
      data-activa={activa}
      data-desactivable={!siempre}
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-xl border p-4 shadow-sm transition-colors",
        activa ? "border-border bg-card" : "border-dashed bg-muted/40",
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        <span
          aria-hidden="true"
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-lg transition-colors",
            activa ? "bg-status-confirmed/10 text-status-confirmed" : "bg-muted text-muted-foreground",
          )}
        >
          <Icono className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h4 className="text-base font-semibold leading-snug">{nombre}</h4>
          <p className="mt-0.5 text-sm leading-snug text-muted-foreground">{descripcion}</p>
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-2.5 border-t border-border/60 pt-3">
        {siempre && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 font-medium text-foreground/70">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              {siempre.texto}
            </span>
            {siempre.motivo && <span className="min-w-0 text-muted-foreground">{siempre.motivo}</span>}
          </div>
        )}
        {interruptores.map((i) => (
          <FilaInterruptor key={i.id} clave={clave} interruptor={i} />
        ))}
        {ultimoCambio && (
          <span className="text-xs text-muted-foreground" title={new Date(ultimoCambio).toLocaleString("es-ES")}>
            Último cambio {haceCuanto(ultimoCambio)}
          </span>
        )}
      </div>
    </li>
  );
}

const VISTA = "vista";

export default function SuperAdminPanel() {
  const { toggles, loading, isEnabled, setEnabled, setVisibleSuperAdmin, setDadoAlEquipo, refetch } =
    useAdminFeatureToggles();
  /** Interruptor que se está guardando: `<clave>:<id>`. */
  const [guardando, setGuardando] = useState<string | null>(null);
  // Alto de la pantalla (regla del dueño, 2026-10-07): el bloque mide justo lo
  // que queda bajo la cabecera del layout y es él quien hace scroll, no la
  // página. Sin medida (jsdom, primer pintado) cae al layout de siempre.
  const [raiz, setRaiz] = useState<HTMLDivElement | null>(null);
  const alto = useAlturaDisponible(raiz, ALTURA_MINIMA_CONTROL);

  // Al abrir Control del Panel se vuelve a preguntar (otro super admin puede haber cambiado algo).
  useEffect(() => {
    void refetch?.();
  }, [refetch]);

  const fechaDe = useMemo(() => {
    const fechas = new Map<string, string>();
    for (const t of toggles) if (t.updated_at) fechas.set(t.section_key, t.updated_at);
    return fechas;
  }, [toggles]);

  /** El cambio más reciente de las claves dadas (o null). */
  const masReciente = (claves: string[]) => {
    const f = claves.map((c) => fechaDe.get(c)).filter((x): x is string => !!x).sort();
    return f.length ? f[f.length - 1] : null;
  };

  const desactivables = MODULOS_PANEL.filter((m) => m.desactivable);
  const activos = desactivables.filter((m) => isEnabled(m.clave)).length;
  const desactivados = desactivables.length - activos;
  const ocultosEnTuMenu =
    MODULOS_MENU.filter((m) => !isEnabled(claveVistaSuperAdmin(m.clave))).length
    + MODULOS_SUPER_ADMIN.filter((m) => !moduloSuperAdminVisible(m, isEnabled)).length;
  const ultimoCambio = masReciente(toggles.map((t) => t.section_key));

  const conGuardado = async (id: string, guardar: () => Promise<boolean>) => {
    setGuardando(id);
    try {
      await guardar();
    } finally {
      setGuardando(null);
    }
  };

  const interruptoresAdmin = (modulo: ModuloPanel): Interruptor[] => {
    const lista: Interruptor[] = [];
    if (modulo.desactivable) {
      const activo = isEnabled(modulo.clave);
      lista.push({
        id: "equipo",
        etiqueta: "Equipo",
        nombreAccesible: `${modulo.nombre} para el equipo`,
        activo,
        estado: activo ? "Lo ve el equipo" : "Oculto para el equipo",
        guardando: guardando === `${modulo.clave}:equipo`,
        onCambiar: (v) => void conGuardado(`${modulo.clave}:equipo`, () => setEnabled(modulo.clave, modulo.nombre, v)),
      });
    }
    // «En tu menú» solo en los que son una entrada del menú (Avisos y Mi cuenta no lo son).
    if (modulo.enMenu) {
      const visible = isEnabled(claveVistaSuperAdmin(modulo.clave));
      lista.push({
        id: VISTA,
        etiqueta: "En tu menú",
        nombreAccesible: `${modulo.nombre} en tu menú`,
        activo: visible,
        estado: visible ? "Lo ves en tu menú" : "Quitado de tu menú (se abre con su dirección)",
        guardando: guardando === `${modulo.clave}:${VISTA}`,
        onCambiar: (v) =>
          void conGuardado(`${modulo.clave}:${VISTA}`, () => setVisibleSuperAdmin(modulo.clave, modulo.nombre, v)),
      });
    }
    return lista;
  };

  const interruptoresSuperAdmin = (modulo: ModuloSuperAdmin): Interruptor[] => {
    const lista: Interruptor[] = [];
    if (modulo.ocultable) {
      const visible = moduloSuperAdminVisible(modulo, isEnabled);
      lista.push({
        id: VISTA,
        etiqueta: "En tu menú",
        nombreAccesible: `${modulo.nombre} (Super Admin) en tu menú`,
        activo: visible,
        estado: visible ? "Lo ves en tu menú" : "Quitado de tu menú (se abre con su dirección)",
        guardando: guardando === `${modulo.clave}:${VISTA}`,
        onCambiar: (v) =>
          void conGuardado(`${modulo.clave}:${VISTA}`, () => setVisibleSuperAdmin(modulo.clave, modulo.nombre, v)),
      });
    }
    if (modulo.clave !== "control_panel") {
      const dado = moduloDadoAlEquipo(modulo, toggles);
      lista.push({
        id: "dar",
        etiqueta: "Dar al equipo",
        nombreAccesible: `Dar ${modulo.nombre} al equipo`,
        activo: dado,
        bloqueado: !modulo.equipo,
        estado: !modulo.equipo
          ? "Sin preparar: sus datos aún son solo tuyos"
          : dado
            ? "Lo ve el equipo con permiso"
            : "Solo tú",
        guardando: guardando === `${modulo.clave}:dar`,
        onCambiar: (v) => void conGuardado(`${modulo.clave}:dar`, () => setDadoAlEquipo(modulo.clave, modulo.nombre, v)),
      });
    }
    return lista;
  };

  return (
    <SuperAdminLayout>
      <div
        ref={setRaiz}
        className="flex min-w-0 flex-col gap-5 overflow-y-auto overscroll-contain"
        style={alto ? { height: alto } : undefined}
      >
        <header className="flex min-w-0 flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span
              aria-hidden="true"
              className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive sm:size-12"
            >
              <LayoutDashboard className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <h1 className="text-2xl font-bold leading-tight text-foreground">Control del Panel</h1>
              <p className="text-sm text-muted-foreground">Qué módulos ve el equipo y cuáles ves tú en cada menú.</p>
            </div>
          </div>
          {!loading && (
            <TiraCifras
              data-testid="resumen-control"
              className="w-full sm:w-auto"
              cifras={[
                { etiqueta: "Activados", valor: activos, detalle: `de ${desactivables.length}` },
                { etiqueta: "Desactivados", valor: desactivados, tono: desactivados > 0 ? "ambar" : undefined },
                { etiqueta: "Fuera de tu menú", valor: ocultosEnTuMenu },
                { etiqueta: "Último cambio", valor: <span className="text-base">{ultimoCambio ? haceCuanto(ultimoCambio) : "—"}</span> },
              ]}
            />
          )}
        </header>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground" role="status">
            <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
            Cargando los módulos…
          </div>
        ) : (
          <>
            {/* 2026-10-10: la tarjeta «Funcionalidades exclusivas de Super Admin» (9 enlaces) se quitó: repetía el
                menú lateral. Desde el 15/12/2026 los módulos del Super Admin vuelven aquí, con sus interruptores. */}
            <section aria-labelledby="titulo-funcionalidades" className="flex min-w-0 flex-col gap-4">
              <div className="min-w-0">
                <h2 id="titulo-funcionalidades" className="text-base font-semibold leading-tight">
                  Módulos del Admin Panel
                </h2>
                <p className="mt-1 flex items-start gap-1.5 text-sm text-muted-foreground">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    «Equipo»: al apagarlo desaparece del menú del equipo (administradores, managers y staff) y no se
                    puede abrir ni con su dirección; tú lo sigues viendo, marcado «Desactivado». «En tu menú»: si sale
                    en tu menú del Admin Panel; quitarlo no te cierra la página.
                  </span>
                </p>
              </div>
              {GRUPOS_MODULOS.map((grupo) => {
                const modulos = MODULOS_PANEL.filter((m) => m.grupo === grupo.id);
                if (modulos.length === 0) return null;
                const idTitulo = `grupo-modulos-${grupo.id}`;
                return (
                  <div key={grupo.id} className="flex min-w-0 flex-col gap-2">
                    <h3 id={idTitulo} className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                      {grupo.titulo}
                    </h3>
                    <ul aria-labelledby={idTitulo} className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {modulos.map((modulo) => (
                        <TarjetaModulo
                          key={modulo.clave}
                          clave={modulo.clave}
                          nombre={modulo.nombre}
                          descripcion={modulo.descripcion}
                          icono={modulo.icono}
                          activa={moduloActivo(modulo, isEnabled)}
                          interruptores={interruptoresAdmin(modulo)}
                          siempre={
                            modulo.desactivable
                              ? undefined
                              : { texto: "Siempre activo para el equipo", motivo: modulo.motivoSiempreActivo }
                          }
                          ultimoCambio={masReciente([modulo.clave, claveVistaSuperAdmin(modulo.clave)])}
                        />
                      ))}
                    </ul>
                  </div>
                );
              })}
            </section>

            <section aria-labelledby="titulo-super-admin" className="flex min-w-0 flex-col gap-4 pb-2">
              <div className="min-w-0">
                <h2 id="titulo-super-admin" className="text-base font-semibold leading-tight">
                  Módulos del Super Admin
                </h2>
                <p className="mt-1 flex items-start gap-1.5 text-sm text-muted-foreground">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Solo los ves tú. «En tu menú»: si salen en el menú del Super Admin. «Dar al equipo»: se irá
                    activando módulo a módulo cuando cada uno esté preparado (hay que abrir sus datos con permisos).
                  </span>
                </p>
              </div>
              {GRUPOS_SUPER_ADMIN.map((grupo) => {
                const modulos = MODULOS_SUPER_ADMIN.filter((m) => m.grupo === grupo.id);
                if (modulos.length === 0) return null;
                const idTitulo = `grupo-super-admin-${grupo.id}`;
                return (
                  <div key={grupo.id} className="flex min-w-0 flex-col gap-2">
                    <h3 id={idTitulo} className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                      {grupo.titulo}
                    </h3>
                    <ul aria-labelledby={idTitulo} className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {modulos.map((modulo) => (
                        <TarjetaModulo
                          key={modulo.clave}
                          clave={modulo.clave}
                          nombre={modulo.nombre}
                          descripcion={modulo.descripcion}
                          icono={modulo.icono}
                          activa={moduloSuperAdminVisible(modulo, isEnabled)}
                          interruptores={interruptoresSuperAdmin(modulo)}
                          siempre={
                            modulo.ocultable
                              ? undefined
                              : { texto: "Siempre en tu menú", motivo: modulo.motivoSiempreVisible }
                          }
                          ultimoCambio={masReciente([claveVistaSuperAdmin(modulo.clave), claveDadoAlEquipo(modulo.clave)])}
                        />
                      ))}
                    </ul>
                  </div>
                );
              })}
            </section>
          </>
        )}
      </div>
    </SuperAdminLayout>
  );
}

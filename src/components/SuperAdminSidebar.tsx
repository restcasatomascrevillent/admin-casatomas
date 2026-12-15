import { LogOut, ArrowLeft, ShieldAlert } from "lucide-react";
import { useEffect } from "react";
import { NavLink } from "@/components/NavLink";
import { useLocation, useNavigate } from "react-router-dom";
import { VersionPanel } from "@/components/panel/VersionPanel";
import { cn } from "@/lib/utils";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarHeader,
  SidebarFooter,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { useAuth } from "@/hooks/useAuth";
import { BotonUsuarioMenu } from "@/components/cuenta/BotonUsuarioMenu";
import { MenuMasModulos, type ItemMenu } from "@/components/superadmin/MenuMasModulos";
import { useAdminFeatureToggles } from "@/hooks/useAdminFeatureToggles";
import { GRUPOS_SUPER_ADMIN, MODULOS_SUPER_ADMIN, moduloSuperAdminVisible, type GrupoSuperAdmin } from "@/lib/modulosSuperAdmin";

/**
 * Menú del Super Admin: sale del catálogo `lib/modulosSuperAdmin.ts` (grupos y orden del 2026-11-03/17).
 * Desde el 15/12/2026 el dueño elige en Control del Panel qué módulos salen aquí; los que quita siguen
 * abriéndose con su dirección. Abajo del todo, en el desplegable «Más módulos», los de menos uso.
 */
export function SuperAdminSidebar() {
  const { state, isMobile, setOpenMobile } = useSidebar();
  const { signOut } = useAuth();
  const { isEnabled } = useAdminFeatureToggles();
  const navigate = useNavigate();
  const location = useLocation();
  const currentPath = location.pathname;

  const isActive = (path: string) => currentPath === path;
  // Dentro del panel deslizante (tablet vertical) el menú siempre se ve expandido.
  const isCollapsed = state === "collapsed" && !isMobile;

  const itemsDe = (grupo: GrupoSuperAdmin): ItemMenu[] =>
    MODULOS_SUPER_ADMIN.filter((m) => m.grupo === grupo && moduloSuperAdminVisible(m, isEnabled)).map((m) => ({
      title: m.nombre,
      url: m.url,
      icon: m.icono,
    }));
  const gruposMenuSuperAdmin = GRUPOS_SUPER_ADMIN.filter((g) => g.id !== "mas")
    .map((g) => ({ etiqueta: g.titulo, items: itemsDe(g.id) }))
    .filter((g) => g.items.length > 0);
  const masModulosSuperAdmin = itemsDe("mas");

  // Al navegar, el panel deslizante se cierra solo.
  useEffect(() => {
    setOpenMobile(false);
  }, [currentPath, setOpenMobile]);

  return (
    <Sidebar collapsible="icon">
      {/* El plegador vive aquí desde que SuperAdminLayout quitó su cabecera
          de escritorio (2026-10-09); mismo patrón que AppSidebar. */}
      <SidebarHeader
        className={cn(
          "h-[5.5rem] shrink-0 justify-center border-b border-sidebar-border py-2 pl-[calc((var(--sidebar-width-icon)-theme(spacing.11))/2)] pr-3",
          isCollapsed && "px-0",
        )}
      >
        <div className={cn("flex w-full min-w-0 items-center gap-2", isCollapsed && "flex-col gap-1")}>
          <SidebarTrigger className="text-sidebar-foreground hover:bg-sidebar-accent active:bg-sidebar-accent" />
          {/* Versión y entorno arriba, bien a la vista (2026-11-03); con el menú plegado, solo el número. */}
          {isCollapsed && <VersionPanel colapsado />}
          {!isCollapsed && (
            <div className="min-w-0 flex-1">
              {/* Versión a la derecha del título, en pequeño (dueño, 04/11/2026): solo el
                  número, en el color del entorno (ámbar demo, verde producción); el entorno va
                  en el tooltip y para el lector de pantalla. Con «· Producción» el título se
                  cortaba en los 16rem del menú. */}
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="flex min-w-0 items-center gap-1.5 text-base font-semibold text-destructive">
                  <ShieldAlert
                    className="h-4 w-4 shrink-0 text-destructive"
                    aria-hidden="true"
                  />
                  <span className="truncate">Super Admin</span>
                </h2>
                <VersionPanel colapsado className="font-medium" />
              </div>
              <p
                className="truncate text-xs text-sidebar-foreground/70"
                title="Control total del sistema"
              >
                Control total del sistema
              </p>
            </div>
          )}
        </div>
      </SidebarHeader>

      <SidebarContent className="gap-0">
        {gruposMenuSuperAdmin.map((grupo) => (
          <SidebarGroup key={grupo.etiqueta} className="py-1 first:pt-2">
            {/* En pantallas bajas (iPad apaisado, 768 px) sin etiquetas: así caben todos los
                módulos y «Más módulos» sin hacer scroll en el menú. */}
            <SidebarGroupLabel className="[@media(max-height:819px)]:hidden">{grupo.etiqueta}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu aria-label={grupo.etiqueta}>
                {grupo.items.map((item) => (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      asChild
                      isActive={isActive(item.url)}
                      tooltip={item.title}
                      className="rounded-lg"
                    >
                      <NavLink
                        to={item.url}
                        end={item.url === "/super-admin"}
                        aria-label={item.title}
                        className="flex items-center gap-3 rounded-lg hover:bg-sidebar-accent"
                      >
                        <item.icon
                          className="h-5 w-5 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{item.title}</span>
                      </NavLink>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}

        {/* Abajo del todo: los módulos de menos uso, plegados (si queda alguno en el menú). */}
        {masModulosSuperAdmin.length > 0 && (
          <SidebarGroup className="mt-auto border-t border-sidebar-foreground/10 py-2">
            <SidebarGroupContent>
              <SidebarMenu>
                <MenuMasModulos items={masModulosSuperAdmin} rutaActual={currentPath} />
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter className="shrink-0 border-t border-sidebar-border p-2">
        <SidebarMenu>
          {/* Dentro del Super Admin solo entra un super admin (SuperAdminRoute). */}
          <BotonUsuarioMenu tono="superadmin" esSuperAdmin rol="admin" permisos={[]} />
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Volver al Admin Panel"
              aria-label="Volver al Admin Panel"
              className="rounded-lg gap-3"
              onClick={() => navigate("/dashboard")}
            >
              <ArrowLeft aria-hidden="true" />
              <span>Volver al Admin Panel</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Cerrar sesión"
              aria-label="Cerrar sesión"
              className="rounded-lg gap-3"
              onClick={() => void signOut()}
            >
              <LogOut aria-hidden="true" />
              <span>Cerrar sesión</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

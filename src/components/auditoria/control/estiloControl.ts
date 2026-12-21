import { BookOpen, CalendarClock, Camera, ChefHat, FileText, Megaphone, MessagesSquare, Salad, Wine, type LucideIcon } from "lucide-react";
import type { CategoriaControl } from "@/lib/control/calendario";

/** Icono y color de cada categoría del control (el mismo en el calendario y en la ventana del día). */
export const ESTILO_CATEGORIA: Record<CategoriaControl, { icono: LucideIcon; chip: string; punto: string }> = {
  facturas: {
    icono: FileText,
    chip: "bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200",
    punto: "bg-sky-500",
  },
  vinos: {
    icono: Wine,
    chip: "bg-rose-100 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200",
    punto: "bg-rose-600",
  },
  fotos: {
    icono: Camera,
    chip: "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200",
    punto: "bg-amber-500",
  },
  novedades: {
    icono: Megaphone,
    chip: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200",
    punto: "bg-emerald-500",
  },
  menu: {
    icono: ChefHat,
    chip: "bg-orange-100 text-orange-900 dark:bg-orange-950/60 dark:text-orange-200",
    punto: "bg-orange-500",
  },
  tapas: {
    icono: Salad,
    chip: "bg-lime-100 text-lime-900 dark:bg-lime-950/60 dark:text-lime-200",
    punto: "bg-lime-600",
  },
  ia: {
    icono: MessagesSquare,
    chip: "bg-violet-100 text-violet-900 dark:bg-violet-950/60 dark:text-violet-200",
    punto: "bg-violet-500",
  },
  carta: {
    icono: BookOpen,
    chip: "bg-slate-200 text-slate-900 dark:bg-slate-800 dark:text-slate-200",
    punto: "bg-slate-500",
  },
  tareas: {
    icono: CalendarClock,
    chip: "bg-teal-100 text-teal-900 dark:bg-teal-950/60 dark:text-teal-200",
    punto: "bg-teal-600",
  },
};

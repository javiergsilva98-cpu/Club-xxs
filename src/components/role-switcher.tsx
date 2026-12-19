"use client";

import { useRouter } from "next/navigation";
import { DEMO_ROLE_COOKIE } from "@/lib/demo-role";

// Solo para admins: ver la app tal y como la ve un socio (para pruebas).
// Es solo un filtro visual; se actúa siempre con la ficha propia.
export function RoleSwitcher({ viewingAsSocio }: { viewingAsSocio: boolean }) {
  const router = useRouter();

  function toggle() {
    document.cookie = viewingAsSocio
      ? `${DEMO_ROLE_COOKIE}=; path=/; max-age=0`
      : `${DEMO_ROLE_COOKIE}=socio; path=/; max-age=31536000`;
    router.refresh();
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={viewingAsSocio}
      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
        viewingAsSocio
          ? "border-warning bg-warning-soft text-warning"
          : "border-border bg-card text-muted hover:text-foreground"
      }`}
    >
      {viewingAsSocio ? "Viendo como socio · salir" : "Ver como socio"}
    </button>
  );
}

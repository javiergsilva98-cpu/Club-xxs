import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    // api/cron queda fuera: Vercel Cron llama sin sesión de usuario y, si
    // pasara por aquí, se le redirigiría a /login y el keepalive nunca se
    // ejecutaría (la ruta ya se protege sola con CRON_SECRET).
    "/((?!api/cron|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};

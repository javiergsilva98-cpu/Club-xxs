import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getDemoRole, getSessionProfile } from "@/lib/demo-context";
import { NAV_BY_ROLE } from "@/lib/demo-role";
import { RoleSwitcher } from "@/components/role-switcher";
import { BottomNav } from "@/components/bottom-nav";
import { MobilePreviewButton } from "@/components/mobile-preview";
import { LogOutIcon, AlertIcon } from "@/components/icons";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("must_change_password, member_id, role")
    .eq("id", user.id)
    .single();
  if (profile?.must_change_password) {
    redirect("/cambiar-password");
  }

  // Cuenta de la tablet del club (rol socio sin ficha de socio vinculada):
  // solo tiene sentido la vista tablet, así que se manda siempre allí.
  const session = await getSessionProfile();
  if (session.role === "socio" && !profile?.member_id) {
    redirect("/tablet");
  }
  const isRealAdmin = session.role === "admin";

  const { data: ownMember } = profile?.member_id
    ? await supabase.from("members").select("avatar_url, full_name").eq("id", profile.member_id).single()
    : { data: null };

  const demoRole = await getDemoRole();
  const navItems = NAV_BY_ROLE[demoRole];
  const mobileNavItems = [{ href: "/", label: "Panel" }, ...navItems];
  // Nombre de la ficha de socio si la hay; si no, lo que va delante del @.
  const firstName = ownMember?.full_name?.split(" ")[0] ?? (user.email ?? "").split("@")[0];
  const displayName = firstName.charAt(0).toUpperCase() + firstName.slice(1);


  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-4 sm:py-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex h-10 w-10 items-center justify-center rounded-2xl bg-accent-soft text-[11px] font-extrabold text-accent"
            >
              XXS
            </Link>
            <div>
              <Link href="/perfil" className="text-sm font-semibold text-foreground hover:text-accent">
                Hola, {displayName}
              </Link>
            </div>
          </div>

          <nav className="hidden gap-x-6 sm:flex">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="text-sm text-muted transition-colors hover:text-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            {ownMember?.avatar_url && (
              <Link href="/perfil" className="hidden sm:block" aria-label="Mi perfil">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={ownMember.avatar_url} alt="" className="h-9 w-9 rounded-full object-cover" />
              </Link>
            )}
            {isRealAdmin && <MobilePreviewButton />}
            <Link
              href="/incidencias#reportar"
              aria-label="Reportar un problema"
              title="Reportar un problema"
              className="flex h-10 w-10 items-center justify-center rounded-2xl border border-border bg-card text-muted transition-colors hover:text-foreground"
            >
              <AlertIcon className="h-[18px] w-[18px]" />
            </Link>
            {isRealAdmin && <RoleSwitcher viewingAsSocio={demoRole === "socio"} />}
            <form action="/auth/signout" method="post">
              <button
                type="submit"
                aria-label="Salir"
                className="flex h-10 w-10 items-center justify-center rounded-2xl border border-border bg-card text-muted transition-colors hover:text-foreground"
              >
                <LogOutIcon className="h-[18px] w-[18px]" />
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-5 pb-28 sm:py-8 sm:pb-8">
        {children}
      </main>
      <BottomNav items={mobileNavItems} />
    </div>
  );
}

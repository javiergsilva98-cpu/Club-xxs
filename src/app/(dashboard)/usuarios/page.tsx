import { createClient } from "@/lib/supabase/server";
import { getDemoRole } from "@/lib/demo-context";
import { CLUB_ROLE_LABELS, normalizeRole } from "@/lib/demo-role";
import { SubmitButton } from "@/components/submit-button";
import { UserForm } from "./user-form";
import { ResetPasswordButton } from "./reset-password-button";
import { updateUserAccount, deleteUserAccount } from "./actions";
import { ACCOUNT_MANAGE_ROLES as USER_MANAGE_ROLES } from "@/lib/account-auth";

type ProfileRow = {
  id: string;
  email: string | null;
  role: string;
  member_id: string | null;
  members: { full_name: string } | null;
};

export default async function UsuariosPage() {
  const supabase = await createClient();
  const demoRole = await getDemoRole();

  if (!USER_MANAGE_ROLES.includes(demoRole)) {
    return (
      <p className="text-sm text-muted">
        La gestión de usuarios es cosa de los admin.
      </p>
    );
  }

  const [{ data: profilesData }, { data: membersData }, { data: authData }] = await Promise.all([
    supabase.from("profiles").select("id, email, role, member_id, members(full_name)").order("email"),
    supabase.from("members").select("id, full_name").eq("status", "activo").order("full_name"),
    supabase.auth.getUser(),
  ]);

  const profiles = (profilesData ?? []) as unknown as ProfileRow[];
  const members = membersData ?? [];
  // Para poner "[Nombre del usuario que te ha invitado]" en el mensaje
  // de invitación: la propia ficha de socio si está vinculada, si no el
  // nombre delante del @ del email (mismo respaldo que usa el saludo
  // "Hola, X" de la cabecera).
  const myProfile = profiles.find((p) => p.id === authData.user?.id);
  const inviterName =
    myProfile?.members?.full_name ??
    (myProfile?.email ? myProfile.email.split("@")[0].replace(/^./, (c) => c.toUpperCase()) : "Un socio del club");

  return (
    <div>
      <h1 className="mb-1 text-xl font-extrabold tracking-tight text-foreground">Usuarios</h1>
      <p className="mb-5 text-sm text-muted">
        El registro libre está desactivado: las cuentas se crean solo desde aquí.
      </p>

      <div className="mb-7 overflow-hidden rounded-[18px] border border-border bg-card">
        {profiles.map((p, idx) => (
          <form
            key={p.id}
            action={async (fd) => {
              "use server";
              await updateUserAccount(fd);
            }}
            className={`flex flex-wrap items-center gap-2.5 px-3.5 py-3 ${
              idx !== profiles.length - 1 ? "border-b border-border" : ""
            }`}
          >
            <input type="hidden" name="id" value={p.id} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">{p.email ?? "—"}</p>
              <p className="text-xs text-muted">{p.members?.full_name ?? "Sin vincular a socio"}</p>
            </div>
            <select
              name="role"
              defaultValue={normalizeRole(p.role)}
              className="rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-accent"
            >
              {Object.entries(CLUB_ROLE_LABELS).map(([role, label]) => (
                <option key={role} value={role}>
                  {label}
                </option>
              ))}
            </select>
            <select
              name="member_id"
              defaultValue={p.member_id ?? ""}
              className="rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-accent"
            >
              <option value="">Sin vincular</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.full_name}
                </option>
              ))}
            </select>
            <SubmitButton
              pendingLabel="..."
              className="rounded-full border border-border px-2.5 py-1 text-[11px] font-semibold text-muted transition-colors hover:text-foreground disabled:opacity-50"
            >
              Guardar
            </SubmitButton>
            <SubmitButton
              pendingLabel="..."
              formAction={async (fd) => {
                "use server";
                await deleteUserAccount(fd);
              }}
              confirmMessage={`¿Eliminar la cuenta de ${p.email ?? "este usuario"}? Perderá el acceso de inmediato y no se puede deshacer.`}
              className="rounded-full border border-border px-2.5 py-1 text-[11px] font-semibold text-warning transition-colors hover:bg-warning-soft disabled:opacity-50"
            >
              Eliminar
            </SubmitButton>
            <ResetPasswordButton profileId={p.id} email={p.email ?? ""} />
          </form>
        ))}
        {profiles.length === 0 && (
          <p className="px-3.5 py-6 text-center text-sm text-muted">Todavía no hay cuentas.</p>
        )}
      </div>

      <p className="mb-2.5 text-xs font-bold uppercase tracking-wide text-muted">Crear usuario</p>
      <UserForm members={members} inviterName={inviterName} />
    </div>
  );
}

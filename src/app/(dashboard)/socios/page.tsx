import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getDemoRole, getDemoMemberIdCookie } from "@/lib/demo-context";
import { roleLabel } from "@/lib/demo-role";
import { PinForm } from "@/components/pin-form";
import { ExportLink } from "@/components/export-link";
import { SubmitButton } from "@/components/submit-button";
import { MemberForm } from "./member-form";
import { toggleMemberStatus } from "./actions";
import {
  MEMBER_MANAGE_ROLES,
  ACCOUNT_MANAGE_ROLES as ACCOUNT_CREATE_ROLES,
  EXPORT_ROLES,
} from "@/lib/permissions";

function nextKeyNumber(members: { key_number: string | null }[]): string {
  const numeric = members
    .map((m) => m.key_number)
    .filter((k): k is string => !!k && /^\d+$/.test(k))
    .map(Number);
  const next = numeric.length > 0 ? Math.max(...numeric) + 1 : 1;
  return String(next).padStart(2, "0");
}

function initials(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export default async function SociosPage() {
  const supabase = await createClient();
  const demoRole = await getDemoRole();

  if (demoRole === "bodeguero") {
    return (
      <p className="text-sm text-muted">
        La ficha de socios solo la gestionan los admin.
      </p>
    );
  }

  const now = new Date();
  const currentMonthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  const [{ data: members }, { data: cuotas }, { data: authData }] = await Promise.all([
    supabase.from("members").select("id, full_name, club_role, status, key_number, joined_at").order("full_name"),
    supabase
      .from("treasury_movements")
      .select("member_id")
      .eq("movement_type", "cuota")
      .gte("movement_date", currentMonthStart),
    supabase.auth.getUser(),
  ]);
  // Para el mensaje de invitación al dar de alta (mismo criterio que
  // /usuarios): la propia ficha de socio si está vinculada, si no el
  // nombre delante del @ del email.
  const { data: myProfile } = authData.user
    ? await supabase.from("profiles").select("email, members(full_name)").eq("id", authData.user.id).single()
    : { data: null };
  const myProfileMember = myProfile?.members as unknown as { full_name: string } | null;
  const inviterName =
    myProfileMember?.full_name ??
    (myProfile?.email ? myProfile.email.split("@")[0].replace(/^./, (c: string) => c.toUpperCase()) : "Un socio del club");

  const paidIds = new Set((cuotas ?? []).map((c) => c.member_id));
  const rows = (members ?? []).map((m) => ({ ...m, cuotaAlDia: paidIds.has(m.id) }));

  // Secretario (Fase 10: rol pendiente de definir del todo) se trata
  // como un socio normal en esta pantalla — solo ve su propia ficha.
  if (demoRole === "socio") {
    const cookieId = await getDemoMemberIdCookie();
    const me = rows.find((m) => m.id === cookieId) ?? rows.filter((m) => m.club_role === "socio")[0];

    return (
      <div>
        <div className="mb-5 flex items-center justify-between">
          <h1 className="text-xl font-extrabold tracking-tight text-foreground">Mi ficha</h1>
          <Link href="/perfil" className="text-xs font-semibold text-accent hover:underline">
            Editar perfil →
          </Link>
        </div>
        {me ? (
          <div className="rounded-[18px] border border-border bg-card p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-lg font-extrabold text-accent">
                {initials(me.full_name)}
              </div>
              <div>
                <p className="text-base font-bold text-foreground">{me.full_name}</p>
                <p className="text-sm text-muted">{roleLabel(me.club_role)}</p>
              </div>
            </div>
            <div className="mt-5 divide-y divide-border border-t border-border">
              <Field label="Estado" value={<span className="capitalize">{me.status}</span>} />
              <Field label="Nº de llave" value={me.key_number ?? "—"} />
              <Field
                label="Cuota"
                value={
                  <span className={me.cuotaAlDia ? "text-success" : "text-warning"}>
                    {me.cuotaAlDia ? "Al día" : "Pendiente"}
                  </span>
                }
              />
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted">Todavía no hay socios.</p>
        )}
      </div>
    );
  }

  const canManage = MEMBER_MANAGE_ROLES.includes(demoRole);

  // PIN de la tablet: quién lo tiene ya. Si la migración 0031 aún no está
  // aplicada la función no existe y se oculta la sección.
  const { data: pinData, error: pinError } = canManage
    ? await supabase.rpc("tablet_members")
    : { data: null, error: null };
  const pinById = new Map(
    ((pinData ?? []) as { id: string; has_pin: boolean }[]).map((p) => [p.id, p.has_pin]),
  );
  const showPins = canManage && !pinError && pinData !== null;

  return (
    <div>
      <div className="mb-5 flex items-center justify-between">
        <h1 className="text-xl font-extrabold tracking-tight text-foreground">Socios</h1>
        <div className="flex items-center gap-3">
          {EXPORT_ROLES.includes(demoRole) && <ExportLink href="/api/export/socios" label="Exportar" />}
          {ACCOUNT_CREATE_ROLES.includes(demoRole) && (
            <a
              href="#alta"
              className="rounded-full bg-accent px-3.5 py-2 text-xs font-bold text-accent-foreground"
            >
              + Dar de alta
            </a>
          )}
        </div>
      </div>
      <div className="mb-7 overflow-hidden rounded-[18px] border border-border bg-card">
        {rows.map((m, idx) => (
          <div
            key={m.id}
            className={`flex items-center gap-3 px-3.5 py-3 ${idx !== rows.length - 1 ? "border-b border-border" : ""}`}
          >
            <div className="flex h-[38px] w-[38px] flex-shrink-0 items-center justify-center rounded-xl bg-accent-soft text-xs font-extrabold text-accent">
              {initials(m.full_name)}
            </div>
            <div className="flex-1">
              <p className="text-sm font-semibold text-foreground">{m.full_name}</p>
              <p className="text-xs capitalize text-muted">
                {roleLabel(m.club_role)} · {m.status}
                {m.key_number ? ` · llave ${m.key_number}` : ""}
              </p>
            </div>
            <span
              className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                m.cuotaAlDia ? "bg-success-soft text-success" : "bg-warning-soft text-warning"
              }`}
            >
              {m.cuotaAlDia ? "Al día" : "Pendiente"}
            </span>
            {canManage && (
              <form
                action={async (fd) => {
                  "use server";
                  await toggleMemberStatus(fd);
                }}
              >
                <input type="hidden" name="id" value={m.id} />
                <input type="hidden" name="next_status" value={m.status === "activo" ? "baja" : "activo"} />
                <SubmitButton
                  pendingLabel="..."
                  className="rounded-full border border-border px-2.5 py-1 text-[11px] font-semibold text-muted transition-colors hover:text-foreground disabled:opacity-50"
                >
                  {m.status === "activo" ? "Dar de baja" : "Reactivar"}
                </SubmitButton>
              </form>
            )}
          </div>
        ))}
        {rows.length === 0 && (
          <p className="px-3.5 py-6 text-center text-sm text-muted">Todavía no hay socios.</p>
        )}
      </div>

      {showPins && (
        <>
          <p className="mb-1 text-xs font-bold uppercase tracking-wide text-muted">PIN de la tablet</p>
          <p className="mb-2.5 text-xs text-muted">
            Cada socio necesita un PIN de 4 números para pedir en la tablet. Quien tiene cuenta puede
            crearlo en Mi perfil; para el resto, créalo aquí y díselo en persona.
          </p>
          <div className="mb-7 overflow-hidden rounded-[18px] border border-border bg-card">
            {rows
              .filter((m) => m.status === "activo")
              .map((m, idx, arr) => (
                <div key={m.id} className={`px-3.5 py-3 ${idx !== arr.length - 1 ? "border-b border-border" : ""}`}>
                  <PinForm memberId={m.id} hasPin={pinById.get(m.id) === true} title={m.full_name} compact />
                </div>
              ))}
          </div>
        </>
      )}

      {ACCOUNT_CREATE_ROLES.includes(demoRole) && (
        <>
          <p id="alta" className="mb-1 scroll-mt-24 text-xs font-bold uppercase tracking-wide text-muted">Dar de alta un socio</p>
          <p className="mb-2.5 text-xs text-muted">
            Crea la ficha y su cuenta de acceso a la vez. Te da una contraseña provisional y un mensaje para enviárselo; tendrá que cambiarla al entrar.
          </p>
          <MemberForm suggestedKeyNumber={nextKeyNumber(rows)} inviterName={inviterName} />
        </>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between py-2.5">
      <span className="text-sm text-muted">{label}</span>
      <span className="text-sm font-semibold text-foreground">{value}</span>
    </div>
  );
}

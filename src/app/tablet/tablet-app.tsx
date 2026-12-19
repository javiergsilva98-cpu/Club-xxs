"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tabletLogin, tabletOrder, tabletGuestOrder, tabletRecentOrders, type RecentOrder } from "./actions";
import { CupIcon, CheckIcon, XIcon, LockIcon, UserPlusIcon, LogOutIcon } from "@/components/icons";

type Member = { id: string; full_name: string; has_pin: boolean };
type MenuItem = {
  id: string;
  name: string;
  category: string;
  price: number;
  guest_price: number | null;
};

type Screen = "who" | "pin" | "guest" | "menu";

// Si nadie toca la pantalla en este tiempo, la tablet vuelve al inicio y
// "olvida" el PIN, por si alguien se va sin pulsar Terminar.
const IDLE_MS = 60_000;
// Aunque se siga usando, la sesión de un socio se cierra a los 3 minutos
// de meter el PIN: da tiempo de sobra para pedir y evita que otro pida a
// su nombre si se deja la tablet abierta.
const MAX_SESSION_MS = 3 * 60_000;

function eur(n: number) {
  return `${n.toFixed(2)} €`;
}

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase();
}

export function TabletApp({
  members,
  menu,
  setupError,
}: {
  members: Member[];
  menu: MenuItem[];
  setupError: string | null;
}) {
  const [screen, setScreen] = useState<Screen>("who");
  const [member, setMember] = useState<Member | null>(null);
  // Invitado que viene solo a la barra: sin socio, con su nombre.
  const [guestName, setGuestName] = useState("");
  const [isGuestSession, setIsGuestSession] = useState(false);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [search, setSearch] = useState("");
  const [confirming, setConfirming] = useState<MenuItem | null>(null);
  const [ordering, setOrdering] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [lastOrder, setLastOrder] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentOrder[]>([]);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reset = useCallback(() => {
    setScreen("who");
    setMember(null);
    setGuestName("");
    setIsGuestSession(false);
    setPin("");
    setPinError(null);
    setSearch("");
    setConfirming(null);
    setOrderError(null);
    setLastOrder(null);
    setRecent([]);
  }, []);

  // Temporizador de inactividad: se reinicia con cada toque.
  useEffect(() => {
    function bump() {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(reset, IDLE_MS);
    }
    bump();
    window.addEventListener("pointerdown", bump);
    window.addEventListener("keydown", bump);
    return () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
    };
  }, [reset]);

  // Límite total de la sesión del socio, cuente o no la actividad.
  useEffect(() => {
    if (screen !== "menu") return;
    const timer = setTimeout(reset, MAX_SESSION_MS);
    return () => clearTimeout(timer);
  }, [screen, reset]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? members.filter((m) => m.full_name.toLowerCase().includes(q)) : members;
  }, [members, search]);

  const categories = useMemo(() => {
    const labels: Record<string, string> = { bebida: "Bebidas", aperitivo: "Aperitivos" };
    const groups = new Map<string, MenuItem[]>();
    for (const item of menu) {
      const list = groups.get(item.category) ?? [];
      list.push(item);
      groups.set(item.category, list);
    }
    return [...groups.entries()].map(([key, items]) => ({ key, label: labels[key] ?? key, items }));
  }, [menu]);

  function chooseMember(m: Member) {
    setMember(m);
    setPin("");
    setPinError(m.has_pin ? null : "Todavía no tienes PIN. Créalo en Mi perfil desde el móvil o pídeselo a un admin.");
    setScreen("pin");
  }

  async function submitPin(fullPin: string) {
    if (!member) return;
    setChecking(true);
    setPinError(null);
    const result = await tabletLogin(member.id, fullPin);
    setChecking(false);
    if (result.error) {
      setPinError(result.error);
      setPin("");
      return;
    }
    setScreen("menu");
    tabletRecentOrders(member.id, fullPin).then(setRecent);
  }

  function pressDigit(d: string) {
    if (checking || pin.length >= 4) return;
    const next = pin + d;
    setPin(next);
    setPinError(null);
    if (next.length === 4) submitPin(next);
  }

  // Cada pedido obliga a elegir: para mí o para un invitado.
  async function confirmOrder(isGuest: boolean) {
    if (!confirming || (!member && !isGuestSession)) return;
    setOrdering(true);
    setOrderError(null);
    const result = member
      ? await tabletOrder(member.id, pin, confirming.id, isGuest)
      : await tabletGuestOrder(guestName, confirming.id);
    setOrdering(false);
    if (result.error) {
      setOrderError(result.error);
      return;
    }
    const price = isGuest ? confirming.guest_price || confirming.price : confirming.price;
    setLastOrder(`${confirming.name}${isGuest ? " (invitado)" : ""} · ${eur(price)}`);
    setConfirming(null);
    if (member) tabletRecentOrders(member.id, pin).then(setRecent);
  }

  function startGuest() {
    setMember(null);
    setGuestName("");
    setScreen("guest");
  }

  function confirmGuestName() {
    if (!guestName.trim()) return;
    setIsGuestSession(true);
    setScreen("menu");
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="flex items-center justify-between gap-4 border-b border-border bg-card px-6 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-accent text-sm font-extrabold text-accent-foreground">
            XXS
          </div>
          <div>
            <p className="text-lg font-extrabold tracking-tight text-foreground">Pedidos</p>
            <p className="text-xs text-muted">
              {screen === "menu" && member
                ? `Pidiendo como ${member.full_name}`
                : screen === "menu" && isGuestSession
                  ? `Pidiendo como ${guestName.trim()} (invitado)`
                  : "Toca tu nombre para empezar"}
            </p>
          </div>
        </div>
        {screen !== "who" ? (
          <button
            type="button"
            onClick={reset}
            className="flex items-center gap-2 rounded-2xl bg-foreground px-5 py-3 text-base font-bold text-background"
          >
            <LogOutIcon className="h-5 w-5" />
            {screen === "menu" ? "Terminar" : "Volver"}
          </button>
        ) : (
          <form action="/auth/signout" method="post">
            <button type="submit" className="text-xs text-muted underline-offset-2 hover:underline">
              Cerrar sesión de la tablet
            </button>
          </form>
        )}
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-6">
        {setupError && (
          <div className="mb-5 rounded-2xl border border-warning/30 bg-warning-soft p-4 text-sm text-warning">
            La tablet todavía no está preparada (falta aplicar la migración 0031 en la base de datos). Avisa a un admin.
          </div>
        )}

        {screen === "who" && (
          <div>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar mi nombre…"
              className="mb-5 w-full rounded-2xl border border-border bg-card px-5 py-4 text-lg text-foreground outline-none focus:border-accent"
            />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              <button
                type="button"
                onClick={startGuest}
                className="flex items-center gap-3 rounded-[22px] border-2 border-dashed border-accent/50 bg-card p-4 text-left transition-colors active:scale-[0.98] hover:border-accent"
              >
                <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
                  <UserPlusIcon className="h-6 w-6" />
                </span>
                <span className="text-base font-bold leading-tight text-foreground">
                  Soy invitado
                  <span className="block text-xs font-medium text-muted">Vengo sin socio</span>
                </span>
              </button>
              {filteredMembers.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => chooseMember(m)}
                  className="flex items-center gap-3 rounded-[22px] border border-border bg-card p-4 text-left transition-colors active:scale-[0.98] hover:border-accent"
                >
                  <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-base font-extrabold text-accent">
                    {initials(m.full_name)}
                  </span>
                  <span className="text-base font-bold leading-tight text-foreground">{m.full_name}</span>
                </button>
              ))}
            </div>
            {filteredMembers.length === 0 && (
              <p className="py-10 text-center text-muted">No hay ningún socio con ese nombre.</p>
            )}
          </div>
        )}

        {screen === "guest" && (
          <form
            className="mx-auto flex max-w-sm flex-col items-center pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              confirmGuestName();
            }}
          >
            <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-accent-soft text-accent">
              <UserPlusIcon className="h-8 w-8" />
            </span>
            <p className="mt-3 text-xl font-extrabold text-foreground">Pedir como invitado</p>
            <p className="mt-1 text-center text-sm text-muted">
              Escribe tu nombre. Pides a precio de invitado y pagas cada pedido en el momento con tarjeta
              en el datáfono.
            </p>
            <input
              autoFocus
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              maxLength={80}
              placeholder="Tu nombre"
              className="mt-5 w-full rounded-2xl border border-border bg-card px-5 py-4 text-center text-lg text-foreground outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={!guestName.trim()}
              className="mt-4 w-full rounded-2xl bg-accent px-4 py-4 text-base font-bold text-accent-foreground disabled:opacity-50"
            >
              Continuar
            </button>
            <p className="mt-4 text-center text-xs text-muted">
              ¿Vienes con un socio? Que lo pida él desde su nombre y elija «Para un invitado».
            </p>
          </form>
        )}

        {screen === "pin" && member && (
          <div className="mx-auto flex max-w-sm flex-col items-center pt-4">
            <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-accent-soft text-xl font-extrabold text-accent">
              {initials(member.full_name)}
            </span>
            <p className="mt-3 text-xl font-extrabold text-foreground">{member.full_name}</p>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
              <LockIcon className="h-4 w-4" /> Escribe tu PIN de 4 números
            </p>
            <div className="mt-5 flex gap-3" aria-live="polite">
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={`h-4 w-4 rounded-full ${i < pin.length ? "bg-accent" : "border-2 border-border bg-card"}`}
                />
              ))}
            </div>
            <p className="mt-3 min-h-5 text-center text-sm font-semibold text-red-600">
              {checking ? <span className="text-muted">Comprobando…</span> : pinError}
            </p>
            <div className="mt-3 grid w-full grid-cols-3 gap-3">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                <KeypadButton key={d} onClick={() => pressDigit(d)}>
                  {d}
                </KeypadButton>
              ))}
              <span />
              <KeypadButton onClick={() => pressDigit("0")}>0</KeypadButton>
              <KeypadButton onClick={() => setPin((p) => p.slice(0, -1))} aria-label="Borrar">
                ⌫
              </KeypadButton>
            </div>
          </div>
        )}

        {screen === "menu" && (member || isGuestSession) && (
          <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
            <div>
              {lastOrder && (
                <div className="mb-5 flex items-center gap-3 rounded-2xl border border-success/30 bg-success-soft p-4">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-success text-white">
                    <CheckIcon className="h-5 w-5" />
                  </span>
                  <div className="flex-1">
                    <p className="text-base font-bold text-success">Apuntado: {lastOrder}</p>
                    <p className="text-sm text-success/80">
                      {isGuestSession
                        ? "Págalo ahora con tarjeta en el datáfono. Puedes pedir algo más o pulsar Terminar."
                        : "Puedes pedir algo más o pulsar Terminar."}
                    </p>
                  </div>
                </div>
              )}

              {categories.map((cat) => (
                <section key={cat.key} className="mb-6">
                  <p className="mb-3 text-xs font-bold uppercase tracking-wide text-muted">{cat.label}</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {cat.items.map((item) => (
                      <div key={item.id} className="rounded-[22px] border border-border bg-card p-4">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft">
                          <CupIcon className="h-5 w-5 text-accent" />
                        </div>
                        <p className="mt-3 min-h-10 text-base font-bold leading-tight text-foreground">{item.name}</p>
                        <button
                          type="button"
                          onClick={() => {
                            setOrderError(null);
                            setConfirming(item);
                          }}
                          className="mt-3 w-full rounded-2xl bg-accent px-3 py-3 text-base font-bold text-accent-foreground active:scale-95"
                        >
                          {eur(isGuestSession ? item.guest_price || item.price : item.price)}
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
              {categories.length === 0 && (
                <div className="rounded-[22px] border border-dashed border-border bg-card p-8 text-center">
                  <p className="text-lg font-bold text-foreground">La carta estará disponible muy pronto</p>
                  <p className="mt-1 text-sm text-muted">Todavía no hay productos para pedir.</p>
                </div>
              )}
            </div>

            {member && (
            <aside className="h-fit rounded-[22px] border border-border bg-card p-4">
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">Tus últimos pedidos</p>
              {recent.length === 0 && <p className="text-sm text-muted">Nada todavía.</p>}
              <ul className="flex flex-col gap-2">
                {recent.map((r, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-foreground">
                      {r.item_name}
                      {r.is_guest && <span className="text-muted"> · invitado</span>}
                      <span className="block text-xs text-muted">
                        {new Date(r.consumed_at).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}
                      </span>
                    </span>
                    <span className="font-bold text-foreground">{eur(Number(r.unit_price))}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-muted">
                ¿Algo mal apuntado? Repórtalo desde Incidencias en el móvil o avisa a un admin.
              </p>
            </aside>
            )}
          </div>
        )}
      </main>

      {confirming && (member || isGuestSession) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6" onClick={() => setConfirming(null)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-[28px] bg-card p-6">
            <div className="flex items-start justify-between">
              <p className="text-lg font-extrabold text-foreground">{confirming.name}</p>
              <button type="button" onClick={() => setConfirming(null)} aria-label="Cerrar" className="text-muted">
                <XIcon className="h-5 w-5" />
              </button>
            </div>
            {member ? (
              <p className="mt-1 text-sm text-muted">
                ¿Para quién es? Se apunta a la cuenta de {member.full_name} y no se puede deshacer.
              </p>
            ) : (
              <p className="mt-1 text-sm text-muted">
                Se apunta a nombre de {guestName.trim()} (invitado) y se paga en el momento con tarjeta en el
                datáfono.
              </p>
            )}
            {orderError && <p className="mt-3 text-sm font-semibold text-red-600">{orderError}</p>}
            {!member && (
              <button
                type="button"
                onClick={() => confirmOrder(true)}
                disabled={ordering}
                className="mt-5 flex w-full flex-col items-center gap-1 rounded-2xl bg-accent px-4 py-5 text-accent-foreground disabled:opacity-50"
              >
                <span className="text-base font-bold">Apuntar y pagar con tarjeta</span>
                <span className="text-2xl font-extrabold">{eur(confirming.guest_price || confirming.price)}</span>
              </button>
            )}
            {member && (
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => confirmOrder(false)}
                disabled={ordering}
                className="flex flex-col items-center gap-1 rounded-2xl bg-accent px-4 py-5 text-accent-foreground disabled:opacity-50"
              >
                <span className="text-base font-bold">Para mí</span>
                <span className="text-2xl font-extrabold">{eur(confirming.price)}</span>
              </button>
              <button
                type="button"
                onClick={() => confirmOrder(true)}
                disabled={ordering}
                className="flex flex-col items-center gap-1 rounded-2xl border-2 border-accent px-4 py-5 text-accent disabled:opacity-50"
              >
                <span className="flex items-center gap-1.5 text-base font-bold">
                  <UserPlusIcon className="h-4 w-4" />
                  Para un invitado
                </span>
                <span className="text-2xl font-extrabold">{eur(confirming.guest_price || confirming.price)}</span>
              </button>
            </div>
            )}
            <button
              type="button"
              onClick={() => setConfirming(null)}
              className="mt-3 w-full rounded-2xl border border-border px-4 py-3 text-base font-semibold text-muted"
            >
              {ordering ? "Apuntando…" : "Cancelar"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function KeypadButton({
  children,
  onClick,
  ...rest
}: {
  children: React.ReactNode;
  onClick: () => void;
  "aria-label"?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      {...rest}
      className="flex h-16 items-center justify-center rounded-2xl border border-border bg-card text-2xl font-bold text-foreground active:scale-95 active:bg-accent-soft"
    >
      {children}
    </button>
  );
}

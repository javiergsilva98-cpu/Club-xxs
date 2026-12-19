import Link from "next/link";
import { getDemoRole } from "@/lib/demo-context";

// Instrucciones básicas para socios. Texto corto a propósito: lo justo
// para pedir, ver lo que se debe y avisar de un problema.

const SECTIONS: { title: string; steps: React.ReactNode[] }[] = [
  {
    title: "1. Tu PIN para la tablet",
    steps: [
      <>
        En el club hay una tablet para apuntar lo que tomas. Para usarla necesitas un <b>PIN de 4 números</b>.
      </>,
      <>
        Si tienes cuenta en la app, créalo en <Link href="/perfil" className="font-semibold text-accent">Mi perfil</Link>{" "}
        → «PIN para la tablet».
      </>,
      <>Si no tienes cuenta, pídele a un admin que te lo cree. No compartas tu PIN con nadie.</>,
    ],
  },
  {
    title: "2. Pedir en la tablet",
    steps: [
      <>Toca tu nombre (puedes buscarlo arriba).</>,
      <>Escribe tu PIN.</>,
      <>Toca lo que vas a tomar.</>,
      <>
        Al tocar un producto eliges «Para mí» o «Para un invitado» (tiene otro precio). Si un invitado viene solo, puede pedir con «Soy invitado» escribiendo su nombre y paga en el momento con tarjeta.
      </>,
      <>
        Al acabar pulsa <b>Terminar</b>. Si se te olvida, la tablet vuelve sola al inicio al minuto sin tocarla o a los 3 minutos.
      </>,
    ],
  },
  {
    title: "3. Pedir desde el móvil",
    steps: [
      <>
        Entra en <Link href="/consumos" className="font-semibold text-accent">Pedidos</Link>, toca el precio del
        artículo y confirma.
      </>,
      <>Las botellas para compartir se apuntan desde aquí: eliges con quién y el precio se reparte.</>,
      <>Un pedido confirmado no se puede borrar. Si te has equivocado, repórtalo (punto 5).</>,
    ],
  },
  {
    title: "4. Ver lo que debes y tu cuota",
    steps: [
      <>
        En <Link href="/tesoreria" className="font-semibold text-accent">Mi cuenta</Link> ves tu saldo de
        consumiciones, todos tus cargos y pagos, y si la cuota del mes está pagada.
      </>,
      <>Si la cuota está pendiente, también te sale un aviso en el Panel.</>,
    ],
  },
  {
    title: "5. Avisar de un problema",
    steps: [
      <>
        Toca el icono de aviso (⚠) arriba a la derecha o entra en{" "}
        <Link href="/incidencias" className="font-semibold text-accent">Incidencias</Link>.
      </>,
      <>
        Elige qué pasa (algo roto, falta material, un pedido mal apuntado, un fallo de la app…) y descríbelo en
        una frase.
      </>,
      <>Verás en la misma pantalla si está pendiente, en revisión o resuelta.</>,
    ],
  },
];

export default async function AyudaPage() {
  const role = await getDemoRole();
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-xl font-extrabold tracking-tight text-foreground">Cómo usar la app</h1>
      <p className="mb-6 mt-1 text-sm text-muted">Lo básico en cinco pasos.</p>
      <div className="flex flex-col gap-3">
        {SECTIONS.map((s) => (
          <section key={s.title} className="rounded-[18px] border border-border bg-card p-4">
            <h2 className="text-base font-bold text-foreground">{s.title}</h2>
            <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-sm text-foreground/90">
              {s.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ul>
          </section>
        ))}
        {role === "admin" && (
          <section className="rounded-[18px] border border-accent/30 bg-accent-soft p-4">
            <h2 className="text-base font-bold text-accent">Para admins</h2>
            <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-sm text-foreground/90">
              <li>
                <b>Preparar la tablet:</b> crea en Usuarios una cuenta con rol Socio y <i>sin</i> ficha de socio
                vinculada (por ejemplo «Tablet del club»). Inicia sesión con ella en la tablet: entra directamente en
                la vista de pedidos.
              </li>
              <li>
                <b>PIN de los socios sin cuenta:</b> en Socios → «PIN de la tablet».
              </li>
              <li>
                También puedes abrir la vista tablet desde tu cuenta en{" "}
                <Link href="/tablet" className="font-semibold text-accent">/tablet</Link>.
              </li>
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

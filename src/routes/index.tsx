import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Lock, Radar, ShieldCheck } from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Nova Cockpit — Signaux crypto & supervision Bitpanda" },
      {
        name: "description",
        content:
          "Cockpit privé de signaux crypto court terme et de supervision de production, synchronisé sur Bitpanda Fusion en USD.",
      },
      { property: "og:title", content: "Nova Cockpit — Signaux crypto & supervision" },
      { property: "og:description", content: "Supervision de production et signaux crypto en USD, provider unique Bitpanda Fusion." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: LandingPage,
});

const POINTS = [
  {
    icon: Radar,
    title: "Provider unique",
    text: "Bitpanda Fusion est la seule source externe. Aucune balance locale, aucune valeur héritée.",
  },
  {
    icon: ShieldCheck,
    title: "Rôles et permissions",
    text: "Super-admin, admin, modérateur et lecteur : chaque action est vérifiée côté serveur.",
  },
  {
    icon: Lock,
    title: "Clé API protégée",
    text: "La clé Bitpanda est chiffrée côté backend et n'est jamais renvoyée à l'interface.",
  },
];

function LandingPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-8 px-5 py-16">
      <div>
        <p className="text-xs uppercase tracking-widest text-primary">Nova Cockpit</p>
        <h1 className="mt-3 font-display text-3xl font-semibold sm:text-4xl">
          Signaux crypto et supervision de production, en USD.
        </h1>
        <p className="mt-3 max-w-xl text-sm text-muted-foreground">
          Application privée. Tous les calculs métier restent bloqués tant que la synchronisation Bitpanda
          Fusion n'est pas confirmée.
        </p>
        <Link
          to="/auth"
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          Se connecter <ArrowRight className="size-4" />
        </Link>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {POINTS.map((p) => (
          <div key={p.title} className="rounded-xl border border-border bg-surface-1 p-4">
            <p.icon className="size-4 text-primary" />
            <h2 className="mt-2 text-sm font-semibold">{p.title}</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{p.text}</p>
          </div>
        ))}
      </div>
    </main>
  );
}
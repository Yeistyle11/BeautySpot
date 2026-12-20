"use client";

// Layout publico del marketplace: barra superior con acceso o identidad del usuario.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LogIn, User, LogOut } from "lucide-react";
import { LogoBeautySpot } from "@/components/ui/logo-beautyspot";
import { useSesion } from "@/lib/use-sesion";
import { useLogout } from "@/lib/use-logout";

/** Cabecera y pie comunes a las paginas publicas del escaparate. */
export default function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { hydrated, role, user } = useSesion();
  const cerrarSesion = useLogout();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const botonRef = useRef<HTMLButtonElement>(null);

  // El menu se cierra al pulsar fuera y con Escape; sin lo segundo, quien navega
  // con teclado no tiene forma de descartarlo.
  useEffect(() => {
    function alPulsarFuera(e: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setDropdownOpen(false);
      }
    }
    function alPulsarTecla(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setDropdownOpen(false);
        botonRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", alPulsarFuera);
    document.addEventListener("keydown", alPulsarTecla);
    return () => {
      document.removeEventListener("mousedown", alPulsarFuera);
      document.removeEventListener("keydown", alPulsarTecla);
    };
  }, []);

  const isAuthenticated = hydrated && !!role;

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary/5 via-background to-primary/10">
      <a
        href="#contenido"
        className="sr-only bg-primary text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:px-4 focus:py-2 focus:ring-2 focus:ring-ring"
      >
        Saltar al contenido
      </a>
      <header className="sticky top-0 z-50 border-b bg-background/80 backdrop-blur-sm">
        <nav
          aria-label="Principal"
          className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4"
        >
          <Link href="/marketplace" className="flex items-center gap-2">
            <LogoBeautySpot tamano="md" tono="bitono" />
          </Link>
          {isAuthenticated ? (
            <div className="relative" ref={dropdownRef}>
              <button
                ref={botonRef}
                onClick={() => setDropdownOpen(!dropdownOpen)}
                aria-haspopup="menu"
                aria-expanded={dropdownOpen}
                className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                  {(user?.name ?? "U").charAt(0).toUpperCase()}
                </div>
                <span className="hidden sm:inline">
                  {user?.name ?? "Mi cuenta"}
                </span>
              </button>
              {dropdownOpen && (
                <div
                  role="menu"
                  className="absolute right-0 z-50 mt-2 w-48 rounded-lg border bg-popover py-1 shadow-raised"
                >
                  <Link
                    href="/dashboard/client"
                    role="menuitem"
                    className="flex items-center gap-2 px-4 py-2 text-sm transition-colors hover:bg-accent"
                    onClick={() => setDropdownOpen(false)}
                  >
                    <User className="h-4 w-4" />
                    Mi Panel
                  </Link>
                  <button
                    role="menuitem"
                    onClick={async () => {
                      await cerrarSesion();
                      setDropdownOpen(false);
                    }}
                    className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm transition-colors hover:bg-accent"
                  >
                    <LogOut className="h-4 w-4" />
                    Cerrar sesión
                  </button>
                </div>
              )}
            </div>
          ) : (
            <Link
              href="/login"
              className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              <LogIn className="h-4 w-4" />
              Iniciar sesión
            </Link>
          )}
        </nav>
      </header>
      <main id="contenido">{children}</main>
      {/* La captacion de negocios, aparte del escaparate. */}
      <footer className="border-t bg-background py-6 text-center text-sm text-muted-foreground">
        <p>
          Reserva en barberías, salones de belleza, spas y centros estéticos
          cerca de ti.
        </p>
        <p className="mt-2">
          ¿Tienes un negocio?{" "}
          <Link
            href="/registro"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Publícalo gratis
          </Link>
        </p>
      </footer>
    </div>
  );
}

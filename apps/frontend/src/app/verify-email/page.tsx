"use client";

// Pagina de confirmacion de cuenta: canjea el token que llega por correo y fija
// la contrasena. La elige quien abre el enlace, que es quien tiene el buzon: la
// del alta no vale, porque pudo darla otra persona con este correo. Es la URL
// que arma el enlace del email.
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { SubmitButton } from "@/components/ui/submit-button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Eye, EyeOff } from "lucide-react";
import { apiPublic } from "@/lib/api";
import { mensajeDeError } from "@/lib/error-message";
import { Spinner } from "@/components/ui/spinner";
import { MarcaBeautySpot } from "@/components/ui/marca-beautyspot";
import {
  LONGITUD_MINIMA_CONTRASENA,
  MENSAJE_CONTRASENA,
  PATRON_CONTRASENA,
  REQUISITOS_DE_CONTRASENA,
} from "@beautyspot/shared-constants";

const ERROR_ID = "verificar-error";
const MINIMO = LONGITUD_MINIMA_CONTRASENA;

/** Qué se sabe del enlace mientras la pantalla lo comprueba. */
type Validez = "comprobando" | "valido" | "invalido";

/** Confirma la cuenta con el testigo de la URL y la contraseña elegida. */
function VerifyEmailInner() {
  const token = useSearchParams().get("token") ?? "";
  const [validez, setValidez] = useState<Validez>(
    token ? "comprobando" : "invalido"
  );
  const [form, setForm] = useState({ password: "", confirmacion: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [confirmada, setConfirmada] = useState(false);

  // El enlace se comprueba al abrir la pantalla.
  useEffect(() => {
    if (!token) return;
    let vigente = true;

    apiPublic
      .post<{ valido: boolean }>("/auth/verify-email/validez", { token })
      .then((r) => {
        if (vigente) setValidez(r.valido ? "valido" : "invalido");
      })
      .catch(() => {
        // Si la comprobación no llega, se deja intentar: el envío decide.
        if (vigente) setValidez("valido");
      });

    return () => {
      vigente = false;
    };
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (form.password !== form.confirmacion) {
      setError("Las contraseñas no coinciden");
      return;
    }
    if (!PATRON_CONTRASENA.test(form.password)) {
      setError(MENSAJE_CONTRASENA);
      return;
    }
    setLoading(true);
    try {
      await apiPublic.post("/auth/verify-email", {
        token,
        password: form.password,
      });
      setConfirmada(true);
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="from-primary/5 via-background to-primary/10 flex min-h-screen items-center justify-center bg-gradient-to-br p-4">
      <div className="w-full max-w-md">
        <MarcaBeautySpot />

        <Card className="shadow-flat border-0">
          <CardHeader className="pb-2 text-center">
            <CardTitle as="h2" className="text-xl">
              Confirmar cuenta
            </CardTitle>
            <CardDescription>
              {confirmada
                ? "Cuenta confirmada"
                : validez === "comprobando"
                  ? "Comprobando el enlace"
                  : validez === "invalido"
                    ? "El enlace no sirve"
                    : "Escribe tu contraseña para activar la cuenta"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {confirmada ? (
              <div className="space-y-4 text-center text-sm">
                <p
                  role="status"
                  className="text-success bg-success-soft rounded-lg p-3"
                >
                  Tu cuenta quedó confirmada. Ya puedes iniciar sesión.
                </p>
                <Link
                  href="/login"
                  className="text-primary block font-medium hover:underline"
                >
                  Iniciar sesión
                </Link>
              </div>
            ) : validez === "comprobando" ? (
              <div className="flex justify-center py-4">
                <Spinner variant="inline" className="h-8 w-8 border-4" />
              </div>
            ) : validez === "invalido" ? (
              <div className="space-y-4 text-center text-sm">
                <p role="alert" className="text-destructive">
                  Este enlace ya no sirve: caducan y solo se usan una vez. Pide
                  uno nuevo intentando iniciar sesión con tu correo.
                </p>
                <Link
                  href="/login"
                  className="text-primary block font-medium hover:underline"
                >
                  Ir al inicio de sesión
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="password">Contraseña</Label>
                  <div className="relative">
                    <Input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      placeholder="********"
                      className="pr-12"
                      minLength={MINIMO}
                      value={form.password}
                      onChange={(e) =>
                        setForm({ ...form, password: e.target.value })
                      }
                      required
                      aria-invalid={error ? true : undefined}
                      aria-describedby={error ? ERROR_ID : "verificar-pista"}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={
                        showPassword
                          ? "Ocultar contraseña"
                          : "Mostrar contraseña"
                      }
                      aria-pressed={showPassword}
                      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  <p
                    id="verificar-pista"
                    className="text-muted-foreground text-xs"
                  >
                    {REQUISITOS_DE_CONTRASENA}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="confirmacion">Repetir contraseña</Label>
                  <Input
                    id="confirmacion"
                    type={showPassword ? "text" : "password"}
                    placeholder="********"
                    minLength={MINIMO}
                    value={form.confirmacion}
                    onChange={(e) =>
                      setForm({ ...form, confirmacion: e.target.value })
                    }
                    required
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? ERROR_ID : undefined}
                  />
                </div>
                {error && (
                  <p
                    id={ERROR_ID}
                    role="alert"
                    className="text-destructive text-center text-sm"
                  >
                    {error}
                  </p>
                )}
                <SubmitButton
                  className="w-full"
                  label="Confirmar cuenta"
                  pendingLabel="Confirmando..."
                  pending={loading}
                />
                <Link
                  href="/login"
                  className="text-muted-foreground hover:text-foreground block text-center text-sm"
                >
                  Volver al inicio de sesión
                </Link>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

/** Monta la confirmacion bajo Suspense, que es lo que exige leer la URL. */
export default function VerifyEmailPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <Spinner variant="inline" className="h-8 w-8 border-4" />
        </div>
      }
    >
      <VerifyEmailInner />
    </Suspense>
  );
}

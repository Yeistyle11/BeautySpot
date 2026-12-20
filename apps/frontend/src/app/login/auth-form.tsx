"use client";

// Formulario compartido por /login y /registro: autentica o da de alta, guarda
// la sesion y redirige segun el rol. Las dos rutas comparten pantalla pero cada
// una tiene su URL, para poder enlazar el alta y que refrescar no la pierda.
import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { MarcaBeautySpot } from "@/components/ui/marca-beautyspot";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Eye, EyeOff } from "lucide-react";
import { useAuthStore, type Role } from "@/lib/store";
import { apiPublic } from "@/lib/api";
import { canAccess, getDefaultPath } from "@/lib/permissions";
import { authResponseSchema } from "@/lib/auth";
import { mensajeDeError } from "@/lib/error-message";
import { CampoFechaDeNacimiento } from "@/components/campo-fecha-de-nacimiento";
import {
  LONGITUD_MINIMA_CONTRASENA,
  REQUISITOS_DE_CONTRASENA,
  MENSAJE_CONTRASENA,
  PATRON_CONTRASENA,
} from "@beautyspot/shared-constants";

const ERROR_ID = "auth-error";

export type ModoAuth = "login" | "registro";

const emptyForm = {
  email: "",
  password: "",
  confirmacion: "",
  name: "",
  phone: "",
  birthDate: "",
};

/**
 * Comprueba el formulario antes de enviarlo. Es propia y no la del navegador,
 * para que los mensajes sean los mismos que en el resto de la aplicación.
 */
/** El problema encontrado y el campo al que hay que llevar el foco. */
interface Problema {
  campo: "name" | "email" | "password" | "confirmacion";
  mensaje: string;
}

/** Primer campo mal rellenado del formulario, o null si todo esta correcto. */
function validar(form: typeof emptyForm, modo: ModoAuth): Problema | null {
  if (!form.email.trim())
    return { campo: "email", mensaje: "Escribe tu email" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) {
    return { campo: "email", mensaje: "El email no tiene un formato válido" };
  }
  if (!form.password)
    return { campo: "password", mensaje: "Escribe tu contraseña" };

  if (modo === "registro") {
    if (!form.name.trim())
      return { campo: "name", mensaje: "Escribe tu nombre" };
    if (form.password.length < LONGITUD_MINIMA_CONTRASENA) {
      return {
        campo: "password",
        mensaje: `La contraseña debe tener al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres`,
      };
    }
    if (!PATRON_CONTRASENA.test(form.password))
      return { campo: "password", mensaje: MENSAJE_CONTRASENA };
    if (form.password !== form.confirmacion) {
      return {
        campo: "confirmacion",
        mensaje: "Las contraseñas no coinciden",
      };
    }
  }
  return null;
}

/**
 * Aviso tras el alta, con reenvío del enlace. El backend responde siempre lo
 * mismo, así que el mensaje no delata si el correo existe.
 */
function ConfirmacionPendiente({ email }: { email: string }) {
  const [estado, setEstado] = useState<"listo" | "enviando" | "enviado">(
    "listo"
  );

  const reenviar = async () => {
    setEstado("enviando");
    try {
      await apiPublic.post("/auth/resend-verification", { email });
    } finally {
      setEstado("enviado");
    }
  };

  return (
    <div className="space-y-4 text-center text-sm">
      <p className="text-muted-foreground">
        Enviamos un enlace de confirmación a{" "}
        <strong className="break-all">{email}</strong>. Ábrelo para activar tu
        cuenta: allí vuelves a escribir tu contraseña para confirmarla.
      </p>
      {estado === "enviado" ? (
        <p
          role="status"
          className="rounded-lg bg-success-soft p-3 text-success"
        >
          Si la cuenta existe y sigue sin confirmar, te llegará otro enlace.
        </p>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={reenviar}
          disabled={estado === "enviando"}
        >
          {estado === "enviando" ? "Enviando..." : "Reenviar el enlace"}
        </Button>
      )}
      <Link
        href="/login"
        className="block font-medium text-primary hover:underline"
      >
        Ir a iniciar sesión
      </Link>
    </div>
  );
}

/** Formulario de entrada y de alta, segun el modo con el que se monte. */
export function AuthForm({ modo }: { modo: ModoAuth }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const setAuth = useAuthStore((s) => s.setAuth);
  const setBusinessId = useAuthStore((s) => s.setBusinessId);
  const setRole = useAuthStore((s) => s.setRole);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  /** Error que no es de un campo: lo que responde el servidor. */
  const [error, setError] = useState("");
  /** Campo mal rellenado: su mensaje va debajo de el y solo el se marca. */
  const [problema, setProblema] = useState<Problema | null>(null);
  const [registrado, setRegistrado] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const esLogin = modo === "login";
  const next = searchParams.get("next");
  const destinoAlterno = next ? `?next=${encodeURIComponent(next)}` : "";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const encontrado = validar(form, modo);
    setProblema(encontrado);
    if (encontrado) {
      setError("");
      // Lleva el foco al primer campo con error.
      document.getElementById(encontrado.campo)?.focus();
      return;
    }

    setError("");
    setLoading(true);
    try {
      // El alta no abre sesión: la cuenta no entra hasta confirmar el correo.
      if (!esLogin) {
        await apiPublic.post("/auth/register", {
          email: form.email,
          password: form.password,
          name: form.name,
          phone: form.phone || undefined,
          birthDate: form.birthDate || undefined,
        });
        setRegistrado(true);
        return;
      }
      const raw = await apiPublic.post<unknown>("/auth/login", {
        email: form.email,
        password: form.password,
      });
      const parsed = authResponseSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error("Respuesta inválida del servidor al iniciar sesión");
      }
      const data = parsed.data;
      setAuth(data.user);
      // El token es httpOnly y no se puede descifrar aquí: el rol y el negocio
      // con los que se entra los devuelve el gateway junto al usuario.
      let role: Role | null = null;
      if (data.session?.businessId) setBusinessId(data.session.businessId);
      if (data.session?.role) {
        setRole(data.session.role);
        role = data.session.role;
      }
      router.push(next && canAccess(role, next) ? next : getDefaultPath(role));
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setLoading(false);
    }
  };

  /** Escribe en un campo y, si era el que fallaba, le quita la marca. */
  const cambiar = (campo: keyof typeof emptyForm, valor: string) => {
    setForm((actual) => ({ ...actual, [campo]: valor }));
    if (problema?.campo === campo) setProblema(null);
  };

  /** Marca de invalido y enlace al mensaje, solo en el campo que falla. */
  const marcaDe = (campo: Problema["campo"], pista?: string) => {
    const falla = problema?.campo === campo;
    return {
      "aria-invalid": falla ? true : undefined,
      "aria-describedby":
        [falla ? `${campo}-error` : null, pista].filter(Boolean).join(" ") ||
        undefined,
    };
  };

  /** Mensaje de un campo, justo debajo de el. */
  const errorDe = (campo: Problema["campo"]) =>
    problema?.campo === campo ? (
      <p id={`${campo}-error`} className="text-xs text-destructive">
        {problema.mensaje}
      </p>
    ) : null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-primary/5 via-background to-primary/10 p-4">
      <div className="w-full max-w-md">
        <MarcaBeautySpot />

        <Card className="border-0 shadow-flat">
          <CardHeader className="pb-2 text-center">
            <CardTitle as="h2" className="text-xl">
              {registrado
                ? "Revisa tu correo"
                : esLogin
                  ? "Bienvenido de vuelta"
                  : "Crear cuenta"}
            </CardTitle>
            <CardDescription>
              {registrado
                ? "Te falta un paso para entrar"
                : esLogin
                  ? "Ingresa tus datos para continuar"
                  : "Registra tu cuenta nueva"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {registrado ? (
              <ConfirmacionPendiente email={form.email} />
            ) : (
              <>
                {searchParams.get("restablecida") && (
                  <p
                    role="status"
                    className="mb-4 rounded-lg bg-success-soft p-3 text-center text-sm text-success"
                  >
                    Tu contraseña se cambió. Ya puedes entrar con ella.
                  </p>
                )}
                {/* `noValidate`: la validación la hace `validar`, con el estilo de
                la aplicación en vez de los globos del navegador. */}
                <form onSubmit={handleSubmit} noValidate className="space-y-4">
                  {!esLogin && (
                    <div className="space-y-2">
                      <Label htmlFor="name">Nombre completo</Label>
                      <Input
                        id="name"
                        name="name"
                        autoComplete="name"
                        maxLength={120}
                        placeholder="Tu nombre"
                        value={form.name}
                        onChange={(e) => cambiar("name", e.target.value)}
                        {...marcaDe("name")}
                      />
                      {errorDe("name")}
                    </div>
                  )}
                  <div className="space-y-2">
                    <Label htmlFor="email">Email</Label>
                    <Input
                      id="email"
                      name="email"
                      autoComplete="email"
                      type="email"
                      placeholder="tu@email.com"
                      value={form.email}
                      onChange={(e) => cambiar("email", e.target.value)}
                      {...marcaDe("email")}
                    />
                    {errorDe("email")}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="password">Contraseña</Label>
                    <div className="relative">
                      <Input
                        id="password"
                        name="password"
                        autoComplete={
                          esLogin ? "current-password" : "new-password"
                        }
                        type={showPassword ? "text" : "password"}
                        placeholder="********"
                        className="pr-12"
                        value={form.password}
                        onChange={(e) => cambiar("password", e.target.value)}
                        {...marcaDe(
                          "password",
                          esLogin ? undefined : "pista-password"
                        )}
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
                        className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                    {errorDe("password")}
                    {!esLogin && (
                      <p
                        id="pista-password"
                        className="text-xs text-muted-foreground"
                      >
                        {REQUISITOS_DE_CONTRASENA}
                      </p>
                    )}
                  </div>
                  {!esLogin && (
                    <div className="space-y-2">
                      <Label htmlFor="confirmacion">Repetir contraseña</Label>
                      <Input
                        id="confirmacion"
                        name="confirmacion"
                        autoComplete="new-password"
                        type={showPassword ? "text" : "password"}
                        placeholder="********"
                        value={form.confirmacion}
                        onChange={(e) =>
                          cambiar("confirmacion", e.target.value)
                        }
                        {...marcaDe("confirmacion")}
                      />
                      {errorDe("confirmacion")}
                    </div>
                  )}
                  {esLogin && (
                    <div className="text-right">
                      <Link
                        href="/forgot-password"
                        className="inline-flex items-center text-sm text-primary hover:underline [@media(pointer:coarse)]:min-h-11"
                      >
                        ¿Olvidaste tu contraseña?
                      </Link>
                    </div>
                  )}
                  {!esLogin && (
                    <div className="space-y-2">
                      <Label htmlFor="phone">Teléfono (opcional)</Label>
                      <Input
                        id="phone"
                        name="phone"
                        autoComplete="tel"
                        type="tel"
                        inputMode="tel"
                        placeholder="+57 300 1234567"
                        value={form.phone}
                        onChange={(e) =>
                          setForm({ ...form, phone: e.target.value })
                        }
                      />
                    </div>
                  )}
                  {!esLogin && (
                    <CampoFechaDeNacimiento
                      value={form.birthDate}
                      onChange={(birthDate) => setForm({ ...form, birthDate })}
                    />
                  )}
                  {/* Lo que responde el servidor, que no es de un campo. El
                  hueco está siempre reservado para que el botón no se
                  desplace al aparecer el mensaje. */}
                  <p
                    id={ERROR_ID}
                    role="alert"
                    aria-live="polite"
                    className="min-h-[1.25rem] text-center text-sm text-destructive"
                  >
                    {error}
                  </p>
                  <Button type="submit" className="w-full" disabled={loading}>
                    {loading
                      ? "Cargando..."
                      : esLogin
                        ? "Iniciar sesión"
                        : "Crear cuenta"}
                  </Button>
                </form>
                <div className="mt-4 text-center text-sm text-muted-foreground">
                  {esLogin ? "¿No tienes cuenta?" : "¿Ya tienes cuenta?"}{" "}
                  <Link
                    href={
                      esLogin
                        ? `/registro${destinoAlterno}`
                        : `/login${destinoAlterno}`
                    }
                    className="inline-flex items-center font-medium text-primary hover:underline [@media(pointer:coarse)]:min-h-11"
                  >
                    {esLogin ? "Regístrate" : "Inicia sesión"}
                  </Link>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

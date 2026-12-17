import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import VerifyEmailPage from "../page";

jest.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("token=abc123"),
}));

function respuesta(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    json: async () => body,
  } as unknown as Response;
}

const CONTRASENA = "Elegida2026x";

describe("VerifyEmailPage", () => {
  const originalFetch = global.fetch;

  afterAll(() => {
    global.fetch = originalFetch;
  });

  // Abrir el enlace no confirma nada: hay que elegir la contraseña, que es lo
  // que impide que quien registró este correo conserve la suya.
  it("confirma la cuenta con la contraseña que se elige al abrir el enlace", async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(
        respuesta(200, { success: true, data: { valido: true } })
      )
      .mockResolvedValueOnce(
        respuesta(200, { success: true, data: { message: "ok" } })
      );
    global.fetch = fetchMock;

    render(<VerifyEmailPage />);
    const campo = await screen.findByLabelText("Contraseña");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.change(campo, { target: { value: CONTRASENA } });
    fireEvent.change(screen.getByLabelText("Repetir contraseña"), {
      target: { value: CONTRASENA },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar cuenta" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Tu cuenta quedó confirmada"
    );
    const [url, opciones] = fetchMock.mock.calls[1];
    expect(String(url)).toContain("/auth/verify-email");
    expect(JSON.parse(opciones.body)).toEqual({
      token: "abc123",
      password: CONTRASENA,
    });
  });

  it("con un enlace gastado no ofrece el formulario", async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        respuesta(200, { success: true, data: { valido: false } })
      );

    render(<VerifyEmailPage />);

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("ya no sirve")
    );
    expect(screen.queryByLabelText("Contraseña")).not.toBeInTheDocument();
  });
});

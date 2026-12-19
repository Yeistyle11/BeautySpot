import { fireEvent, render, screen } from "@testing-library/react";
import { ScheduleDialog } from "../schedule-dialog";
import { nuevoTramo, type DayHours, type Professional } from "../schemas";

const ANA = { id: "pro-1", name: "Ana Restrepo" } as Professional;
const LUNES = 1;

describe("ScheduleDialog", () => {
  // BS-183: con `key={index}`, al quitar el tramo del medio React reutilizaba
  // sus campos para el siguiente y el foco saltaba de tramo.
  it("al quitar un tramo del medio, los demás conservan sus campos", () => {
    const tramos: DayHours = [
      nuevoTramo("08:00", "10:00"),
      nuevoTramo("11:00", "13:00"),
      nuevoTramo("15:00", "18:00"),
    ];
    const onChange = jest.fn();
    const props = {
      open: true,
      onClose: jest.fn(),
      onSave: jest.fn(),
      professional: ANA,
      onChange,
      saving: false,
    };
    const { rerender } = render(
      <ScheduleDialog {...props} hours={{ [LUNES]: tramos }} />
    );
    const delTercero = screen.getByLabelText(
      "Hora de inicio del tramo 3, Lunes"
    );

    fireEvent.click(screen.getByLabelText("Quitar el tramo 2 del Lunes"));
    const [[semana]] = onChange.mock.calls;
    expect(semana[LUNES]).toEqual([tramos[0], tramos[2]]);
    rerender(<ScheduleDialog {...props} hours={semana} />);

    expect(screen.getByLabelText("Hora de inicio del tramo 2, Lunes")).toBe(
      delTercero
    );
  });
});

"use client";

// Resumen de pagos agrupados por metodo (efectivo, tarjeta, transferencia).
import { Banknote, CreditCard, Smartphone, Wallet } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency } from "@/lib/utils";
import { nombreDelMetodo } from "@/lib/metodos-de-pago";
import type { PaymentSummary as Summary } from "./schemas";

/** Tarjeta de una cifra del resumen de cobros. */
function SummaryCard({
  icon,
  iconClass,
  label,
  amount,
}: {
  icon: React.ReactNode;
  iconClass: string;
  label: string;
  amount: number;
}) {
  return (
    <Card className="border-0 shadow-flat">
      <CardContent className="flex items-center gap-3 p-4">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${iconClass}`}
        >
          {icon}
        </div>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="truncate text-lg font-bold">{formatCurrency(amount)}</p>
        </div>
      </CardContent>
    </Card>
  );
}

/** Totales del dia por metodo de cobro. */
export function PaymentSummaryCards({ summary }: { summary: Summary }) {
  return (
    <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <SummaryCard
        icon={<Wallet className="h-5 w-5 text-success" />}
        iconClass="bg-success-soft"
        label="Total hoy"
        amount={summary.total}
      />
      <SummaryCard
        icon={<Banknote className="h-5 w-5 text-success" />}
        iconClass="bg-success-soft"
        label="Efectivo"
        amount={summary.cash}
      />
      <SummaryCard
        icon={<CreditCard className="h-5 w-5 text-info" />}
        iconClass="bg-info-soft"
        label={nombreDelMetodo("CARD")}
        amount={summary.card}
      />
      <SummaryCard
        icon={<Smartphone className="h-5 w-5 text-primary" />}
        iconClass="bg-primary/10"
        label="Transferencia"
        amount={summary.transfer}
      />
    </div>
  );
}

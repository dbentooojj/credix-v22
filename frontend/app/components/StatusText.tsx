function statusColor(status: string) {
  switch (status.trim().toLowerCase()) {
    case "ativo":
    case "em dia":
    case "parcial":
    case "simulated":
      return "text-blue-700";
    case "pago":
    case "quitado":
    case "converted":
      return "text-emerald-700";
    case "atrasado":
    case "perdido":
    case "discarded":
      return "text-rose-700";
    case "pendente":
    case "a vencer":
      return "text-amber-800";
    default:
      return "text-slate-600";
  }
}

export function StatusText({ label, code = label }: { label: string; code?: string }) {
  return <span className={`text-xs font-semibold ${statusColor(code)}`}>{label}</span>;
}

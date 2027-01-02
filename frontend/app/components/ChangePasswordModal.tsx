import { useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import { sessionFetch } from "../../utils/sessionFetch";
import { ModalBase, ModalBtnGhost, ModalBtnPrimary, ModalField, modalInputClass } from "./ModalBase";
import { useToast } from "./ToastProvider";

export function ChangePasswordModal({ email, onClose }: { email: string; onClose: () => void }) {
  const toast = useToast();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const currentPassword = fields.get("currentPassword");
    const newPassword = String(fields.get("newPassword") ?? "");
    if (Array.from(newPassword).length < 6) return setError("Use pelo menos 6 caracteres.");
    if (!/[\p{P}\p{S}]/u.test(newPassword)) return setError("Inclua pelo menos 1 símbolo, como !, @ ou #.");
    if (fields.get("confirm") !== newPassword) return setError("As senhas não coincidem.");
    setError("");
    setBusy(true);
    try {
      const response = await sessionFetch("/auth/password", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!response.ok) {
        const data = await response.json();
        return setError(data.message || "Não foi possível alterar a senha.");
      }
      toast.success("Senha alterada. As outras sessões foram encerradas.");
      onClose();
    } catch {
      setError("Não foi possível confirmar a alteração. Confira sua conexão.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalBase open title="Alterar senha" icon={KeyRound} onClose={() => { if (!busy) onClose(); }}
      subtitle="Use 6 ou mais caracteres, incluindo pelo menos 1 símbolo (!, @ ou #). As outras sessões serão encerradas.">
      <form className="space-y-4" onSubmit={submit}>
        <input hidden type="email" name="username" autoComplete="username" value={email} readOnly />
        <ModalField label="Senha atual">
          <input className={modalInputClass} type="password" name="currentPassword" autoComplete="current-password" required disabled={busy} />
        </ModalField>
        <ModalField label="Nova senha">
          <input className={modalInputClass} type="password" name="newPassword" autoComplete="new-password" minLength={6} required disabled={busy} />
        </ModalField>
        <ModalField label="Confirme a nova senha">
          <input className={modalInputClass} type="password" name="confirm" autoComplete="new-password" required disabled={busy} />
        </ModalField>
        {error && <p role="alert" className="text-rose-700">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <ModalBtnGhost onClick={onClose} disabled={busy}>Cancelar</ModalBtnGhost>
          <ModalBtnPrimary type="submit" disabled={busy}>{busy ? "Salvando…" : "Salvar senha"}</ModalBtnPrimary>
        </div>
      </form>
    </ModalBase>
  );
}

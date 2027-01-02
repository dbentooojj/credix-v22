"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Fingerprint, KeyRound, Plus, Trash2 } from "lucide-react";
import { platformAuthenticatorIsAvailable } from "@simplewebauthn/browser";
import { ModalBase, ModalBtnGhost, ModalBtnPrimary, ModalField, modalInputClass } from "../../../components/ModalBase";
import { PageHeader } from "../../../components/PageHeader";
import { useToast } from "../../../components/ToastProvider";
import { listPasskeys, passkeyMessage, registerPasskey, removePasskey, supportsPasskeys, type Passkey } from "../../../../utils/passkeys";

const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" });

export default function ContaPage() {
  const toast = useToast();
  const [keys, setKeys] = useState<Passkey[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [action, setAction] = useState<"add" | Passkey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await listPasskeys();
        if (active) setKeys(result);
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    async function checkDevice() {
      try {
        const supported = supportsPasskeys() && await platformAuthenticatorIsAvailable();
        if (active) setAvailable(supported);
      } catch {
        if (active) setAvailable(false);
      }
    }
    void checkDevice();
    return () => { active = false; };
  }, []);

  function close() {
    if (busy) return;
    setAction(null);
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || busy) return;
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password"));
    setError("");
    setBusy(true);
    try {
      if (action === "add") {
        const key = await registerPasskey(String(data.get("name")).trim() || "Minha chave", password);
        setKeys(current => [key, ...current]);
        toast.success("Chave cadastrada. Você já pode usá-la para entrar.");
      } else {
        await removePasskey(action.id, password);
        setKeys(current => current.filter(key => key.id !== action.id));
        toast.success("Chave removida do Credix.");
      }
      setAction(null);
    } catch (cause) {
      setError(passkeyMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const adding = action === "add";
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Segurança" />
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
        <div className="flex items-center gap-3">
          <Fingerprint size={26} aria-hidden="true" className="shrink-0 text-blue-700" />
          <h2 className="text-lg font-bold text-slate-900">Chaves de acesso</h2>
        </div>
        <p className="mt-3 text-slate-700">
          Entre com reconhecimento facial, digital ou PIN. O Credix não recebe seus dados biométricos.
        </p>
        {loading ? <p className="mt-5" role="status">Carregando chaves…</p> : failed ? (
          <p className="mt-5 text-rose-700" role="alert">Não foi possível carregar as chaves. Recarregue a página.</p>
        ) : (
          <>
            {keys.length > 0 && (
              <ul className="mt-5 divide-y divide-slate-300 border-y border-slate-300">
                {keys.map(key => (
                  <li key={key.id} className="flex items-center gap-3 py-4">
                    <KeyRound size={20} className="shrink-0 text-slate-700" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-semibold">{key.name}</p>
                      <p className="text-sm text-slate-700">Criada em {date.format(new Date(key.createdAt))}</p>
                      {key.lastUsedAt && <p className="text-sm text-slate-700">Último uso em {date.format(new Date(key.lastUsedAt))}</p>}
                    </div>
                    <button type="button" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-rose-700 hover:bg-rose-50"
                      aria-label={`Remover ${key.name}`} onClick={() => setAction(key)}>
                      <Trash2 size={20} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {available === false ? (
              <p className="mt-5 text-sm text-slate-700">O cadastro está indisponível aqui. Use um navegador compatível com o bloqueio de tela ativado.</p>
            ) : (
              <button type="button" onClick={() => setAction("add")} disabled={!available}
                className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-3 font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
                <Plus size={19} aria-hidden="true" /> Cadastrar chave de acesso
              </button>
            )}
          </>
        )}
        <p className="mt-3 text-sm text-slate-700">Seu e-mail e sua senha continuam válidos.</p>
      </section>
      <ModalBase open={!!action} onClose={close} icon={adding ? Fingerprint : Trash2}
        title={adding ? "Cadastrar chave" : "Remover chave?"}
        subtitle={adding ? "Confirme sua senha do Credix e siga as instruções do dispositivo."
          : `A chave “${action?.name}” deixará de funcionar no Credix em todos os dispositivos sincronizados.`}>
        <form className="space-y-4" onSubmit={submit}>
          {adding && (
            <ModalField label="Nome da chave (opcional)">
              <input className={modalInputClass} name="name" placeholder="Ex. Meu celular" maxLength={60} autoComplete="off" disabled={busy} />
            </ModalField>
          )}
          <ModalField label="Senha atual do Credix">
            <input className={modalInputClass} type="password" name="password" required autoComplete="current-password" disabled={busy} />
          </ModalField>
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <ModalBtnGhost onClick={close} disabled={busy}>Cancelar</ModalBtnGhost>
            <ModalBtnPrimary type="submit" variant={adding ? "blue" : "red"} disabled={busy}>
              {busy ? "Aguarde…" : adding ? "Continuar" : "Remover"}
            </ModalBtnPrimary>
          </div>
        </form>
      </ModalBase>
    </div>
  );
}

"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Fingerprint, KeyRound, Plus, Trash2 } from "lucide-react";
import { platformAuthenticatorIsAvailable } from "@simplewebauthn/browser";
import { ModalBase, ModalBtnGhost, ModalBtnPrimary, ModalField, modalInputClass } from "./ModalBase";
import { useToast } from "./ToastProvider";
import type { User } from "./useSession";
import { isPhone } from "../../utils/sessionFetch";
import { dismissOffer, forgetAccount, rememberAccount, rememberedAccount } from "../../utils/rememberedAccount";
import { listPasskeys, loginWithPasskey, passkeyMessage, registerPasskey, removePasskey, supportsPasskeys, type Passkey } from "../../utils/passkeys";

const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" });

export function BiometricsModal({ user, offer, onClose }: { user: User; offer: boolean; onClose: () => void }) {
  const toast = useToast();
  const [savedId, setSavedId] = useState(() => rememberedAccount()?.credentialId);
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
        if (!active) return;
        setKeys(result);
        const saved = rememberedAccount();
        if (saved?.email === user.email && !result.some(key => key.id === saved.credentialId)) {
          forgetAccount();
          setSavedId(undefined);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    async function checkDevice() {
      try {
        const supported = isPhone() && supportsPasskeys() && await platformAuthenticatorIsAvailable();
        if (active) setAvailable(supported);
      } catch {
        if (active) setAvailable(false);
      }
    }
    void checkDevice();
    return () => { active = false; };
  }, [user.email]);

  function close() {
    if (busy) return;
    setAction(null);
    setError("");
  }

  function activate(key: Passkey) {
    if (!rememberAccount(user, key.id)) {
      setError("A chave está cadastrada, mas o navegador não permitiu lembrar a conta.");
      return;
    }
    dismissOffer(user.sub);
    toast.success("Biometria ativada neste celular.");
    onClose();
  }

  function forget() {
    if (!forgetAccount()) return setError("Não foi possível esquecer a conta neste navegador.");
    setSavedId(undefined);
    dismissOffer(user.sub);
    toast.success("Conta esquecida neste celular. A chave continua cadastrada.");
  }

  async function link(key: Passkey) {
    setBusy(true);
    setError("");
    try {
      await loginWithPasskey(key.id);
      activate(key);
    } catch (cause) {
      setError(passkeyMessage(cause));
    } finally {
      setBusy(false);
    }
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
        activate(key);
      } else {
        await removePasskey(action.id, password);
        if (action.id === savedId && forgetAccount()) setSavedId(undefined);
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
    <>
      <ModalBase open={!action} onClose={() => { if (!busy) onClose(); }} icon={Fingerprint}
        title={offer ? "Ativar biometria?" : "Biometria"}>
        <p className="text-slate-700">
          {isPhone() ? "Entre com o desbloqueio do celular. Ao ativar, seu nome e e-mail serão lembrados neste navegador."
            : "Gerencie suas chaves de acesso. Para ativar a biometria, abra o Credix no celular."}
        </p>
        {loading ? <p className="mt-5" role="status">Carregando chaves…</p> : failed ? (
          <p className="mt-5 text-rose-700" role="alert">Não foi possível carregar as chaves. Tente novamente.</p>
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
                      {savedId === key.id ? (
                        <button type="button" className="min-h-11 text-left text-sm font-semibold text-blue-700" onClick={forget} disabled={busy}>
                          Esquecer neste celular
                        </button>
                      ) : available && (
                        <button type="button" className="min-h-11 text-left text-sm font-semibold text-blue-700" onClick={() => link(key)} disabled={busy}>
                          Usar neste celular
                        </button>
                      )}
                    </div>
                    <button type="button" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-rose-700 hover:bg-rose-50"
                      aria-label={`Remover ${key.name}`} disabled={busy} onClick={() => { setError(""); setAction(key); }}>
                      <Trash2 size={20} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!isPhone() ? (keys.length === 0 && <p className="mt-4">Nenhuma chave cadastrada.</p>) : available === false ? (
              <p className="mt-5 text-sm text-slate-700">O cadastro está indisponível aqui. Use um navegador compatível com o bloqueio de tela ativado.</p>
            ) : (
              <button type="button" onClick={() => { setError(""); setAction("add"); }} disabled={!available || busy}
                className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-3 font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
                <Plus size={19} aria-hidden="true" /> {keys.length ? "Cadastrar nova chave" : "Ativar biometria"}
              </button>
            )}
          </>
        )}
        {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
        {offer && <button type="button" className="mt-2 min-h-11 w-full font-semibold text-blue-700" disabled={busy} onClick={onClose}>Agora não</button>}
      </ModalBase>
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
    </>
  );
}

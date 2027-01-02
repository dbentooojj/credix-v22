"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Fingerprint, KeyRound, Plus, Trash2 } from "lucide-react";
import { platformAuthenticatorIsAvailable } from "@simplewebauthn/browser";
import { ModalBase, ModalBtnGhost, ModalBtnPrimary, ModalField, modalInputClass } from "./ModalBase";
import { useToast } from "./ToastProvider";
import type { User } from "./useSession";
import { forgetAccount, rememberAccount, rememberedAccount } from "../../utils/rememberedAccount";
import {
  isPasskeyDismissed, listPasskeys, loginWithPasskey, passkeyMessage, PasskeyReauthRequired,
  registerPasskey, removePasskey, supportsPasskeys, type Passkey,
} from "../../utils/passkeys";

const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" });

function nextKeyName(keys: Passkey[]) {
  const names = new Set(keys.map(key => key.name));
  let name = "Meu celular";
  for (let i = 2; names.has(name); i++) name = `Meu celular ${i}`;
  return name;
}

export function BiometricsModal({ user, offer, onClose }: { user: User; offer: boolean; onClose: () => void }) {
  const toast = useToast();
  const [savedId, setSavedId] = useState(() => rememberedAccount()?.credentialId);
  const [keys, setKeys] = useState<Passkey[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [action, setAction] = useState<"reauth" | Passkey | null>(null);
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
        const supported = supportsPasskeys() && await platformAuthenticatorIsAvailable();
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
    toast.success("Biometria ativada neste celular.");
    onClose();
  }

  function forget() {
    if (!forgetAccount()) return setError("Não foi possível esquecer a conta neste navegador.");
    setSavedId(undefined);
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

  async function add(password?: string) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const key = await registerPasskey(nextKeyName(keys), password);
      setKeys(current => [key, ...current]);
      setAction(null);
      activate(key);
    } catch (cause) {
      if (cause instanceof PasskeyReauthRequired) {
        setAction("reauth");
      } else if (isPasskeyDismissed(cause)) {
        setAction(null);
      } else {
        setError(passkeyMessage(cause));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || busy) return;
    const password = String(new FormData(event.currentTarget).get("password"));
    if (action === "reauth") return add(password);
    setError("");
    setBusy(true);
    try {
      await removePasskey(action.id, password);
      if (action.id === savedId && forgetAccount()) setSavedId(undefined);
      setKeys(current => current.filter(key => key.id !== action.id));
      toast.success("Chave removida do Credix.");
      setAction(null);
    } catch (cause) {
      setError(passkeyMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const adding = action === "reauth";
  return (
    <>
      <ModalBase open={!action} onClose={() => { if (!busy) onClose(); }} icon={Fingerprint}
        title={offer ? "Ativar biometria?" : "Biometria"}
        subtitle={offer ? "Use a digital, o rosto ou o bloqueio de tela deste celular para entrar sem digitar a senha do Credix." : undefined}>
        {loading ? <p role="status">Carregando chaves…</p> : failed ? (
          <p className="text-rose-700" role="alert">Não foi possível carregar as chaves. Tente novamente.</p>
        ) : (
          <>
            {keys.length > 0 && (
              <ul className="divide-y divide-slate-300 border-b border-slate-300">
                {keys.map(key => (
                  <li key={key.id} className="flex items-center gap-3 py-4 first:pt-0">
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
            {available === false ? (
              <p className="text-sm text-slate-700">Biometria indisponível neste navegador.</p>
            ) : (
              <button type="button" onClick={() => add()} disabled={!available || busy}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-3 font-semibold text-white hover:bg-blue-700 disabled:opacity-60 first:mt-0 mt-5">
                <Plus size={19} aria-hidden="true" /> {keys.length ? "Cadastrar nova chave" : "Ativar biometria"}
              </button>
            )}
          </>
        )}
        {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
        {offer && <button type="button" className="mt-2 min-h-11 w-full font-semibold text-blue-700" disabled={busy} onClick={onClose}>Agora não</button>}
      </ModalBase>
      <ModalBase open={!!action} onClose={close} icon={adding ? Fingerprint : Trash2}
        title={adding ? "Confirme sua senha" : "Remover chave?"}
        subtitle={adding ? undefined
          : `A chave “${action?.name}” deixará de funcionar no Credix em todos os dispositivos sincronizados.`}>
        <form className="space-y-4" onSubmit={submit}>
          <input hidden type="email" name="username" autoComplete="username" value={user.email} readOnly />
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

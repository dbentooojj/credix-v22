import {
  browserSupportsWebAuthn, startAuthentication, startRegistration,
  type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { sessionFetch } from "./sessionFetch";
import { forgetAccount, rememberedAccount } from "./rememberedAccount";

export type Passkey = { id: string; name: string; createdAt: string; lastUsedAt: string | null };

export function supportsPasskeys() {
  return window.isSecureContext && browserSupportsWebAuthn();
}

class PasskeyRequestError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export class PasskeyReauthRequired extends PasskeyRequestError {}

async function request<T>(path: string, body?: object): Promise<T> {
  const response = await sessionFetch("/auth/passkeys" + path, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const payload = await response.json();
  if (response.status === 403 && payload.code === "REAUTH_REQUIRED") {
    throw new PasskeyReauthRequired(payload.message, response.status);
  }
  if (!response.ok) throw new PasskeyRequestError(payload.message || "Tente novamente.", response.status);
  return payload;
}

export const listPasskeys = () => request<Passkey[]>("");

export async function removePasskey(id: string, password: string) {
  const result = await request<{ removed: boolean }>("/remove", { id, password });
  if (!result.removed) throw new PasskeyRequestError("Não foi possível confirmar a remoção da chave.");

  // Only signal a server-confirmed revocation, never a local "forget this phone".
  const provider = window.PublicKeyCredential as (typeof PublicKeyCredential & {
    signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void>;
  }) | undefined;
  try {
    await provider?.signalUnknownCredential?.({ rpId: window.location.hostname, credentialId: id });
  } catch {
    // The key is already revoked even if the device cannot update its suggestions.
  }
}

export async function registerPasskey(name: string, password?: string) {
  const optionsJSON = await request<PublicKeyCredentialCreationOptionsJSON>("/register/options", { password });
  const response = await startRegistration({ optionsJSON });
  return request<Passkey>("/register/verify", { name, response });
}

export async function loginWithPasskey(credentialId: string) {
  const optionsJSON = await request<PublicKeyCredentialRequestOptionsJSON>("/login/options", { credentialId });
  const response = await startAuthentication({ optionsJSON });
  if (response.id !== credentialId) throw new PasskeyRequestError("Escolha a chave desta conta.");
  try {
    await request("/login/verify", response);
  } catch (error) {
    if (error instanceof PasskeyRequestError && error.status === 401 && rememberedAccount()?.credentialId === credentialId) {
      forgetAccount();
    }
    throw error;
  }
}

export function isPasskeyDismissed(error: unknown) {
  return error instanceof Error && (error.name === "NotAllowedError" || error.name === "AbortError");
}

export function passkeyMessage(error: unknown) {
  if (error instanceof PasskeyRequestError) return error.message;
  if (error instanceof Error) {
    if (error.name === "InvalidStateError") return "Este dispositivo já tem uma chave para esta conta.";
    if (isPasskeyDismissed(error)) {
      return "A confirmação foi cancelada ou nenhuma chave está disponível. Você pode usar sua senha.";
    }
    if (error.name === "NotSupportedError" || error.name === "ConstraintError") {
      return "Verifique se o bloqueio de tela está ativo e se o dispositivo aceita chaves de acesso.";
    }
  }
  return "Não foi possível concluir a solicitação. Verifique sua conexão e tente novamente.";
}

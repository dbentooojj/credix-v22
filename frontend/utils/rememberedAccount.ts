import { isPhone } from "./sessionFetch";

export type RememberedAccount = { firstName: string; email: string; credentialId: string };
const storageKey = "credix:remembered-account";
// "Agora não" skips just this sign-in. A reload or passkey login has no pending offer.
let pendingOfferFor: string | undefined;

// These are sign-in hints only. Access always requires a verified assertion or password.
export function rememberedAccount(): RememberedAccount | null {
  if (!isPhone()) return null;
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (typeof value?.firstName === "string" && typeof value.email === "string" &&
      typeof value.credentialId === "string" && /^[A-Za-z0-9_-]{1,1400}$/.test(value.credentialId)) return value;
  } catch { /* Storage can be unavailable in private browsing. */ }
  return null;
}

export function rememberAccount(user: { name: string; email: string }, credentialId: string) {
  const account = { firstName: user.name.trim().split(/\s+/)[0], email: user.email, credentialId };
  try {
    localStorage.setItem(storageKey, JSON.stringify(account));
    return true;
  } catch {
    return false;
  }
}

export function forgetAccount() {
  try {
    localStorage.removeItem(storageKey);
    return true;
  } catch {
    return false;
  }
}

export function offerBiometricsAfterPassword(userId: number) {
  pendingOfferFor = String(userId);
}

export function takeBiometricsOffer(userId: string) {
  const pending = pendingOfferFor === userId;
  pendingOfferFor = undefined;
  return pending;
}

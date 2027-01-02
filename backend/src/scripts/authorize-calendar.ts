import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const scope = "https://www.googleapis.com/auth/calendar.events.owned";
const random = () => randomBytes(32).toString("base64url");

async function authorize() {
  const [file, ownerEmail] = process.argv.slice(2);
  if (!file || !z.string().email().safeParse(ownerEmail).success) {
    throw new Error("Informe o caminho do JSON do Google e o e-mail de login no Credix.");
  }
  const credentials = z.object({
    installed: z.object({
      client_id: z.string().regex(/^[\w-]+\.apps\.googleusercontent\.com$/),
      client_secret: z.string().regex(/^[\w-]+$/),
    }),
  }).safeParse(JSON.parse(await readFile(file, "utf8")));
  if (!credentials.success) throw new Error("Use o JSON de um cliente OAuth para computador.");
  const { client_id, client_secret } = credentials.data.installed;
  const state = random();
  const startPath = "/conectar/" + random();
  const verifier = random();
  const server = createServer();
  let redirect = "";
  let consentUrl = "";
  const code = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Tempo de autorização esgotado.")), 900_000);
    server.once("close", () => clearTimeout(timer));
    server.once("error", reject);
    server.on("request", (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      if (req.method === "GET" && req.url === startPath && consentUrl) {
        res.writeHead(302, { Location: consentUrl }).end();
        return;
      }
      if (!req.url?.startsWith("/?")) {
        res.writeHead(404).end();
        return;
      }
      const url = new URL(req.url, redirect);
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      if (req.method !== "GET" || url.pathname !== "/" || url.searchParams.get("state") !== state) {
        res.writeHead(400).end("Solicitação inválida.");
        return;
      }
      const code = url.searchParams.get("code");
      res.end("Retorne ao terminal do Credix para conferir o resultado.");
      if (code) resolve(code);
      else reject(new Error("Autorização recusada."));
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("Porta local indisponível."));
      redirect = `http://127.0.0.1:${address.port}/`;
      const query = new URLSearchParams({
        client_id, redirect_uri: redirect, response_type: "code", scope, state,
        access_type: "offline", prompt: "select_account consent",
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      });
      consentUrl = "https://accounts.google.com/o/oauth2/v2/auth?" + query;
      console.log("Confirme que o app OAuth não está em teste e abra o link neste computador em até 15 minutos.");
      console.log(new URL(startPath, redirect).href);
    });
  }).finally(() => server.close());

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({
      client_id, client_secret, code, redirect_uri: redirect,
      grant_type: "authorization_code", code_verifier: verifier,
    }),
  });
  if (!response.ok) throw new Error("Google recusou a troca do código.");
  const tokens = z.object({
    refresh_token: z.string().regex(/^[\w.\/-]+$/),
    refresh_token_expires_in: z.coerce.number().optional(),
    scope: z.string(),
  }).safeParse(await response.json());
  if (!tokens.success || !tokens.data.scope.split(" ").includes(scope)) {
    throw new Error("Acesso offline à agenda não concedido.");
  }
  // A ausência do campo não confirma o status de publicação do projeto no Google Cloud.
  if (tokens.data.refresh_token_expires_in !== undefined) {
    throw new Error("O Google concedeu acesso temporário. Confira o público e autorize sem prazo antes de ativar na VPS.");
  }
  const renewal = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({
      client_id, client_secret, refresh_token: tokens.data.refresh_token, grant_type: "refresh_token",
    }),
  });
  if (!renewal.ok) throw new Error("Falha ao validar a renovação automática com o Google.");
  const access = z.object({ access_token: z.string().min(1) }).parse(await renewal.json());
  const check = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1&fields=kind&privateExtendedProperty=credixCheck%3Dtrue", {
    headers: { Authorization: "Bearer " + access.access_token },
    redirect: "error", signal: AbortSignal.timeout(15000),
  });
  if (!check.ok) throw new Error("Confira se a Google Calendar API está ativada e autorizada.");
  await check.body?.cancel();
  const folder = join(homedir(), ".credix");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const destination = join(folder, `calendar-${Date.now()}.env`);
  await writeFile(destination, [
    "GOOGLE_CALENDAR_ENABLED=true",
    "GOOGLE_CALENDAR_OWNER_EMAIL=" + ownerEmail,
    "GOOGLE_CALENDAR_CLIENT_ID=" + client_id,
    "GOOGLE_CALENDAR_CLIENT_SECRET=" + client_secret,
    "GOOGLE_CALENDAR_REFRESH_TOKEN=" + tokens.data.refresh_token,
    "",
  ].join("\n"), { flag: "wx", mode: 0o600 });
  console.log("Autorização salva em", destination);
  console.log("Mantenha esse arquivo privado. O servidor ainda precisa receber as configurações.");
}

authorize().catch(error => {
  console.error(error?.constructor === Error ? error.message : "Confira o JSON, a conexão e as permissões locais.");
  process.exitCode = 1;
});

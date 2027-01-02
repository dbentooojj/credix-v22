import { env } from "../config/env";
import { lstat, readFile } from "node:fs/promises";
import { parse } from "dotenv";
import { CalendarError, syncReceivablesCalendar } from "../services/receivables-calendar.service";

let running = false;

export async function calendarSettings(path: string) {
  try {
    const file = await lstat(path);
    if (!file.isFile() || (file.mode & 0o077) !== 0) {
      throw new CalendarError("O arquivo da agenda deve ser privado (modo 600).");
    }
    const config = parse(await readFile(path));
    return config.GOOGLE_CALENDAR_ENABLED === "true" ? { ...config, APP_BASE_URL: process.env.APP_BASE_URL } : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function startReceivablesCalendarJob(): void {
  const path = process.env.GOOGLE_CALENDAR_CONFIG_FILE;
  if ((!path && !env.GOOGLE_CALENDAR_ENABLED) || running) return;
  running = true;
  let retry = 60_000;
  let lastSuccess = 0;
  const run = async () => {
    try {
      const config = path ? await calendarSettings(path) : process.env;
      if (config) {
        const result = await syncReceivablesCalendar(config);
        if (result.created || result.updated || result.removed || Date.now() - lastSuccess >= 3600_000) {
          console.log("[google-agenda] Sincronização concluída", result);
          lastSuccess = Date.now();
        }
      } else {
        lastSuccess = 0;
      }
      retry = 60_000;
    } catch (error) {
      lastSuccess = 0;
      // Não registrar corpos HTTP, tokens, nomes ou valores financeiros.
      console.error("[google-agenda]", error instanceof CalendarError ? error.message : "Falha ao sincronizar.");
      retry = Math.min(15 * 60_000, retry * 2);
    }
    setTimeout(run, retry).unref();
  };
  void run();
}

import * as fs from "fs";
import * as path from "path";

const LOG_FILE = path.join(process.cwd(), "bot.log");

function write(level: string, msg: string): void {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + "\n"); } catch { /* ignore */ }
}

export const log = {
  info:  (msg: string) => write("INFO ", msg),
  warn:  (msg: string) => write("WARN ", msg),
  error: (msg: string) => write("ERROR", msg),
  trade: (msg: string) => write("TRADE", msg),
};

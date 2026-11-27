import { execFile } from "node:child_process";

// Запуск внешней команды: ошибки не пробрасываются, на любую неудачу — "".
export function run(cmd: string, args: string[], timeout = 4000): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { maxBuffer: 8 * 1024 * 1024, timeout }, (err, out) => {
      resolve(err ? "" : String(out));
    });
  });
}

// Значение аргумента командной строки: "-c 4096", "--ctx-size=4096".
export function argOf(tokens: string[], names: string[]): string | null {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === undefined) continue;
    if (names.includes(token) && tokens[i + 1]) return tokens[i + 1] ?? null;
    for (const name of names) {
      if (token.startsWith(name + "=")) return token.slice(name.length + 1);
    }
  }
  return null;
}

export function baseName(path: string | null | undefined): string {
  const file = String(path ?? "").split("/").pop() || "";
  return file.replace(/\.gguf$/i, "");
}

export function sameModel(a: unknown, b: unknown): boolean {
  if (!a || !b) return false;
  const norm = (value: unknown) => String(value).toLowerCase().replace(/\.gguf$/, "");
  return (
    norm(a) === norm(b) || norm(a).includes(norm(b)) || norm(b).includes(norm(a))
  );
}

export function fmtCtx(ctx: number | null | undefined): string {
  if (!ctx || !Number.isFinite(ctx)) return "ctx ?";
  if (ctx >= 1024) return `ctx ${Math.round(ctx / 1024)}k`;
  return `ctx ${ctx}`;
}

// Имя модели не должно вылезать за пределы блока.
export function fitName(name: string, max: number): string {
  if (name.length <= max) return name;
  return name.slice(0, max - 1) + "…";
}

export function expandHome(value: unknown, home: string): string {
  if (typeof value !== "string" || value.length === 0) return String(value ?? "");
  if (value === "~") return home;
  if (value.startsWith("~/")) return `${home}/${value.slice(2)}`;
  return value;
}

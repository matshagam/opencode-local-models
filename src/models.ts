import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { ModelInfo } from "./types.ts";

// Список моделей на диске — показываем все, независимо от того, запущены ли они.
export function listModels(modelsDir: string): ModelInfo[] {
  try {
    return readdirSync(modelsDir)
      .filter((file) => /\.gguf$/i.test(file))
      .sort()
      .map((file) => ({
        file,
        path: join(modelsDir, file),
        name: file
          .replace(/\.gguf$/i, "")
          .replace(/[-_]Q\d.*$/i, "")
          .toLowerCase(),
      }));
  } catch {
    return [];
  }
}

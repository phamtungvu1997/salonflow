import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

export function findPgBin(name) {
  const roots = [
    path.join(process.cwd(), "node_modules", "@embedded-postgres"),
    path.join(process.cwd(), "node_modules", "embedded-postgres"),
  ];
  const stack = roots.filter((root) => existsSync(root));
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (entry === name || entry === `${name}.exe`) return full;
      if (entry === ".cache" || entry === "test") continue;
      try {
        if (statSync(full).isDirectory()) stack.push(full);
      } catch {
        // skip unreadable directory
      }
    }
  }
  return name;
}

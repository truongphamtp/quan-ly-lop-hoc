import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Chỉ dùng khi phát triển: cho trình duyệt đọc, ghi Excel bằng đúng mã Rust của ứng dụng. */
function devSheets(): Plugin {
  const template = (url: string) => `src-tauri/templates/${url.endsWith("logbook") ? "so-dau-bai" : "phieu-ke"}.xlsx`;
  const run = (mode: string, input: Buffer, ...args: string[]) => {
    const r = spawnSync("src-tauri/target/debug/sheet", [mode, ...args], { input, maxBuffer: 1 << 28 });
    if (r.status !== 0) throw new Error(r.stderr?.toString() || "Chưa build: cargo build -p sheet");
    return r.stdout;
  };
  return {
    name: "dev-sheets",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/dev-api", async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const body = Buffer.concat(chunks);
        try {
          if (req.url === "/read") return void res.end(run("read", body));
          if (req.url === "/read-all") return void res.end(run("read-all", body));
          if (req.url === "/word") return void res.end(run("word", body));
          if (req.url?.startsWith("/template/")) return void res.end(`{"custom":false,"sheets":${run("read-all", readFileSync(template(req.url)))}}`);
          const dir = join(process.env.DEV_OUT ?? "node_modules/.dev-out");
          mkdirSync(dir, { recursive: true });
          if (req.url?.startsWith("/form/")) {
            const job = JSON.parse(body.toString()) as { name: string; sheets: unknown };
            const p = join(dir, job.name);
            writeFileSync(p, run("fill", Buffer.from(JSON.stringify(job.sheets)), template(req.url)));
            return void res.end(JSON.stringify(p));
          }
          const files = JSON.parse(body.toString()) as { name: string; sheet: unknown }[];
          const paths = files.map((f) => {
            const p = join(dir, f.name.replace(/[/\\]/g, "_"));
            writeFileSync(p, run("write", Buffer.from(JSON.stringify(f.sheet))));
            return p;
          });
          res.end(JSON.stringify(paths));
        } catch (e) {
          res.statusCode = 500;
          res.end(String((e as Error).message).replace(/^Error: "|"\s*$/g, ""));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), devSheets()],
  server: { port: 5173, strictPort: true },
  // macOS 11 dùng WebKit của Safari 14.
  build: { target: "safari14", cssTarget: "safari14" },
});

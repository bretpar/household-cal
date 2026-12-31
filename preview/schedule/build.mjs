// Standalone fixture, no app router, auth client, server functions or network.
import { build } from "vite";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";

for (const owner of [false, true]) {
  const result = await build({
    configFile: false,
    publicDir: false,
    plugins: [react(), tailwind()],
    resolve: { alias: { "@": resolve("src") } },
    build: {
      write: false,
      lib: {
        entry: resolve(owner ? "preview/schedule/owner.tsx" : "preview/schedule/main.tsx"),
        name: "SchedulePreview",
        formats: ["iife"],
      },
    },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
  });
  const out = (Array.isArray(result) ? result[0] : result).output;
  const css = out.find((f) => f.fileName.endsWith(".css")).source;
  const js = out.find((f) => f.type === "chunk").code;
  await mkdir("dist", { recursive: true });
  await writeFile(
    owner ? "dist/owner-review.html" : "dist/schedule-preview.html",
    `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:">
<title>${owner ? "Owner schedule review" : "Caregiver Work"} · Offline preview</title><style>${css}</style>
<div id="root"></div><script>${js.replaceAll("</script", "<\\/script")}</script></html>`,
  );
}

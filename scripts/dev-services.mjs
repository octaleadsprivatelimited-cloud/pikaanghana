import { spawn } from "node:child_process";

const port = Number(process.env.SERVICES_PORT || 5210);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("SERVICES_PORT must be between 1024 and 65535");
const origin = `http://127.0.0.1:${port}`;
const origins = new Set((process.env.CORS_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean));
origins.add(origin);
const env = { ...process.env, CORS_ORIGINS: [...origins].join(",") };
// The CLI must generate this URL, including during local development.
delete env.COMMERCE_API_URL;
const child = spawn("pnpm", ["dlx", "vercel@63.1.2", "dev", "-L", "--listen", `127.0.0.1:${port}`], { stdio: "inherit", env });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("error", error => { console.error(error.message); process.exitCode = 1; });
child.on("exit", code => { process.exitCode = code || 0; });

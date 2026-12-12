import dotenv from "dotenv";
dotenv.config();
import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import ablyTokenHandler from "./api/ably-token.js";
import sessionHandler from "./api/session.js";
import syncStateHandler from "./api/sync-state.js";

// Local development / self-hosted server. Mirrors the Vercel functions in api/.
async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.disable("x-powered-by");
  // Sync deltas are validated to <= 1 MB; images are compressed client-side.
  app.use(express.json({ limit: "1mb" }));

  app.all("/api/session", (req, res) => sessionHandler(req, res));
  app.all("/api/sync-state", (req, res) => syncStateHandler(req, res));
  app.all("/api/ably-token", (req, res) => ablyTokenHandler(req, res));

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
    console.log("[Server] Started Vite development middleware");
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
    console.log("[Server] Serving production static files from dist/");
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log("[Server] Scroll running on http://localhost:" + PORT);
  });
}

startServer();

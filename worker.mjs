import { DurableObject } from "cloudflare:workers";
import adminPage from "./index.html";
import participantPage from "./participant.html";
import adminScript from "./app.js";
import organizerScript from "./organizer.js";
import participantScript from "./participant.js";
import revealPage from "./reveal.html";
import revealScript from "./reveal.js";
import styles from "./styles.css";
import { updateSecret, validToken } from "./secret-store.mjs";

const files = {
  "/": [participantPage, "text/html"],
  "/admin": [adminPage, "text/html"],
  "/app.js": [adminScript, "text/javascript"],
  "/organizer.js": [organizerScript, "text/javascript"],
  "/participant.js": [participantScript, "text/javascript"],
  "/amigo": [revealPage, "text/html"],
  "/reveal.js": [revealScript, "text/javascript"],
  "/styles.css": [styles, "text/css"]
};
const privatePaths = new Set(["/admin", "/app.js", "/organizer.js", "/api/participants", "/api/secret"]);
const headers = {
  "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"
};
const encoder = new TextEncoder();

function json(body, status = 200) {
  return Response.json(body, { status, headers });
}

async function isAdmin(request, password) {
  const received = request.headers.get("Authorization") || "";
  const value = encoder.encode("admin:" + password);
  const expected = "Basic " + btoa(String.fromCharCode(...value));
  const [actualHash, expectedHash] = await Promise.all(
    [received, expected].map((text) => crypto.subtle.digest("SHA-256", encoder.encode(text)))
  );
  return crypto.subtle.timingSafeEqual(actualHash, expectedHash);
}

export class Submissions extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS submissions (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS public_contacts (id TEXT PRIMARY KEY)");
  }

  add(name) {
    this.sql.exec("INSERT INTO submissions (name) VALUES (?)", name);
  }

  addContact(id, name) {
    this.ctx.storage.transactionSync(() => {
      if (this.sql.exec("SELECT id FROM public_contacts WHERE id = ?", id).toArray().length) return;
      this.sql.exec("INSERT INTO public_contacts (id) VALUES (?)", id);
      this.add(name);
    });
  }

  list(after) {
    return this.sql.exec("SELECT id, name FROM submissions WHERE id > ? ORDER BY id LIMIT 250", after).toArray();
  }
}

export class SecretDraw extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS secret_draw (token TEXT PRIMARY KEY, recipient TEXT NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS secret_state (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
  }

  update(action, data) {
    return updateSecret(this.ctx.storage, action, data);
  }
}

export default {
  async fetch(request, env) {
    const { pathname, searchParams } = new URL(request.url);
    if (privatePaths.has(pathname)) {
      if (!env.GIRO_ADMIN_PASSWORD) {
        return new Response("Acceso de administrador pendiente de configurar.", { status: 503, headers });
      }
      if (!await isAdmin(request, env.GIRO_ADMIN_PASSWORD)) {
        return new Response("Acceso reservado al administrador.", {
          status: 401,
          headers: { ...headers, "WWW-Authenticate": 'Basic realm="Giro admin", charset="UTF-8"' }
        });
      }
    }

    const match = pathname.startsWith("/amigo-secreto/") && validToken(pathname.split("/")[2]) &&
      pathname.split("/").length === 3;
    const file = match ? "/amigo" : pathname;
    if (request.method === "GET" && Object.hasOwn(files, file)) {
      const [content, type] = files[file];
      return new Response(content, { headers: { ...headers, "Content-Type": type + "; charset=utf-8" } });
    }

    if (request.method === "GET" && pathname === "/api/participants") {
      const after = Number(searchParams.get("after") ?? "0");
      if (!Number.isSafeInteger(after) || after < 0) return json({ error: "Solicitud inválida." }, 400);
      return json(await env.SUBMISSIONS.getByName("giro").list(after));
    }

    const secret = env.SECRET_DRAW.getByName("giro");
    if (request.method === "GET" && pathname === "/api/secret") {
      const result = await secret.update("status", {});
      return json(result.body, result.status);
    }
    const publicActions = {
      "/api/reveal": "reveal", "/api/reveal-info": "info", "/api/register": "register"
    };
    if (request.method === "POST" && (pathname === "/api/secret" || Object.hasOwn(publicActions, pathname))) {
      const type = request.headers.get("Content-Type")?.split(";")[0].trim();
      if (type !== "application/json" || Number(request.headers.get("Content-Length")) > 8192) {
        return json({ error: "Solicitud inválida." }, 400);
      }
      const body = await request.text().catch(() => "");
      let data;
      try {
        if (encoder.encode(body).length > 8192) throw new Error();
        data = JSON.parse(body);
      } catch {
        return json({ error: "Solicitud inválida." }, 400);
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) return json({ error: "Solicitud inválida." }, 400);
      const action = publicActions[pathname] ?? data.action;
      if (pathname === "/api/secret" && !["contact", "delete", "event", "draw", "reset", "share"].includes(action)) {
        return json({ error: "Solicitud inválida." }, 400);
      }
      const result = await secret.update(action, data);
      if (action === "register" && result.status === 200) {
        await env.SUBMISSIONS.getByName("giro").addContact(result.body.id, result.body.name);
        return json({ ok: true }, 201);
      }
      return json(result.body, result.status);
    }

    if (request.method === "POST" && pathname === "/api/join") {
      const contentType = request.headers.get("Content-Type")?.split(";")[0].trim();
      const length = Number(request.headers.get("Content-Length"));
      const invalid = () => json({ error: "Ingresa un nombre de 1 a 120 caracteres." }, 400);
      if (contentType !== "application/json" || length > 4096) return invalid();
      let data;
      try {
        const body = await request.text();
        if (encoder.encode(body).length > 4096) return invalid();
        data = JSON.parse(body);
      } catch {
        return invalid();
      }
      const name = typeof data?.name === "string" ? data.name.trim() : "";
      if (!name || Array.from(name).length > 120) return invalid();
      await env.SUBMISSIONS.getByName("giro").add(name);
      return json({ ok: true }, 201);
    }
    return new Response("Página no encontrada.", { status: 404, headers });
  }
};

import { DurableObject } from "cloudflare:workers";
import adminPage from "./index.html";
import participantPage from "./participant.html";
import adminScript from "./app.js";
import participantScript from "./participant.js";
import revealPage from "./reveal.html";
import revealScript from "./reveal.js";
import styles from "./styles.css";

const files = {
  "/": [participantPage, "text/html"],
  "/admin": [adminPage, "text/html"],
  "/app.js": [adminScript, "text/javascript"],
  "/participant.js": [participantScript, "text/javascript"],
  "/amigo": [revealPage, "text/html"],
  "/reveal.js": [revealScript, "text/javascript"],
  "/styles.css": [styles, "text/css"]
};
const privatePaths = new Set(["/admin", "/app.js", "/api/participants", "/api/secret-draw"]);
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const encoder = new TextEncoder();

function json(body, status = 200) {
  return Response.json(body, { status, headers });
}

function randomIndex(length) {
  const number = new Uint32Array(1);
  const range = 2 ** 32;
  const limit = range - range % length;
  do {
    crypto.getRandomValues(number);
  } while (number[0] >= limit);
  return number[0] % length;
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
  }

  add(name) {
    this.sql.exec("INSERT INTO submissions (name) VALUES (?)", name);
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
  }

  draw(names) {
    const order = names.map((_, index) => index);
    for (let index = order.length - 1; index > 0; index--) {
      const other = randomIndex(index + 1);
      [order[index], order[other]] = [order[other], order[index]];
    }
    const links = names.map((name) => ({ name, token: crypto.randomUUID() }));
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM secret_draw");
      for (const [index, giver] of order.entries()) {
        const recipient = order[(index + 1) % order.length];
        this.sql.exec("INSERT INTO secret_draw (token, recipient) VALUES (?, ?)", links[giver].token, names[recipient]);
      }
    });
    return links;
  }

  reveal(token) {
    return this.sql.exec("SELECT recipient FROM secret_draw WHERE token = ?", token).toArray()[0]?.recipient ?? "";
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

    if (request.method === "GET" && Object.hasOwn(files, pathname)) {
      const [content, type] = files[pathname];
      return new Response(content, { headers: { ...headers, "Content-Type": type + "; charset=utf-8" } });
    }

    if (request.method === "GET" && pathname === "/api/participants") {
      const after = Number(searchParams.get("after") ?? "0");
      if (!Number.isSafeInteger(after) || after < 0) return json({ error: "Solicitud inválida." }, 400);
      return json(await env.SUBMISSIONS.getByName("giro").list(after));
    }

    if (request.method === "POST" && ["/api/secret-draw", "/api/reveal"].includes(pathname)) {
      if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") {
        return json({ error: "Solicitud inválida." }, 400);
      }
      const data = await request.json().catch(() => null);
      if (pathname === "/api/reveal") {
        if (typeof data?.token !== "string" || !/^[0-9a-f-]{36}$/.test(data.token)) {
          return json({ error: "El enlace no es válido." }, 404);
        }
        const recipient = await env.SECRET_DRAW.getByName("giro").reveal(data.token);
        return recipient ? json({ recipient }) : json({ error: "El enlace no es válido o pertenece a un sorteo anterior." }, 404);
      }
      const names = data?.names;
      if (!Array.isArray(names) || names.length < 2 ||
          names.some((name) => typeof name !== "string" || !name.trim())) {
        return json({ error: "Agrega al menos dos participantes con nombre." }, 400);
      }
      const normalized = names.map((name) => name.trim().normalize("NFC").toLocaleLowerCase("es"));
      if (new Set(normalized).size !== names.length) {
        return json({ error: "Hay nombres repetidos. Usa el apellido u otro dato para distinguirlos." }, 400);
      }
      return json({ links: await env.SECRET_DRAW.getByName("giro").draw(names) }, 201);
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

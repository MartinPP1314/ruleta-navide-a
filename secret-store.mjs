const clean = value => typeof value === "string" ? value.trim() : "";
const key = name => name.normalize("NFC").toLocaleLowerCase("es").replace(/\s+/gu, " ");
const fail = (status, error) => ({ status, body: { error } });
const ok = body => ({ status: 200, body });
export const validToken = token => typeof token === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(token);

function randomIndex(length) {
  const sample = new Uint32Array(1);
  const limit = 2 ** 32 - (2 ** 32 % length);
  do { crypto.getRandomValues(sample); } while (sample[0] >= limit);
  return sample[0] % length;
}

function readContact(data) {
  const name = clean(data.name);
  const country = clean(data.country);
  const number = clean(data.number).replace(/[\s()-]/g, "");
  if (!name || [...name].length > 120 || !/^\+[1-9]\d{0,2}$/.test(country) ||
      !/^[1-9]\d{5,13}$/.test(number) || country.length - 1 + number.length > 15 ||
      (country === "+56" && number.length !== 9)) return null;
  return { name, country, number };
}

function readEvent(data) {
  const name = clean(data.name);
  const date = clean(data.date);
  const place = clean(data.place);
  const message = clean(data.message);
  const expires = clean(data.expires);
  const min = clean(data.min);
  const max = clean(data.max);
  const money = value => value === "" || /^\d{1,9}$/.test(value);
  const day = Date.parse(date + "T00:00:00Z");
  const validDay = /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === date;
  if (name.length > 120 || place.length > 200 || message.length > 1000 ||
      (date && !validDay) || (expires && (!Number.isFinite(Date.parse(expires)) || !expires.endsWith("Z"))) ||
      !money(min) || !money(max) || (min && max && Number(min) > Number(max))) return null;
  return { name, date, place, message, expires, min, max, pin: data.pin === true };
}

function snapshot(state) {
  return {
    contacts: state.contacts, event: state.event,
    draw: state.draw && {
      id: state.draw.id,
      entries: state.draw.entries.map(({ id, token, pin, sharedAt, revealedAt }) =>
        ({ id, token, pin, sharedAt, revealedAt }))
    }
  };
}

export function updateSecret(storage, action, data) {
  const sql = storage.sql;
  return storage.transactionSync(() => {
    const row = sql.exec("SELECT value FROM secret_state WHERE id = 1").toArray()[0];
    const state = row ? JSON.parse(row.value) : { contacts: [], event: {}, draw: null };
    const commit = () => sql.exec("INSERT OR REPLACE INTO secret_state (id, value) VALUES (1, ?)", JSON.stringify(state));
    if (action === "status") return ok(snapshot(state));

    if (action === "info" || action === "reveal") {
      if (!validToken(data.token)) return fail(404, "Este enlace no es válido.");
      const entry = state.draw?.entries.find(item => item.token === data.token);
      if (!entry) {
        const legacy = sql.exec("SELECT recipient FROM secret_draw WHERE token = ?", data.token).toArray()[0];
        if (!legacy) return fail(404, "Este enlace no es válido o pertenece a un sorteo anterior.");
        return ok(action === "info" ? { event: {} } : { recipient: legacy.recipient });
      }
      const now = Date.now();
      if (state.event.expires && Date.parse(state.event.expires) <= now) {
        return fail(410, "Este enlace venció. Contacta al organizador.");
      }
      if (action === "info") {
        const contact = state.contacts.find(item => item.id === entry.id);
        return ok({ name: contact.name, event: state.event, pinRequired: Boolean(entry.pin) });
      }
      if (entry.pin && entry.retryAfter > now) return fail(429, "Demasiados intentos. Espera 15 minutos.");
      if (entry.pin && entry.pin !== data.pin) {
        entry.failures += 1;
        if (entry.failures >= 5) {
          entry.retryAfter = now + 900000;
          entry.failures = 0;
        }
        commit();
        return fail(403, "El PIN es incorrecto.");
      }
      entry.revealedAt ??= now;
      entry.failures = 0;
      entry.retryAfter = 0;
      commit();
      return ok({ recipient: entry.recipient });
    }

    if (action === "register" || action === "contact") {
      const contact = readContact(data);
      if (!contact) return fail(400, "Revisa el nombre, el código de país y el número de WhatsApp.");
      const existing = action === "contact" && state.contacts.find(item => item.id === data.id);
      if (action === "contact" && data.id && !existing) return fail(404, "El participante ya no existe.");
      const conflict = state.contacts.find(item => item.id !== existing?.id &&
        (key(item.name) === key(contact.name) || item.country + item.number === contact.country + contact.number));
      if (conflict && action === "register" && key(conflict.name) === key(contact.name) &&
          conflict.country + conflict.number === contact.country + contact.number) {
        return ok({ id: conflict.id, name: conflict.name });
      }
      if (conflict) return fail(409, "Ya existe un participante con ese nombre o WhatsApp.");
      if (state.draw && (!existing || contact.name !== existing.name)) {
        return fail(409, "El sorteo ya está realizado. Solo se pueden corregir números de WhatsApp.");
      }
      const updated = { ...contact, id: existing?.id ?? crypto.randomUUID() };
      if (existing) Object.assign(existing, updated);
      else state.contacts.push(updated);
      commit();
      return ok(action === "register" ? { id: updated.id, name: updated.name } : snapshot(state));
    }

    if (action === "delete") {
      if (state.draw) return fail(409, "Reinicia el sorteo antes de eliminar participantes.");
      state.contacts = state.contacts.filter(item => item.id !== data.id);
    } else if (action === "event") {
      const event = readEvent(data);
      if (!event) return fail(400, "Revisa los datos del evento, el presupuesto y el vencimiento.");
      if (state.draw && event.pin !== state.event.pin) return fail(409, "Reinicia el sorteo para cambiar el uso de PIN.");
      state.event = event;
    } else if (action === "draw") {
      if (state.draw) return ok(snapshot(state));
      if (state.contacts.length < 3) return fail(400, "Agrega al menos tres participantes.");
      if (state.event.expires && Date.parse(state.event.expires) <= Date.now()) {
        return fail(400, "Actualiza el vencimiento antes de sortear.");
      }
      const order = [...state.contacts];
      for (let index = order.length - 1; index > 0; index--) {
        const other = randomIndex(index + 1);
        [order[index], order[other]] = [order[other], order[index]];
      }
      const entries = order.map((contact, index) => ({
        id: contact.id, token: crypto.randomUUID(), recipient: order[(index + 1) % order.length].name,
        pin: state.event.pin ? String(randomIndex(1000000)).padStart(6, "0") : "",
        failures: 0, retryAfter: 0
      }));
      state.draw = { id: crypto.randomUUID(), entries };
      sql.exec("DELETE FROM secret_draw");
    } else if (action === "reset") {
      if (state.draw && state.draw.id !== data.drawId) return fail(409, "El sorteo cambió. Actualiza el panel.");
      state.draw = null;
      sql.exec("DELETE FROM secret_draw");
    } else if (action === "share") {
      const entry = state.draw?.entries.find(item => item.id === data.id);
      if (!entry || state.draw.id !== data.drawId) return fail(409, "El enlace cambió. Actualiza el panel.");
      entry.sharedAt ??= Date.now();
    } else {
      return fail(400, "Solicitud inválida.");
    }
    commit();
    return ok(snapshot(state));
  });
}

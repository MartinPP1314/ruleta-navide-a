"use strict";

const bySecretId = id => document.getElementById(id);
const contactForm = bySecretId("contact-form");
const eventForm = bySecretId("event-form");
const statusMessage = bySecretId("secret-status");
let organizer;
let editing = "";
let saving = false;
let stateVersion = 0;

async function secretRequest(action, fields) {
  const options = action ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...fields, action })
  } : {};
  const response = await fetch("/api/secret", options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "No se pudo completar la solicitud.");
  return data;
}

function button(label, onClick) {
  const control = document.createElement("button");
  control.type = "button";
  control.className = "button";
  control.textContent = label;
  control.addEventListener("click", onClick);
  return control;
}

function renderControls() {
  const locked = saving || !organizer;
  contactForm.querySelector("button[type=submit]").disabled = locked || (Boolean(organizer.draw) && !editing);
  contactForm.elements.name.readOnly = Boolean(organizer?.draw);
  eventForm.querySelector("button[type=submit]").disabled = locked;
  eventForm.elements.pin.disabled = locked || Boolean(organizer.draw);
  bySecretId("secret-draw").disabled = locked || Boolean(organizer.draw) || organizer.contacts.length < 3;
  bySecretId("secret-reset").disabled = locked || !organizer.draw;
}

function renderOrganizer() {
  renderControls();
  const entries = new Map((organizer.draw?.entries ?? []).map(entry => [entry.id, entry]));
  const revealed = [...entries.values()].filter(entry => entry.revealedAt).length;
  bySecretId("secret-progress").hidden = !organizer.draw;
  bySecretId("reveal-count").textContent = `${revealed} de ${entries.size} participantes revelaron su amigo secreto`;
  bySecretId("reveal-progress").max = entries.size || 1;
  bySecretId("reveal-progress").value = revealed;

  const rows = organizer.contacts.map(contact => {
    const row = document.createElement("tr");
    const who = document.createElement("th");
    const actions = document.createElement("td");
    const state = document.createElement("td");
    const group = document.createElement("div");
    const phone = document.createElement("small");
    const entry = entries.get(contact.id);
    who.scope = "row";
    phone.textContent = `${contact.country} ${contact.number}`;
    who.append(document.createTextNode(contact.name), phone);
    group.className = "organizer-actions";
    actions.append(group);

    if (!entry) {
      group.append(button("Editar", () => editContact(contact)), button("Eliminar", () => {
        if (window.confirm(`¿Eliminar a ${contact.name} del amigo secreto?`)) {
          change("delete", { id: contact.id }, "Participante eliminado.");
        }
      }));
    } else {
      const url = new URL(`/amigo-secreto/${entry.token}`, location.origin).href;
      group.append(button("Copiar enlace", async () => {
        try {
          await navigator.clipboard.writeText(url);
          statusMessage.textContent = `Enlace de ${contact.name} copiado.`;
        } catch {
          window.prompt(`Copia el enlace de ${contact.name}`, url);
        }
      }));
      const chat = document.createElement("a");
      const text = `🎁 ¡Hola, ${contact.name}! 🎄

¡Ya realizamos nuestro sorteo de Amigo Secreto! 🤫

Ingresa al siguiente enlace para descubrir a quién debes hacerle un regalo.

🔗 ${url}

🤫 Recuerda mantenerlo en secreto.

¡Que comience la diversión! 🎉`;
      chat.href = `https://wa.me/${contact.country.slice(1)}${contact.number}?text=${encodeURIComponent(text)}`;
      chat.target = "_blank";
      chat.rel = "noopener noreferrer";
      chat.className = "button whatsapp";
      chat.textContent = entry.sharedAt ? "Reenviar por WhatsApp" : "WhatsApp";
      chat.addEventListener("click", () => change("share", { id: contact.id, drawId: organizer.draw.id },
        "Mensaje preparado. Confirma el envío en WhatsApp."));
      group.append(chat);
      group.append(button("Editar WhatsApp", () => editContact(contact)));
      if (entry.pin) {
        const pin = document.createElement("small");
        pin.textContent = `PIN: ${entry.pin} · Envíalo por separado`;
        actions.append(pin);
      }
    }

    state.textContent = entry?.revealedAt ? "Revelado" : entry?.sharedAt ? "Compartido" : "Pendiente";
    row.append(who, actions, state);
    return row;
  });
  bySecretId("secret-links").replaceChildren(...rows);
}

function editContact(contact) {
  editing = contact?.id ?? "";
  contactForm.reset();
  if (contact) {
    for (const field of ["name", "country", "number"]) contactForm.elements[field].value = contact[field];
    contactForm.elements.name.focus();
    if (organizer.draw) contactForm.elements.number.focus();
  }
  bySecretId("cancel-contact").hidden = !editing;
  renderControls();
}

function loadEvent(event) {
  for (const field of ["name", "date", "min", "max", "place", "message"]) {
    eventForm.elements[field].value = event[field] ?? "";
  }
  const deadline = event.expires && new Date(event.expires);
  eventForm.elements.expires.value = deadline ?
    new Date(deadline.getTime() - deadline.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
  eventForm.elements.pin.checked = Boolean(event.pin);
}

async function change(action, fields, message) {
  if (saving) return false;
  saving = true;
  stateVersion += 1;
  renderControls();
  try {
    organizer = await secretRequest(action, fields);
    statusMessage.textContent = message;
    renderOrganizer();
    return true;
  } catch (error) {
    statusMessage.textContent = error.message;
    return false;
  } finally {
    saving = false;
    renderControls();
  }
}

async function refreshOrganizer() {
  const version = stateVersion;
  try {
    if (saving) return;
    const latest = await secretRequest();
    if (version !== stateVersion || saving) return;
    if (!organizer) {
      loadEvent(latest.event);
      statusMessage.textContent = "";
    }
    if (JSON.stringify(latest) === JSON.stringify(organizer)) return;
    organizer = latest;
    renderOrganizer();
  } catch {
    if (!organizer) statusMessage.textContent = "No se pudo cargar el panel. Reintentando…";
  } finally {
    setTimeout(refreshOrganizer, 5000);
  }
}

contactForm.addEventListener("submit", async event => {
  event.preventDefault();
  const fields = Object.fromEntries(new FormData(contactForm));
  if (await change("contact", { ...fields, id: editing }, "Participante guardado.")) editContact();
});
bySecretId("cancel-contact").addEventListener("click", () => editContact());
eventForm.addEventListener("submit", event => {
  event.preventDefault();
  const fields = Object.fromEntries(new FormData(eventForm));
  fields.expires = fields.expires ? new Date(fields.expires).toISOString() : "";
  fields.pin = eventForm.elements.pin.checked;
  change("event", fields, "Configuración guardada.");
});
bySecretId("secret-draw").addEventListener("click", () =>
  change("draw", {}, "Sorteo listo. Envía el enlace a cada participante por privado."));
bySecretId("secret-reset").addEventListener("click", () => {
  if (window.confirm("¿Reiniciar el sorteo? Se invalidarán los enlaces anteriores y se conservarán los participantes.")) {
    change("reset", { drawId: organizer.draw.id }, "Sorteo reiniciado.");
  }
});

refreshOrganizer();

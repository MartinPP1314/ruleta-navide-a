"use strict";

const revealForm = document.getElementById("reveal-form");
const revealButton = document.getElementById("reveal");
const revealStatus = document.getElementById("reveal-status");
const pin = document.getElementById("reveal-pin");
const token = location.pathname.startsWith("/amigo-secreto/") ?
  location.pathname.split("/").at(-1) : location.hash.slice(1);

async function requestReveal(path, input = {}) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, ...input })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function showEvent(event) {
  const list = document.getElementById("reveal-event");
  const money = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" });
  const date = new Intl.DateTimeFormat("es-CL", { dateStyle: "long" });
  const budget = [
    event.min ? `Desde ${money.format(event.min)}` : "",
    event.max ? `Hasta ${money.format(event.max)}` : ""
  ].filter(Boolean).join(" · ");
  const entries = [
    ["Evento", event.name],
    ["Fecha de intercambio", event.date && date.format(new Date(event.date + "T12:00:00"))],
    ["Presupuesto", budget],
    ["Lugar", event.place],
    ["Mensaje", event.message],
    ["Enlace disponible hasta", event.expires && new Date(event.expires).toLocaleString("es-CL")]
  ];
  for (const [label, value] of entries) {
    if (!value) continue;
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = label;
    description.textContent = value;
    list.append(term, description);
  }
  list.hidden = !list.childElementCount;
}

function celebrateReveal() {
  const container = document.getElementById("reveal-confetti");
  const colors = ["#e3c6ff", "#f89dc4", "#ffd580", "#8ce1cf"];
  for (let index = 0; index < 40; index++) {
    const particle = document.createElement("span");
    particle.className = "particle";
    particle.style.setProperty("--color", colors[index % colors.length]);
    particle.style.setProperty("--x", `${Math.random() * 100}%`);
    particle.style.setProperty("--drift", `${Math.random() * 100 - 50}px`);
    particle.style.setProperty("--duration", `${1 + Math.random()}s`);
    particle.style.setProperty("--delay", `${Math.random() * .4}s`);
    container.append(particle);
  }
  setTimeout(() => container.replaceChildren(), 2500);
}

async function loadGreeting() {
  revealStatus.textContent = "Cargando tu invitación…";
  try {
    const data = await requestReveal("/api/reveal-info");
    if (data.name) document.getElementById("reveal-title").textContent = `🎁 ¡Hola, ${data.name}!`;
    showEvent(data.event);
    document.getElementById("pin-field").hidden = !data.pinRequired;
    pin.required = Boolean(data.pinRequired);
    document.getElementById("reveal-intro").hidden = false;
    revealForm.hidden = false;
    revealStatus.textContent = "";
  } catch (error) {
    revealStatus.textContent = error.message || "No se pudo cargar el enlace.";
  }
}

revealForm.addEventListener("submit", async event => {
  event.preventDefault();
  revealButton.disabled = true;
  revealStatus.textContent = "Abriendo tu regalo…";
  try {
    const data = await requestReveal("/api/reveal", { pin: pin.value });
    document.getElementById("gift").classList.add("gift-open");
    document.getElementById("recipient").textContent = data.recipient;
    document.getElementById("secret-result").hidden = false;
    revealForm.hidden = true;
    revealStatus.textContent = "";
    celebrateReveal();
  } catch (error) {
    revealStatus.textContent = error.message || "No se pudo abrir el regalo. Inténtalo de nuevo.";
  } finally {
    revealButton.disabled = false;
  }
});

loadGreeting();

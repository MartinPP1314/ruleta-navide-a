"use strict";

const byId = (id) => document.getElementById(id);
const disc = byId("disc");
const context = disc.getContext("2d");
const wheel = byId("wheel");
const viewport = byId("wheel-scroll");
const labels = document.createElement("div");
labels.className = "wheel-labels";
labels.setAttribute("aria-hidden", "true");
const rotor = document.createElement("div");
rotor.className = "rotor";
wheel.prepend(rotor);
rotor.append(disc, labels);

const key = "giro.v1";
const palette = ["#bfa0ff", "#f690ba", "#ffc47f", "#85dbcd", "#96b7ff", "#de9df5", "#f89d86", "#d4dc8b"];
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const dateFormat = new Intl.DateTimeFormat("es-CL", { dateStyle: "medium", timeStyle: "short" });
let state = { names: [], history: [], sequence: 0, sound: false, nextId: 0, lastSubmission: 0 };
let angle = 0;
let winnerId = null;
let spinning = false;
let assigning = false;
let audio;
let tickTimer;

try {
  const saved = JSON.parse(localStorage.getItem(key));
  if (saved && Array.isArray(saved.names) && Array.isArray(saved.history)) {
    state = { ...state, ...saved };
  }
} catch {
  storageWarning();
}

function storageWarning() {
  byId("storage").textContent = "El navegador impidió acceder a los datos guardados. Los cambios pueden perderse al cerrar esta página.";
}

function save() {
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    storageWarning();
  }
}

function color(id) {
  if (id < palette.length) return palette[id];
  return `hsl(${(id * 137.508) % 360} ${65 + id % 23}% ${64 + id % 17}%)`;
}

function resetWheel() {
  angle = 0;
  winnerId = null;
  rotor.style.transform = "";
}

function drawWheel() {
  const count = state.names.length;
  const available = Math.max(148, viewport.clientWidth - 24);
  const base = Math.min(400, available * .81);
  const diameter = Math.ceil(Math.max(base + 14 * count, 10.5 * count));
  wheel.style.setProperty("--diameter", `${diameter}px`);
  const pixels = Math.min(4096, Math.ceil(diameter * (window.devicePixelRatio || 1)));
  disc.width = disc.height = pixels;
  context.setTransform(pixels / diameter, 0, 0, pixels / diameter, 0, 0);
  const radius = diameter / 2;
  const slices = count || palette.length;
  const step = 2 * Math.PI / slices;
  const fragment = document.createDocumentFragment();

  for (let index = 0; index < slices; index++) {
    const center = -Math.PI / 2 + index * step;
    const entry = state.names[index];
    const fill = color(entry?.id ?? index);
    context.beginPath();
    context.moveTo(radius, radius);
    context.arc(radius, radius, radius, center - step / 2, center + step / 2);
    context.closePath();
    context.fillStyle = fill;
    context.fill();
    context.strokeStyle = entry?.id === winnerId ? "#fff" : "#26173a70";
    context.lineWidth = entry?.id === winnerId ? 4 : 1;
    context.stroke();
    if (!entry) continue;

    const label = document.createElement("span");
    label.textContent = entry.name;
    const radialPosition = radius * .73;
    const maxWidth = radius * .46;
    const maxHeight = radialPosition * 2 * Math.sin(Math.min(step / 2, Math.PI / 2));
    const fontSize = Math.min(19, Math.max(10, maxHeight * .54));
    context.font = `700 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
    const textWidth = context.measureText(entry.name).width;
    const horizontalScale = Math.min(1, maxWidth / Math.max(1, textWidth));
    const visibleAngle = center + angle * Math.PI / 180;
    const rotate = center + (Math.cos(visibleAngle) < -.001 ? Math.PI : 0);
    label.className = "wheel-label";
    label.style.left = `${50 + 36.5 * Math.cos(center)}%`;
    label.style.top = `${50 + 36.5 * Math.sin(center)}%`;
    label.style.fontSize = `${fontSize}px`;
    label.style.transform = `translate(-50%, -50%) rotate(${rotate}rad) scaleX(${horizontalScale})`;
    fragment.append(label);
  }

  const sheen = context.createRadialGradient(radius, radius, radius * .1, radius, radius, radius);
  sheen.addColorStop(0, "#1e0b4050");
  sheen.addColorStop(.78, "#ffffff00");
  sheen.addColorStop(1, "#180c3833");
  context.fillStyle = sheen;
  context.beginPath();
  context.arc(radius, radius, radius, 0, 2 * Math.PI);
  context.fill();
  labels.replaceChildren(fragment);
}

function updateControls() {
  const count = state.names.length;
  const busy = spinning || assigning;
  for (const id of ["name", "add"]) byId(id).disabled = busy;
  for (const id of ["spin", "clear-names"]) byId(id).disabled = busy || count === 0;
  byId("shuffle").disabled = busy || count < 2;
  byId("reset").disabled = busy || (angle === 0 && winnerId === null);
  byId("secret-draw").disabled = busy || count < 2 ||
    state.secretDraw?.signature === secretSignature();
  byId("clear-history").disabled = spinning || state.history.length === 0;
  byId("names").querySelectorAll("button").forEach((button) => { button.disabled = busy; });
  byId("sound").setAttribute("aria-pressed", String(state.sound));
  byId("sound").textContent = state.sound ? "Sonido activado" : "Sonido desactivado";
  byId("count").textContent = `${count} ${count === 1 ? "participante" : "participantes"}`;
  const winner = state.names.find((entry) => entry.id === winnerId);
  byId("hint").textContent = spinning ? "La ruleta está girando…" :
    winner ? `Ganador: ${winner.name}` :
    count ? "Pulsa GIRAR para iniciar el sorteo." : "Agrega un participante para empezar.";
}

function renderNames() {
  const list = byId("names");
  const fragment = document.createDocumentFragment();
  for (const entry of state.names) {
    const row = document.createElement("li");
    const swatch = document.createElement("span");
    const label = document.createElement("span");
    const remove = document.createElement("button");
    row.classList.toggle("is-winner", entry.id === winnerId);
    swatch.className = "swatch";
    swatch.style.background = color(entry.id);
    label.className = "list-name";
    label.textContent = entry.name;
    remove.type = "button";
    remove.className = "button remove";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Eliminar a ${entry.name}`);
    remove.dataset.id = entry.id;
    row.append(swatch, label, remove);
    fragment.append(row);
  }
  list.replaceChildren(fragment);
  byId("empty-names").hidden = state.names.length > 0;
}

function renderHistory() {
  const fragment = document.createDocumentFragment();
  for (const entry of state.history) {
    const row = document.createElement("li");
    const label = document.createElement("span");
    const name = document.createElement("strong");
    const time = document.createElement("time");
    label.className = "list-name";
    name.textContent = entry.name;
    time.className = "history-meta";
    time.dateTime = entry.date;
    time.textContent = `Sorteo ${entry.number} · ${dateFormat.format(new Date(entry.date))}`;
    label.append(name, time);
    row.append(label);
    fragment.append(row);
  }
  byId("history").replaceChildren(fragment);
  byId("empty-history").hidden = state.history.length > 0;
}

function renderWheelState() {
  renderNames();
  drawWheel();
  updateControls();
}

function namesChanged() {
  resetWheel();
  save();
  renderWheelState();
}

function randomIndex(length) {
  const buffer = new Uint32Array(1);
  const limit = 2 ** 32 - (2 ** 32 % length);
  do {
    crypto.getRandomValues(buffer);
  } while (buffer[0] >= limit);
  return buffer[0] % length;
}

function secretSignature() {
  return JSON.stringify([...state.names].sort((first, second) => first.id - second.id));
}

function renderSecretLinks() {
  const fragment = document.createDocumentFragment();
  for (const entry of state.secretDraw?.links ?? []) {
    const row = document.createElement("li");
    const name = document.createElement("span");
    const copy = document.createElement("button");
    name.className = "list-name";
    name.textContent = entry.name;
    copy.className = "button";
    copy.type = "button";
    copy.textContent = "Copiar enlace";
    copy.setAttribute("aria-label", `Copiar enlace para ${entry.name}`);
    copy.addEventListener("click", async () => {
      const url = new URL("/amigo", location.origin);
      url.hash = entry.token;
      try {
        await navigator.clipboard.writeText(url.href);
        byId("secret-status").textContent = `Enlace de ${entry.name} copiado.`;
      } catch {
        window.prompt(`Copia el enlace de ${entry.name}`, url.href);
      }
    });
    row.append(name, copy);
    fragment.append(row);
  }
  byId("secret-links").replaceChildren(fragment);
}

byId("secret-draw").addEventListener("click", async () => {
  const signature = secretSignature();
  if (assigning || spinning || state.names.length < 2 || state.secretDraw?.signature === signature) return;
  if (state.secretDraw && !window.confirm("¿Crear un nuevo sorteo? Los enlaces del sorteo anterior dejarán de funcionar.")) return;
  assigning = true;
  updateControls();
  const status = byId("secret-status");
  status.textContent = "Generando enlaces privados…";
  try {
    const response = await fetch("/api/secret-draw", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names: state.names.map((entry) => entry.name) })
    });
    const data = await response.json();
    if (!response.ok) {
      status.textContent = data.error;
      return;
    }
    state.secretDraw = { signature, links: data.links };
    save();
    renderSecretLinks();
    status.textContent = "Enlaces listos. Envía cada enlace por privado.";
  } catch {
    status.textContent = "No se pudieron generar los enlaces. Inténtalo de nuevo.";
  } finally {
    assigning = false;
    updateControls();
  }
});

function prepareAudio() {
  if (!state.sound || !window.AudioContext) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") audio.resume().catch(() => {});
  } catch {
    audio = null;
  }
}

function tone(frequency, delay = 0, duration = .07, volume = .045) {
  if (!state.sound || audio?.state !== "running") return;
  const start = audio.currentTime + delay;
  const oscillator = audio.createOscillator();
  const envelope = audio.createGain();
  oscillator.frequency.value = frequency;
  envelope.gain.setValueAtTime(volume, start);
  envelope.gain.exponentialRampToValueAtTime(.001, start + duration);
  oscillator.connect(envelope).connect(audio.destination);
  oscillator.start(start);
  oscillator.stop(start + duration);
}

function playTicks(duration) {
  const start = performance.now();
  function tick() {
    const progress = (performance.now() - start) / duration;
    if (!spinning || progress >= 1) return;
    tone(380 + 170 * Math.sin(Math.PI * progress));
    tickTimer = setTimeout(tick, 42 + 184 * (Math.abs(progress - .43) / .57) ** 2);
  }
  tick();
}

function celebrate() {
  const particles = document.createDocumentFragment();
  for (let index = 0; index < 44; index++) {
    const particle = document.createElement("span");
    particle.className = "particle";
    particle.style.setProperty("--x", `${Math.random() * 100}%`);
    particle.style.setProperty("--color", palette[index % palette.length]);
    particle.style.setProperty("--duration", `${.95 + Math.random()}s`);
    particle.style.setProperty("--delay", `${Math.random() * .4}s`);
    particle.style.setProperty("--drift", `${Math.random() * 130 - 65}px`);
    particles.append(particle);
  }
  byId("confetti").replaceChildren(particles);
  [523, 659, 784, 1047].forEach((note, index) => tone(note, index * .095, .23, .07));
}

async function spin() {
  if (spinning || state.names.length === 0) return;
  const count = state.names.length;
  const index = randomIndex(count);
  const selected = state.names[index];
  const landing = (360 - index * 360 / count) % 360;
  const delta = (landing - angle + 360) % 360;
  const end = angle + 360 * (5 + randomIndex(3)) + delta;
  const duration = reduceMotion.matches ? 1 : 4800;
  winnerId = null;
  spinning = true;
  renderWheelState();
  prepareAudio();
  playTicks(duration);

  const animation = rotor.animate(
    [{ transform: `rotate(${angle}deg)` }, { transform: `rotate(${end}deg)` }],
    { duration, easing: "cubic-bezier(.52, .02, .18, 1)", fill: "forwards" }
  );
  await animation.finished;
  angle = landing;
  rotor.style.transform = `rotate(${angle}deg)`;
  animation.cancel();
  clearTimeout(tickTimer);

  winnerId = selected.id;
  state.history.unshift({ name: selected.name, number: ++state.sequence, date: new Date().toISOString() });
  save();
  spinning = false;
  renderWheelState();
  renderHistory();
  byId("winner").textContent = selected.name;
  byId("result").showModal();
  celebrate();
}

byId("add-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (spinning) return;
  const input = byId("name");
  const name = input.value.trim();
  if (!name) {
    input.setCustomValidity("Ingresa un nombre.");
    input.reportValidity();
    return;
  }
  state.names.push({ id: state.nextId++, name });
  input.value = "";
  namesChanged();
  input.focus();
  byId("names").scrollTop = byId("names").scrollHeight;
});
byId("name").addEventListener("input", (event) => event.target.setCustomValidity(""));
byId("names").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-id]");
  if (!button || spinning) return;
  state.names = state.names.filter((entry) => entry.id !== Number(button.dataset.id));
  namesChanged();
  byId("name").focus();
});
byId("clear-names").addEventListener("click", () => {
  state.names = [];
  state.nextId = 0;
  namesChanged();
  byId("name").focus();
});
byId("shuffle").addEventListener("click", () => {
  for (let index = state.names.length - 1; index > 0; index--) {
    const other = randomIndex(index + 1);
    [state.names[index], state.names[other]] = [state.names[other], state.names[index]];
  }
  namesChanged();
});
byId("reset").addEventListener("click", () => {
  resetWheel();
  renderWheelState();
  byId("spin").focus();
});
byId("clear-history").addEventListener("click", () => {
  state.history = [];
  state.sequence = 0;
  save();
  renderHistory();
  updateControls();
});
byId("sound").addEventListener("click", () => {
  state.sound = !state.sound;
  prepareAudio();
  save();
  updateControls();
});
byId("spin").addEventListener("click", spin);
byId("close-result").addEventListener("click", () => byId("result").close());
byId("again").addEventListener("click", () => {
  byId("result").close();
  spin();
});
byId("result").addEventListener("close", () => {
  byId("confetti").replaceChildren();
  if (!spinning) byId("spin").focus();
});

renderHistory();
renderSecretLinks();
renderWheelState();

async function receiveParticipants() {
  try {
    if (spinning || assigning || byId("result").open) return;
    const response = await fetch(`/api/participants?after=${state.lastSubmission}`);
    if (!response.ok) throw new Error("No se pudo consultar la lista.");
    const submissions = await response.json();
    byId("connection").textContent = "";
    if (spinning || assigning || byId("result").open || !submissions.length) return;

    for (const submission of submissions) {
      state.names.push({ id: state.nextId++, name: submission.name });
      state.lastSubmission = submission.id;
    }
    namesChanged();
  } catch {
    byId("connection").textContent = "Sin conexión con el formulario. Reintentando…";
  } finally {
    setTimeout(receiveParticipants, 1800);
  }
}

if (location.pathname === "/admin") receiveParticipants();

let observedWidth = viewport.clientWidth;
new ResizeObserver(() => {
  if (viewport.clientWidth === observedWidth) return;
  observedWidth = viewport.clientWidth;
  drawWheel();
}).observe(viewport);
new ResizeObserver(() => {
  viewport.scrollLeft = Math.max(0, (viewport.scrollWidth - viewport.clientWidth) / 2);
}).observe(wheel);

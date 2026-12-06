"use strict";

const form = document.getElementById("join-form");
const nameInput = document.getElementById("participant-name");
const status = document.getElementById("join-status");
const submit = form.querySelector("button");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = nameInput.value.trim();
  if (!name) {
    status.textContent = "Ingresa tu nombre.";
    nameInput.focus();
    return;
  }

  submit.disabled = true;
  nameInput.readOnly = true;
  status.textContent = "Enviando…";
  try {
    const reply = await fetch("/api/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name })
    });
    const result = await reply.json();
    if (!reply.ok) {
      status.textContent = result.error;
      return;
    }
    form.reset();
    status.textContent = "Tu nombre se agregó al sorteo.";
  } catch {
    status.textContent = "No se pudo enviar tu nombre. Inténtalo de nuevo.";
  } finally {
    submit.disabled = false;
    nameInput.readOnly = false;
  }
});

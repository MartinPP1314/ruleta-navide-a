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
  const fields = Object.fromEntries(new FormData(form));
  for (const input of form.querySelectorAll("input")) input.readOnly = true;
  status.textContent = "Enviando…";
  try {
    const reply = await fetch("/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...fields, name })
    });
    const result = await reply.json();
    if (!reply.ok) {
      status.textContent = result.error;
      return;
    }
    form.reset();
    status.textContent = "Ya estás inscrito en el amigo secreto.";
  } catch {
    status.textContent = "No se pudo enviar tu nombre. Inténtalo de nuevo.";
  } finally {
    submit.disabled = false;
    for (const input of form.querySelectorAll("input")) input.readOnly = false;
  }
});

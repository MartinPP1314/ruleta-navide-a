"use strict";

const reveal = document.getElementById("reveal");
const status = document.getElementById("reveal-status");
const token = location.hash.slice(1);

reveal.addEventListener("click", async () => {
  reveal.disabled = true;
  status.textContent = "Buscando tu amigo secreto…";
  try {
    const response = await fetch("/api/reveal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token })
    });
    const result = await response.json();
    if (response.ok) {
      status.textContent = `Te tocó: ${result.recipient}`;
      reveal.hidden = true;
      return;
    }
    status.textContent = result.error;
  } catch {
    status.textContent = "No pudimos revelar el nombre. Inténtalo de nuevo.";
  } finally {
    reveal.disabled = false;
  }
});

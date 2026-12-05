(async function () {
  const statusEl = document.getElementById('status-text');
  if (!statusEl) return;

  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    statusEl.textContent = data.ok
      ? `Connected to ${data.service} — ready for implementation.`
      : 'Server responded with an unexpected payload.';
  } catch (err) {
    statusEl.textContent = `Health check failed: ${err instanceof Error ? err.message : String(err)}`;
  }
})();

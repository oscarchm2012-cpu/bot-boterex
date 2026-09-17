const lastUsedAt = new Map();

// Prosty cooldown w pamięci - chroni kosztowne (renderowanie obrazków) komendy
// przed masowym/przypadkowym spamem przez tę samą osobę.
function checkCooldown(key, cooldownMs) {
  const now = Date.now();
  const last = lastUsedAt.get(key);

  if (last && now - last < cooldownMs) {
    return { allowed: false, remainingMs: cooldownMs - (now - last) };
  }

  lastUsedAt.set(key, now);
  return { allowed: true, remainingMs: 0 };
}

module.exports = { checkCooldown };

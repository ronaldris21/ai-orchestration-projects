const k = Symbol.for("ai-setup.load-gate");
if (!globalThis[k]) {
  globalThis[k] = true;
  try { require("./core.cjs").run(require("path").dirname(__dirname)); } catch {}
}

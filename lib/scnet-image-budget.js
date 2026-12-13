/** DSH 0.3 / dsh-llm-pi-ai provider image budgets. */
export const REQUEST_IMAGE_BUDGETS = Object.freeze({
  // Aggregate encoded-byte budget shared by the default 20 retained images.
  maxRequestImageBytes: 20_971_520,
  requestImageBudgetCount: 20,
  requestImagePixelBudget: 4_194_304,
  // Per-image cap; the aggregate budget may impose a smaller effective target.
  requestImageMaxBytes: 1_048_576,
});

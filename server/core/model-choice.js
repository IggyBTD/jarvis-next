// The model picked in the app's model menu, kept over a restart (data/active-model.json); models.json names the one to start with.
import path from 'node:path';
import { readJson, writeJsonAtomic } from '../../shared/util.js';

export function createModelChoice({ dataDir, llm, modelId, log = () => {} }) {
  const file = path.join(dataDir, 'active-model.json');
  // Applied without a choice too: how a model thinks and is sampled stands in its profile, and without it a thinking model never thought.
  const c = readJson(file, null);
  const model = typeof c?.model === 'string' && c.model ? c.model : null;
  const context = Number.isFinite(c?.context) ? c.context : undefined; // a size picked in the menu
  llm.applyProfile(model ?? modelId, model ? { vision: typeof c.vision === 'boolean' ? c.vision : undefined, ...(context ? { context, picked: true } : {}) } : {});
  return {
    // now: the model as it is loaded, so a restart comes back to the same vision; the context follows from it (profiles.*.vision.context)
    save(key, now, context) { try { writeJsonAtomic(file, { model: key, vision: now?.vision?.available ? now.vision.on : undefined, context }); } catch (e) { log(`could not save the model choice: ${e.message}`); } },
  };
}

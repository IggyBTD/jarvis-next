// Computer use on the Mac is built and switched off: config/server/policy.json computerUse.mac turns it on, and only `true` does. actions.json
// names both systems, so this is asked wherever a Mac is offered or runs one of those actions (server/core/tool-router.js, agent/registry/mod.js).
export const MAC_OFF = 'computer use on the Mac is switched off';
export const switchedOff = (cfg, action, os) => os === 'darwin' && (action.category === 'computer' || action.name === 'desktop') && cfg.policy?.computerUse?.mac !== true;

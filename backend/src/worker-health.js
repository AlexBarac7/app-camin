export function createWorkerHealth(loops, clock = Date.now) {
  const passes = Object.fromEntries(loops.map(name => [name, clock()]));
  return {
    success(name) { if (Object.hasOwn(passes, name)) passes[name] = clock(); },
    healthy() { return Object.values(passes).every(time => clock() - time <= 60000); },
    snapshot() { return { ...passes }; },
  };
}

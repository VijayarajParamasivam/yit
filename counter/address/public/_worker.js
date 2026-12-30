// Gives the counter its public address, yit-counter.pages.dev, and passes everything on to ../worker.js.
export default { fetch: (request, env) => env.COUNTER.fetch(request) };

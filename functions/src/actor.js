// Who is making the current request ("Busayo", "Main login", "Gate"), so the activity feed can say who did what
// without passing it through every store call.
const { AsyncLocalStorage } = require('async_hooks');

const als = new AsyncLocalStorage();
const run = (by, fn) => als.run(by || '', fn);
const current = () => als.getStore() || '';

module.exports = { run, current };

// The browser's console line for a failed request ("Failed to load resource: 400") names neither the request nor the
// reason. This records both for every response with an error status, so a failed run says which request it was and,
// from the database emulator's reply, why it was refused.

const MAX = 300;
const BODY_WAIT_MS = 2000;

export function failedRequestLog() {
  const pending = [];
  return {
    watch(page, name) {
      page.on('response', (response) => {
        if (response.status() >= 400) {
          pending.push(describe(name, response));
        }
      });
    },
    report() {
      return Promise.all(pending);
    },
  };
}

async function describe(name, response) {
  const body = await Promise.race([
    response.text().catch(() => '(no body)'),
    new Promise((resolve) => setTimeout(() => resolve('(body not read in time)'), BODY_WAIT_MS)),
  ]);
  const reply = String(body).replace(/\s+/g, ' ').slice(0, MAX);
  return `${name}: ${response.status()} ${response.request().method()} ${response.url().slice(0, MAX)} | ${reply}`;
}

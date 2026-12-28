// End-to-end tests of the reader and the file search, in a real browser against the development server
// (the same engine and commands as the desktop program).  Run: npm run e2e   (after: npm run build)
import { defineConfig } from '@playwright/test';
import { makeLibrary } from './e2e/fixtures.mjs';

const PORT = 8791;
// one library for the server and for the tests (the workers get it through the environment)
if (!process.env.OK_E2E) process.env.OK_E2E = JSON.stringify(makeLibrary());
const lib = JSON.parse(process.env.OK_E2E);

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${PORT}`, channel: process.env.OK_E2E_CHANNEL || undefined, locale: 'he-IL', viewport: { width: 1400, height: 900 } },
  webServer: {
    command: `cargo run --release -p devserver -- "${lib.data}" ui/dist ${PORT}`,
    cwd: '..',
    // the chat with an AI asks a pretend service, which its test holds (ai-chat.spec.ts)
    env: { OK_GEMINI_URL: `http://127.0.0.1:${PORT + 1}` },
    url: `http://127.0.0.1:${PORT}/search.html`,
    timeout: 900_000,
    reuseExistingServer: false,
  },
});

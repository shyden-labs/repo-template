// Serves the stand-in project's one page on localhost for the browsers check, the way a project's preview server
// serves its build. Node's own http module: the stand-in installs nothing but Playwright.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const page = readFileSync(join(import.meta.dirname, 'index.html'));
createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(page);
}).listen(4173, '127.0.0.1');

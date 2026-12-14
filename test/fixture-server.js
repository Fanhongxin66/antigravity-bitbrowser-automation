import http from 'node:http';
import { generateTotp } from '../src/google-login.js';

const identifierHtml = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Sign in</title></head>
  <body>
    <main>
      <h1>Sign in</h1>
      <label>Email or phone <input name="identifier" type="email" autocomplete="username"></label>
      <button id="next" type="button">Next</button>
    </main>
    <script>
      document.querySelector('#next').addEventListener('click', () => {
        sessionStorage.setItem('fixtureEmail', document.querySelector('input').value);
        location.href = '/signin/password';
      });
    </script>
  </body>
</html>`;

const passwordHtml = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Enter your password</title></head>
  <body>
    <main>
      <h1>Welcome</h1>
      <label>Enter your password <input name="Passwd" type="password" autocomplete="current-password"></label>
      <button id="next" type="button">Next</button>
    </main>
    <script>
      document.querySelector('#next').addEventListener('click', () => {
        sessionStorage.setItem('fixturePassword', document.querySelector('input').value);
        location.href = '/signin/totp';
      });
    </script>
  </body>
</html>`;

const totpHtml = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>2-Step Verification</title></head>
  <body>
    <main>
      <h1>2-Step Verification</h1>
      <label>Enter verification code <input name="totpPin" inputmode="numeric" autocomplete="one-time-code"></label>
      <button id="next" type="button">Next</button>
      <p id="error" role="alert" hidden>Invalid credentials</p>
    </main>
    <script>
      document.querySelector('#next').addEventListener('click', async () => {
        const response = await fetch('/state/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            email: sessionStorage.getItem('fixtureEmail'),
            password: sessionStorage.getItem('fixturePassword'),
            totp: document.querySelector('input').value,
          }),
        });
        if (response.ok) {
          location.href = response.headers.get('x-next-page') || '/linkedapps?authenticated=1';
        } else {
          document.querySelector('#error').hidden = false;
        }
      });
    </script>
  </body>
</html>`;

const birthdayHtml = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Birthday</title></head>
  <body>
    <main>
      <h1>Add your birthday</h1>
      <label>Month
        <select aria-label="Month">
          <option value="1">January</option><option value="2">February</option>
          <option value="3">March</option><option value="4">April</option>
          <option value="5">May</option><option value="6">June</option>
          <option value="7">July</option><option value="8">August</option>
          <option value="9">September</option><option value="10">October</option>
          <option value="11">November</option><option value="12">December</option>
        </select>
      </label>
      <label>Day <input aria-label="Enter day of birth" placeholder="DD"></label>
      <label>Year <input aria-label="Enter year of birth" placeholder="YYYY"></label>
      <button id="save" type="button">Save</button>
      <div id="birthday-dialog" role="dialog" aria-label="Confirm birthday" hidden>
        <p>Is this birthday correct?</p>
        <button id="confirm-birthday" type="button">Confirm</button>
      </div>
    </main>
    <script>
      document.querySelector('#save').addEventListener('click', () => {
        document.querySelector('#birthday-dialog').hidden = false;
      });
      document.querySelector('#confirm-birthday').addEventListener('click', async () => {
        const response = await fetch('/state/birthday', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            month: document.querySelector('select').value,
            day: document.querySelector('[placeholder="DD"]').value,
            year: document.querySelector('[placeholder="YYYY"]').value,
          }),
        });
        if (response.ok) location.href = '/linkedapps?authenticated=1';
      });
    </script>
  </body>
</html>`;

const linkedAppsHtml = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Linked apps fixture</title></head>
  <body>
    <main>
      <h1>Third-party apps & services</h1>
      <section id="list-view">
        <button id="app-card" type="button">Antigravity</button>
      </section>
      <section id="summary-view" hidden>
        <h2>Antigravity</h2>
        <button id="see-details" type="button">See details</button>
      </section>
      <section id="details-view" hidden>
        <h2>Antigravity details</h2>
        <button id="remove-all" type="button">Remove all access</button>
      </section>
      <div id="confirm-dialog" role="dialog" aria-label="Confirm removal" hidden>
        <p>Remove all Antigravity access?</p>
        <button id="confirm-remove" type="button">Remove</button>
      </div>
      <p id="removal-status" role="status" hidden>Access removed</p>
    </main>
    <script>
      document.querySelector('#app-card').addEventListener('click', () => {
        document.querySelector('#list-view').hidden = true;
        document.querySelector('#summary-view').hidden = false;
      });
      document.querySelector('#see-details').addEventListener('click', () => {
        document.querySelector('#summary-view').hidden = true;
        document.querySelector('#details-view').hidden = false;
      });
      document.querySelector('#remove-all').addEventListener('click', () => {
        document.querySelector('#confirm-dialog').hidden = false;
      });
      document.querySelector('#confirm-remove').addEventListener('click', async () => {
        await fetch('/state/remove', { method: 'POST' });
        document.querySelector('#confirm-dialog').hidden = true;
        document.querySelector('#details-view').hidden = true;
        document.querySelector('#removal-status').hidden = false;
      });
    </script>
  </body>
</html>`;

const appealHtml = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Appeal fixture</title></head>
  <body>
    <main>
      <h1>Reactivate your access to Antigravity</h1>
      <label>
        <input id="agree" type="checkbox">
        I agree to the Antigravity Terms of Service and acknowledge the Google Privacy Policy.
      </label>
      <button id="submit" type="button" disabled>Submit Appeal</button>
      <p id="appeal-status" role="status" hidden>Appeal submitted</p>
    </main>
    <script>
      const checkbox = document.querySelector('#agree');
      const submit = document.querySelector('#submit');
      checkbox.addEventListener('change', () => { submit.disabled = !checkbox.checked; });
      submit.addEventListener('click', async () => {
        await fetch('/state/appeal', { method: 'POST' });
        submit.hidden = true;
        checkbox.disabled = true;
        document.querySelector('#appeal-status').hidden = false;
      });
    </script>
  </body>
</html>`;

export async function startFixtureServer(options = {}) {
  const state = { loggedIn: false, birthday: '', removed: false, appealed: false };
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (request.method === 'GET' && url.pathname === '/linkedapps') {
      if (options.requireLogin && !state.loggedIn && url.searchParams.get('authenticated') !== '1') {
        response.writeHead(302, { location: '/signin/identifier' }).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(linkedAppsHtml);
      return;
    }
    if (request.method === 'GET' && url.pathname === '/signin/identifier') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(identifierHtml);
      return;
    }
    if (request.method === 'GET' && url.pathname === '/signin/password') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(passwordHtml);
      return;
    }
    if (request.method === 'GET' && url.pathname === '/signin/totp') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(totpHtml);
      return;
    }
    if (request.method === 'GET' && url.pathname === '/birthday') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(birthdayHtml);
      return;
    }
    if (request.method === 'GET' && url.pathname === '/appeal') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(appealHtml);
      return;
    }
    if (request.method === 'POST' && url.pathname === '/state/remove') {
      state.removed = true;
      response.writeHead(204).end();
      return;
    }
    if (request.method === 'POST' && url.pathname === '/state/appeal') {
      state.appealed = true;
      response.writeHead(204).end();
      return;
    }
    if (request.method === 'POST' && url.pathname === '/state/login') {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk) => {
        body += chunk;
      });
      request.on('end', () => {
        let provided = {};
        try {
          provided = JSON.parse(body);
        } catch {
          response.writeHead(400).end();
          return;
        }
        const expected = options.expectedCredentials || {};
        const validTotp = [-30_000, 0, 30_000].some(
          (offset) => provided.totp === generateTotp(expected.totpSecret || '', Date.now() + offset),
        );
        const valid =
          provided.email === expected.email &&
          provided.password === expected.password &&
          validTotp;
        state.loggedIn = valid;
        const headers = valid && options.requireBirthday ? { 'x-next-page': '/birthday' } : {};
        response.writeHead(valid ? 204 : 401, headers).end();
      });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/state/birthday') {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk) => {
        body += chunk;
      });
      request.on('end', () => {
        let provided = {};
        try {
          provided = JSON.parse(body);
        } catch {
          response.writeHead(400).end();
          return;
        }
        const birthday = `${provided.year}-${String(provided.month).padStart(2, '0')}-${String(provided.day).padStart(2, '0')}`;
        const valid = birthday === options.expectedBirthday;
        if (valid) state.birthday = birthday;
        response.writeHead(valid ? 204 : 400).end();
      });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/state') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(state));
      return;
    }
    response.writeHead(404).end('Not found');
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    state,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

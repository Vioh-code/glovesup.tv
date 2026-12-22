const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { app, HOST } = require('../index');
const { pool } = require('../db');

let server;
let base;

before(async () => {
  server = app.listen(0, HOST);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://${HOST}:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

async function page(path) {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, html: await res.text() };
}

test('S-P8 register form has every field and posts to /register', async () => {
  const { status, html } = await page('/register');
  assert.equal(status, 200);
  assert.ok(html.includes('action="/register"'));
  for (const name of ['username', 'email', 'dob', 'password', 'password_confirm', 'terms', '_csrf']) {
    assert.ok(html.includes(`name="${name}"`), `field ${name}`);
  }
  assert.ok(html.includes('type="date"'));
  assert.ok(html.includes('Free to join. Verify your email'));
  assert.ok(!html.includes('Free to join. Free to join.'));
  assert.ok(html.includes('href="/terms"') && html.includes('href="/privacy"'));
});

test('S-P10 login form posts to /login and has no forgot-password link yet', async () => {
  const { status, html } = await page('/login');
  assert.equal(status, 200);
  assert.ok(html.includes('action="/login"'));
  for (const name of ['identifier', 'password', 'remember', '_csrf']) {
    assert.ok(html.includes(`name="${name}"`), `field ${name}`);
  }
  assert.ok(!/forgot/i.test(html), 'no dead forgot-password link');
});

// Text without tags or line breaks, so a check does not depend on the markup.
const textOf = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

test('S-P13, S-P15, S-P16 content pages render for visitors, with the contact details', async () => {
  for (const [path, heading] of [
    ['/terms', 'Terms of Service'], ['/privacy', 'Privacy Policy'],
    ['/rules', 'Rules and how it works'], ['/about', 'About GlovesUP'],
  ]) {
    const { status, html } = await page(path);
    assert.equal(status, 200, path);
    assert.ok(html.includes(`<h1>${heading}</h1>`), path);
    assert.ok(html.includes('href="mailto:iamvioh@gmail.com"') && html.includes('Discord: vioh'), `contact on ${path}`);
    assert.ok(!html.includes('coming soon'), path);
  }
});

test('S-P15 rules: 7-day video and report rules, the warning, a link to conduct, no unbuilt features', async () => {
  const { html } = await page('/rules');
  const text = textOf(html);
  assert.ok(text.includes('Keep your video viewable until 7 days after the result.'));
  assert.ok(text.includes('Report the problem within 7 days of the result.'));
  assert.ok(text.includes('Flashing lights warning'));
  assert.ok(html.includes('href="/terms#conduct"'));
  assert.ok(!/popular vote|3v3|team/i.test(text));
});

test('S-P13 deletion, appeals and backups read as decided', async () => {
  const terms = await page('/terms');
  assert.ok(terms.html.includes('id="conduct"'), 'the Rules page links here');
  assert.ok(textOf(terms.html).includes('You can appeal by email or Discord. Our decision after review is final.'));
  const privacy = await page('/privacy');
  assert.ok(textOf(privacy.html).includes('We delete your email, password hash, login sessions and age confirmation'));
  for (const { html } of [terms, privacy]) {
    const text = textOf(html);
    assert.ok(text.includes('We remove the links, titles and thumbnails of your videos, including any judge review videos.'));
    assert.ok(text.includes('Backups are deleted after 30 days'));
  }
});

test('every in-page link on the content pages has its target', async () => {
  const pages = {};
  for (const path of ['/terms', '/privacy', '/rules', '/about']) pages[path] = (await page(path)).html;
  for (const [path, html] of Object.entries(pages)) {
    for (const [, target, id] of html.matchAll(/href="(\/[a-z]+)?#([a-z-]+)"/g)) {
      assert.ok(pages[target || path].includes(`id="${id}"`), `${path} links to ${target || path}#${id}`);
    }
  }
});

// The nav and footer as rendered for a visitor, a member and a judge.
const render = (currentUser) => new Promise((resolve, reject) => {
  app.render('about', { currentUser, csrfToken: 't' }, (err, html) => (err ? reject(err) : resolve(html)));
});

test('nav has no links to screens that are not built; the footer links the content pages', async () => {
  const links = (html, tag) => [...new RegExp(`<${tag} class="site-(?:nav|footer)"[\\s\\S]*?</${tag}>`).exec(html)[0]
    .matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  const nav = {
    visitor: links(await render(undefined), 'nav'),
    member: links(await render({ username: 'a', isJudge: false }), 'nav'),
    judge: links(await render({ username: 'a', isJudge: true }), 'nav'),
  };
  assert.deepEqual(nav, {
    visitor: ['/leaderboards'],
    member: ['/dashboard', '/my-battles', '/leaderboards'],
    judge: ['/dashboard', '/my-battles', '/judging', '/leaderboards'],
  });
  for (const user of [undefined, { username: 'a', isJudge: false }]) {
    assert.deepEqual(links(await render(user), 'footer'), ['/rules', '/about', '/terms', '/privacy']);
  }
});

test('visitor nav shows Log in and Register, not Log out', async () => {
  const { html } = await page('/login');
  assert.ok(html.includes('href="/register"'));
  assert.ok(!html.includes('action="/logout"'));
});

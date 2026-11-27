import { expect, test } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newPerson, otpFor, PASSWORD, PEOPLE, selectByText, signIn } from './helpers';

// Journeys share one seeded database and run in order (workers: 1).

test('sign-up with a roster email → code by email → onboarding → student home', async ({
  browser,
}) => {
  // A roster student without an account (the seed leaves the last three rolls of each section unclaimed).
  const email = 'rahulbutola.230111158@gehu.ac.in';
  const { page, context } = await newPerson(browser);
  const since = new Date();
  await page.goto('/signup');
  await page.getByLabel('Full name').fill('Rahul Butola');
  await page.getByLabel('University email').fill(email);
  await expect(page.getByText('enrollment ID read: 230111158')).toBeVisible();
  await page.getByRole('textbox', { name: /^Password/ }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Send OTP to my email' }).click();
  await expect(page.getByRole('heading', { name: 'Check your inbox.' })).toBeVisible();

  const code = await otpFor(email, since);
  for (const [i, d] of [...code].entries()) await page.getByLabel(`Digit ${i + 1}`).fill(d);
  await page.getByRole('button', { name: 'Verify & create account' }).click();
  await expect(page.getByRole('heading', { name: /You are in, Rahul/ })).toBeVisible();
  await expect(page.getByText('B.Tech · 2023 · B')).toBeVisible();

  await page.getByRole('link', { name: 'Go to sign in' }).click();
  await signIn(page, email);
  await expect(page).toHaveURL(/\/onboarding/);
  await page.getByRole('button', { name: 'Yes, this is me' }).click();
  await page.getByRole('button', { name: 'Allow alerts & finish' }).click();
  await expect(page).toHaveURL(/\/home/);
  await context.close();
});

test('roll call: teacher marks one student absent → review → finalize → CSV; the student sees why', async ({
  browser,
}) => {
  const teacher = await newPerson(browser);
  const student = await newPerson(browser);

  await signIn(teacher.page, PEOPLE.meera);
  await teacher.page.goto('/faculty/attendance/new');
  await selectByText(teacher.page, 'Section', 'Section B');
  await selectByText(teacher.page, 'Subject', 'DBMS');
  // Everyone starts Present; the teacher taps who is absent.
  const piyush = teacher.page.getByRole('radiogroup', { name: 'Mark for Piyush Naula' });
  await expect(piyush.getByRole('radio', { name: 'P' })).toHaveAttribute('aria-checked', 'true');
  await piyush.getByRole('radio', { name: 'A' }).click();
  await teacher.page.getByRole('button', { name: 'Save & review' }).click();
  await expect(teacher.page).toHaveURL(/\/faculty\/attendance\/[\w-]+\/review$/);
  await expect(teacher.page.getByText('Marked absent in roll call')).toBeVisible();

  await teacher.page.getByRole('button', { name: 'Finalize & lock' }).click();
  await teacher.page.getByRole('dialog').getByRole('button', { name: 'Finalize & lock' }).click();
  await expect(teacher.page.getByText('final · locked')).toBeVisible();

  const [download] = await Promise.all([
    teacher.page.waitForEvent('download'),
    teacher.page.getByRole('button', { name: 'Download CSV' }).click(),
  ]);
  const csv = readFileSync((await download.path())!, 'utf8');
  expect(csv).toMatch(/enrollment_id/);
  expect(csv.split(/\r?\n/).find((l) => l.includes('230111547'))).toMatch(/ABSENT/);
  // Everyone else stayed Present.
  expect(csv.split(/\r?\n/).filter((l) => /,PRESENT,/.test(l)).length).toBeGreaterThan(40);

  await signIn(student.page, PEOPLE.piyush);
  await student.page.goto('/attendance/me');
  await expect(student.page.getByText('Marked absent by your teacher in roll call').first()).toBeVisible();
  await teacher.context.close();
  await student.context.close();
});

test('CSV import: template → mark one absent → upload → preview → save & finalize', async ({ browser }) => {
  const teacher = await newPerson(browser);
  await signIn(teacher.page, PEOPLE.meera);
  await teacher.page.goto('/faculty/attendance/new?mode=csv');
  await selectByText(teacher.page, 'Section', 'Section A');
  await selectByText(teacher.page, 'Subject', 'DBMS');

  const [tpl] = await Promise.all([
    teacher.page.waitForEvent('download'),
    teacher.page.getByRole('button', { name: 'Download template' }).click(),
  ]);
  const lines = readFileSync((await tpl.path())!, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  expect(lines[0]).toBe('enrollment_id,name,status,note');
  const roster = lines.length - 1;
  lines[1] = lines[1]!.replace(/,P,$/, ',A,');
  const file = join(tmpdir(), `nextwave-e2e-${Date.now()}.csv`);
  writeFileSync(file, lines.join('\n'));

  await teacher.page.locator('input[type="file"]').setInputFiles(file);
  await expect(teacher.page.getByText(`${roster} of ${roster} students matched`)).toBeVisible();
  await teacher.page.getByRole('button', { name: 'Save & finalize' }).click();
  await expect(teacher.page.getByText('final · locked')).toBeVisible();
  await expect(teacher.page.getByText('CSV import', { exact: true })).toBeVisible();
  await teacher.context.close();
});

test('chat: a message sent by a student appears live for the teacher', async ({ browser }) => {
  const student = await newPerson(browser);
  const teacher = await newPerson(browser);
  const text = `e2e hello ${Date.now()}`;
  for (const [p, email] of [
    [student.page, PEOPLE.piyush],
    [teacher.page, PEOPLE.meera],
  ] as const) {
    await signIn(p, email);
    await p.goto('/chat');
    await p
      .getByRole('link', { name: /B\.Tech 2023 · Sec B/ })
      .first()
      .click();
    await expect(p.getByLabel('Message', { exact: true })).toBeVisible();
  }
  await student.page.getByLabel('Message', { exact: true }).fill(text);
  await student.page.getByRole('button', { name: 'Send' }).click();
  await expect(student.page.getByLabel(new RegExp(`^You: ${text}`))).toBeVisible();
  await expect(teacher.page.getByLabel(new RegExp(`^Piyush Naula: ${text}`))).toBeVisible();
  await student.context.close();
  await teacher.context.close();
});

test('announcement: teacher posts a must-acknowledge notice → student acknowledges it', async ({
  browser,
}) => {
  const teacher = await newPerson(browser);
  const student = await newPerson(browser);
  const title = `Lab moved to Room 204 · ${Date.now()}`;

  await signIn(teacher.page, PEOPLE.meera);
  await teacher.page.goto('/announcements/new');
  await teacher.page.getByLabel('2023 · Section B').check();
  await teacher.page.getByLabel('Title').fill(title);
  await teacher.page
    .getByLabel('Message')
    .fill('Bring your lab record. This replaces Friday’s slot.');
  await teacher.page.getByLabel(/Students must acknowledge/).check();
  await teacher.page.getByRole('button', { name: 'Post announcement' }).click();
  await expect(teacher.page).toHaveURL(/\/announcements\/[\w-]+\/stats/);

  await signIn(student.page, PEOPLE.piyush);
  await student.page.goto('/announcements');
  const card = student.page
    .locator('article')
    .filter({ has: student.page.getByRole('heading', { name: title }) });
  await expect(card.getByText('must acknowledge')).toBeVisible();
  await card.getByRole('button', { name: 'I have read this' }).click();
  await expect(card.getByText(/✓ acknowledged/)).toBeVisible();
  await teacher.context.close();
  await student.context.close();
});

test('canvas: a student cannot move the teacher’s shape — it snaps back with an explanation', async ({
  browser,
}) => {
  const teacher = await newPerson(browser);
  const student = await newPerson(browser);

  await signIn(teacher.page, PEOPLE.meera);
  await teacher.page.goto('/faculty/meetings');
  await teacher.page.getByLabel('Title').fill('DBMS · Canvas e2e');
  await selectByText(teacher.page, 'Section', /2023 · (Section )?B/);
  await teacher.page.getByRole('button', { name: 'Create and start' }).click();
  await expect(teacher.page).toHaveURL(/\/meetings\/[\w-]+\/room/);
  const meetingUrl = teacher.page.url().replace(/\/room$/, '');
  await teacher.page.getByRole('button', { name: 'Open canvas' }).click();
  await expect(teacher.page.getByRole('toolbar', { name: 'Drawing tools' })).toBeVisible();

  // Teacher draws a rectangle at a fixed spot of the board (scene starts at 0,0, zoom 1), right of
  // the style panel Excalidraw opens next to the tool rail.
  const tCanvas = teacher.page.locator('.excalidraw__canvas.interactive');
  await expect(tCanvas).toBeVisible();
  await expect(teacher.page.getByText(/seq 0 · synced/)).toBeVisible();
  const tBoard = (await tCanvas.boundingBox())!;
  await teacher.page.getByRole('button', { name: 'Rectangle' }).click();
  await teacher.page.mouse.move(tBoard.x + 450, tBoard.y + 250);
  await teacher.page.mouse.down();
  await teacher.page.mouse.move(tBoard.x + 620, tBoard.y + 380, { steps: 8 });
  await teacher.page.mouse.up();
  await teacher.page.keyboard.press('Escape');
  // Accepted by the server: the board sequence moves past 0.
  await expect(teacher.page.getByText(/seq [1-9]\d* · synced/)).toBeVisible();

  await signIn(student.page, PEOPLE.piyush);
  await student.page.goto(`${new URL(meetingUrl).pathname}/canvas`);
  await expect(student.page.getByRole('toolbar', { name: 'Drawing tools' })).toBeVisible();
  // The teacher's rectangle arrives with the board (scrolled to fit, so not at the teacher's screen
  // spot): select everything and nudge it with the arrow keys — a real edit of someone else's shape.
  const sCanvas = student.page.locator('.excalidraw__canvas.interactive');
  await expect(sCanvas).toBeVisible();
  await student.page.waitForTimeout(1000);
  const sBoard = (await sCanvas.boundingBox())!;
  await student.page.getByRole('button', { name: 'Select' }).click();
  await student.page.mouse.click(sBoard.x + sBoard.width - 60, sBoard.y + sBoard.height - 120);
  await student.page.keyboard.press('Control+A');
  for (let i = 0; i < 5; i++) await student.page.keyboard.press('ArrowRight');
  await expect(
    student.page
      .getByRole('status')
      .filter({ hasText: /Meera’s box\. Only the owner or host can change it\./ }),
  ).toBeVisible();
  await teacher.context.close();
  await student.context.close();
});

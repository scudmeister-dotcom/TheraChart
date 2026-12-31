/* Home on a phone opens on the next patient, then the rest of the day.

   The clock is set, not read: who is next depends on the time. Visits are booked
   in the evening, clear of the seeded ones, and cancelled afterwards. */

const { test, expect } = require("@playwright/test");
const { signIn, waitForSync } = require("./helpers.js");

const PHONE = { width: 375, height: 812 };
const GRACE = "grace@therachart.demo"; // a PT who also runs the schedule
const ANA = "ana@therachart.demo";     // front desk
const at = (h, m = 0) => { const d = new Date(); d.setHours(h, m, 0, 0); return d; };
const card = (page) => page.locator("#today .nx");
const rows = (page) => page.locator("#today .td-row");

// book visits today ("19:00", or a day ahead with `days`); returns [{ appt, patient }]
const book = async (page, visits) => {
  const made = await page.evaluate((list) => {
    const S = window.TheraStore, u = S.currentUser();
    const out = list.map(({ name, time, days = 0, therapist, precautions, note }) => {
      const p = S.addPatient({ firstName: "Test", lastName: name, dob: "1980-01-01", phone: "+63 917 000 0000", precautions }, u.id);
      const d = new Date(); d.setDate(d.getDate() + days);
      const [h, m] = time.split(":"); d.setHours(h, m, 0, 0);
      const r = S.bookAppointment({ patientId: p.id, therapistId: therapist || u.id, start: d.toISOString(), note }, u);
      if (r.appt) r.appt.minutes = 45; // whatever slot length another test left the clinic on
      return { appt: r.appt && r.appt.id, patient: p.id, error: r.error };
    });
    window.TheraRender();
    return out;
  }, visits);
  for (const m of made) expect(m.error).toBeFalsy();
  return made;
};
const clearDay = (page) => page.evaluate(() => {
  const S = window.TheraStore, u = S.currentUser();
  if (u) S.appointments().filter((a) => S.patientName(S.getPatient(a.patientId)).includes("Test")).forEach((a) => S.cancelAppointment(a.id, u));
});
// time passes with the phone lying there
const later = async (page, h, m) => {
  await page.clock.setFixedTime(at(h, m));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
};

test.describe("Home on a phone", () => {
  test.use({ viewport: PHONE });
  test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(at(18, 35)); });
  test.afterEach(async ({ page }) => { await clearDay(page).catch(() => {}); await waitForSync(page).catch(() => {}); });

  test("the next patient leads, and changes as the evening goes on", async ({ page }) => {
    await signIn(page, GRACE);
    await book(page, [{ name: "First", time: "19:00", note: "Visit 2" }, { name: "Second", time: "20:00" }]);
    await expect(card(page)).toContainText("Next patient in 25 min");
    await expect(card(page).getByRole("heading")).toHaveText("First, Test");
    await expect(card(page)).toContainText(/7:00\sPM · 45 min · \d+ y · Visit 2/);
    // seen without scrolling, clear of the tab bar
    const go = await card(page).locator(".btn.primary").boundingBox();
    expect(go.y + go.height).toBeLessThan((await page.locator(".tabbar").boundingBox()).y);

    await later(page, 18, 40);
    await expect(card(page)).toContainText("in 20 min");
    await later(page, 19, 10);
    await expect(card(page)).toContainText(/Now until 7:45\sPM/);
    await expect(card(page).getByRole("heading")).toHaveText("First, Test");
    await later(page, 19, 46); // the slot is over: whoever is next leads
    await expect(card(page).getByRole("heading")).toHaveText("Second, Test");
    await expect(rows(page).first()).toContainText("No note yet");
    await later(page, 21, 0);  // nobody left to see: what is left is the writing
    await expect(card(page)).toContainText("No more visits today");
    await expect(card(page).getByRole("heading")).toHaveText("First, Test");
    await expect(card(page).locator(".btn.primary")).toHaveText("Start evaluation");
  });

  test("what to know first: precautions, or that none are recorded", async ({ page }) => {
    await signIn(page, GRACE);
    await book(page, [{ name: "Careful", time: "19:00", precautions: "Fall risk. No spinal rotation." }, { name: "Plain", time: "20:00" }]);
    await expect(card(page)).toContainText("Precautions Fall risk. No spinal rotation.");
    await later(page, 19, 50);
    await expect(card(page)).toContainText("No precautions recorded");
  });

  test("the plan from last time shows before the visit, and that its note is unsigned", async ({ page }) => {
    await signIn(page, GRACE);
    const [{ patient }] = await book(page, [{ name: "Planned", time: "19:00" }]);
    await page.evaluate((pid) => {
      const S = window.TheraStore, u = S.currentUser();
      const { doc } = S.createDoc(pid, "daily", u);
      S.updateDocData(doc.id, { summary: "Quad sets", plan: "Progress to step-ups" }, u);
      doc.createdAt = new Date(Date.now() - 3 * 86400000).toISOString();
      window.TheraRender();
    }, patient);
    await expect(card(page)).toContainText(/Plan, \w+ \d+ Progress to step-ups/);
    await expect(card(page)).toContainText(/Visit 1 from \w+ \d+ not signed yet/);
    await expect(card(page).locator(".btn.primary")).toHaveText("Start daily note");
  });

  test("one tap starts the note, a double tap starts one note, and signing it brings up the next patient", async ({ page }) => {
    await signIn(page, GRACE);
    const [{ patient }] = await book(page, [{ name: "First", time: "19:00" }, { name: "Second", time: "20:00" }]);
    await card(page).locator(".btn.primary").evaluate((b) => { b.click(); b.click(); });
    await expect(page).toHaveURL(/#\/doc\//);
    await expect(page.locator("#stepBar .step-label")).toHaveText("Findings");
    const docs = () => page.evaluate((p) => window.TheraStore.docsFor(p).length, patient);
    expect(await docs()).toBe(1);

    // left untouched, it is as if it was never started
    await page.goBack();
    await expect(card(page).locator(".btn.primary")).toHaveText("Start evaluation");
    expect(await docs()).toBe(0);

    await card(page).locator(".btn.primary").click();
    await expect(page).toHaveURL(/#\/doc\//);
    const id = (await page.evaluate(() => location.hash)).split("/").pop();
    await page.evaluate((d) => window.TheraStore.updateDocData(d, { subjective: "Sore" }, window.TheraStore.currentUser()), id);
    await page.evaluate(() => { location.hash = "#/dashboard"; });
    await expect(card(page).locator(".btn.primary")).toHaveText("Continue note");
    await page.evaluate((d) => { const S = window.TheraStore, u = S.currentUser(); S.signDoc(d, u, S.signatureName(u.name), ""); window.TheraRender(); }, id);
    await expect(card(page).getByRole("heading")).toHaveText("Second, Test");
    await expect(rows(page).first()).toContainText("Signed");
  });

  test("a no-show gives way to the next patient and owes no note", async ({ page }) => {
    await signIn(page, GRACE);
    const [{ appt }] = await book(page, [{ name: "Missing", time: "19:00" }, { name: "Second", time: "20:00" }]);
    await page.evaluate((id) => { const S = window.TheraStore; S.setAppointmentStatus(id, "no-show", S.currentUser()); window.TheraRender(); }, appt);
    await expect(card(page).getByRole("heading")).toHaveText("Second, Test");
    await expect(rows(page).first()).toContainText("No-show");
    await page.evaluate(() => { const S = window.TheraStore; S.appointments().filter((a) => a.status === "booked" && a.therapistId === S.currentUser().id).forEach((a) => S.setAppointmentStatus(a.id, "no-show", S.currentUser())); window.TheraRender(); });
    await later(page, 21, 0);
    await expect(card(page).getByRole("heading")).toHaveText("Done for today");
  });

  test("an empty day says when the next visit is", async ({ page }) => {
    await signIn(page, GRACE);
    await expect(card(page).getByRole("heading")).toHaveText("No visits today");
    await book(page, [{ name: "Ahead", time: "19:00", days: 1 }]);
    await expect(card(page)).toContainText(/Next visit: tomorrow at 7:00\sPM, Ahead, Test/);
    await card(page).getByRole("link", { name: "Open calendar" }).click();
    await expect(page).toHaveURL(/#\/calendar$/);
  });

  test("a long day shows from the next visit on, and all of it on request", async ({ page }) => {
    await page.clock.setFixedTime(at(14, 0));
    await signIn(page, GRACE);
    await book(page, Array.from({ length: 9 }, (_, i) => ({ name: `P${i}`, time: `${13 + i}:00` })));
    await expect(rows(page)).toHaveCount(6);
    await expect(rows(page).first()).toContainText("P1, Test");
    await page.getByRole("button", { name: "Show all 9" }).click();
    await expect(rows(page)).toHaveCount(9);
    await expect(page.locator("#today .td-row.here")).toContainText("P1, Test");
    await page.getByRole("button", { name: "Show fewer" }).click();
    await expect(rows(page)).toHaveCount(6);
  });

  test("a row opens the note, or the chart where one can be started", async ({ page }) => {
    await signIn(page, GRACE);
    const made = await book(page, [{ name: "First", time: "19:00" }, { name: "Second", time: "20:00" }]);
    await rows(page).nth(1).click();
    await expect(page).toHaveURL(new RegExp(`#/patient/${made[1].patient}$`));
    await expect(page.locator('[data-newdoc-type="daily"]')).toBeVisible();
  });

  test("a colleague's visit is not written up by one tap", async ({ page }) => {
    await signIn(page, GRACE);
    await book(page, [{ name: "Theirs", time: "19:00", therapist: "u-jose" }]);
    await page.locator('.dash-scope [data-scope="clinic"]').click();
    await expect(card(page)).toContainText("Theirs, Test");
    await expect(card(page)).toContainText(/Jose/);
    await expect(card(page).locator("[data-tstart]")).toHaveCount(0);
    await expect(card(page).getByRole("link", { name: "Open chart" })).toBeVisible();
  });

  test("the front desk checks people in: once per tap, with Undo", async ({ page }) => {
    await signIn(page, ANA);
    const [a, b] = await book(page, [{ name: "First", time: "19:00", therapist: "u-jose" }, { name: "Second", time: "19:10", therapist: "u-grace" }]);
    const status = (id) => page.evaluate((x) => window.TheraStore.appointments().find((y) => y.id === x).status, id);
    await expect(card(page).getByRole("heading")).toHaveText("First, Test");
    // both taps of a double tap: the second lands where the next patient's button now is
    await page.evaluate(() => { for (let i = 0; i < 2; i++) document.querySelector("[data-tcheckin]").click(); });
    await expect(card(page).getByRole("heading")).toHaveText("Second, Test");
    expect([await status(a.appt), await status(b.appt)]).toEqual(["arrived", "booked"]);

    await page.locator(".toast-act", { hasText: "Undo" }).click();
    await expect(card(page).getByRole("heading")).toHaveText("First, Test");
    expect(await status(a.appt)).toBe("booked");

    await later(page, 19, 12);
    await expect(card(page)).toContainText(/Expected at 7:00\sPM, not here yet/);
    await rows(page).filter({ hasText: "First, Test" }).click(); // the visit itself, to mark a no-show
    await page.locator('#modalRoot [data-appt-st="no-show"]').click();
    await expect(card(page).getByRole("heading")).toHaveText("Second, Test");
  });

  test("the queue below has no second list of today's visits", async ({ page }) => {
    await signIn(page, GRACE);
    await expect(page.locator("#today")).toBeVisible();
    await expect(page.locator("#q-today")).toHaveCount(0);
    await expect(page.locator('[data-qjump="today"]')).toHaveCount(0);
    await expect(page.locator("#q-drafts h2")).toContainText("1 · ");
    await expect(page.locator("#q-follow h2")).toContainText("2 · ");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });

  test("on the smallest phone nothing is cut and buttons stay tappable", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await signIn(page, GRACE);
    await book(page, [{ name: "Bartholomew-Villanueva Santos", time: "19:00", precautions: "Fall risk" }, { name: "Second", time: "20:00" }]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    for (const b of await page.locator("#today a, #today button").all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(44);
  });
});

test.describe("early morning in Manila", () => {
  test.use({ viewport: PHONE, timezoneId: "Asia/Manila" });
  test("a note written before 8 AM counts as today's", async ({ page }) => {
    // 7:30 AM there is still yesterday in UTC
    await page.clock.setFixedTime(new Date(`${new Date().getFullYear()}-06-15T07:30:00+08:00`));
    await signIn(page, GRACE);
    const [{ patient }] = await book(page, [{ name: "Early", time: "07:15" }]);
    await expect(card(page).locator(".btn.primary")).toHaveText("Start evaluation");
    await page.evaluate((p) => { const S = window.TheraStore; const { doc } = S.createDoc(p, "eval", S.currentUser()); S.updateDocData(doc.id, { subjective: "Sore" }, S.currentUser()); window.TheraRender(); }, patient);
    await expect(card(page).locator(".btn.primary")).toHaveText("Continue note");
    await clearDay(page); await waitForSync(page).catch(() => {});
  });
});

test("the desktop dashboard is as it was; made narrow, it becomes the phone's Home", async ({ page }) => {
  await signIn(page, GRACE);
  await expect(page.locator("#today")).toHaveCount(0);
  await expect(page.locator("#q-today")).toBeVisible();
  await expect(page.locator(".stat-tile")).toHaveCount(4);
  await page.setViewportSize(PHONE);
  await expect(page.locator("#today")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator("#q-today")).toBeVisible();
  await expect(page.locator("#today")).toHaveCount(0);
});

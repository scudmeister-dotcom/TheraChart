/* Regressions found reviewing PR #21. Each test drives the real app through the
   situation that used to go wrong. */

const { test, expect } = require("@playwright/test");
const { signIn, waitForSync } = require("./helpers");

/** A fresh daily note for a new patient, with an earlier visit behind it. */
async function noteWithHistory(page) {
  const ids = await page.evaluate(() => {
    const S = window.TheraStore, u = S.currentUser();
    const p = S.addPatient({ firstName: "Rev", lastName: `Case${Date.now()}`, dob: "1980-01-01", phone: "+63 917 000 0000" }, u.id);
    const old = S.createDoc(p.id, "daily", u).doc;
    old.createdAt = "2026-01-05T02:00:00.000Z";
    S.updateDocData(old.id, { summary: "Earlier summary", plan: "Earlier plan", hep: [{ id: "h1", name: "Quad sets" }] }, u);
    const now = S.createDoc(p.id, "daily", u).doc;
    S.updateDocData(now.id, { summary: "Typed today" }, u);
    return { pid: p.id, doc: now.id };
  });
  await page.goto(`/#/doc/${ids.doc}`);
  await expect(page.locator(".doc-page")).toBeVisible();
  return ids;
}

test.describe("PR #21 review fixes", () => {
  test("an edit made while a save is in flight is still sent", async ({ page }) => {
    await signIn(page, "maria@therachart.demo");
    const { doc } = await noteWithHistory(page);
    await waitForSync(page);
    let puts = 0, release;
    const held = new Promise((r) => { release = r; });
    await page.route("**/api/state", async (route) => {
      if (route.request().method() === "PUT" && ++puts === 1) await held;
      await route.continue();
    });
    const type = (plan) => page.evaluate(([id, v]) => window.TheraStore.updateDocData(id, { plan: v }, window.TheraStore.currentUser()), [doc, plan]);
    await type("first");
    await expect.poll(() => puts).toBe(1);
    await type("second");
    await page.waitForTimeout(900); // its own save timer fires and is refused
    release();
    await waitForSync(page);
    const saved = await page.evaluate(async (id) => {
      const r = await fetch("/api/state", { headers: { authorization: `Bearer ${window.TheraSync.token}` } });
      return (await r.json()).state.documents.find((d) => d.id === id).data.plan;
    }, doc);
    expect(saved).toBe("second");
  });

  test("the screen lock survives a reload and explains itself when it can't check a password", async ({ page, context }) => {
    await signIn(page, "maria@therachart.demo");
    await waitForSync(page);
    await page.goto("/#/profile");
    await page.locator("#lockNowBtn").click();
    await expect(page.locator(".idle-lock")).toBeVisible();
    await page.reload();
    await expect(page.locator(".idle-lock")).toBeVisible();
    // nothing behind it can be reached
    expect(await page.evaluate(() => document.getElementById("app").inert)).toBe(true);
    await page.locator("#idleUnlockBtn").click();
    await expect(page.locator(".idle-lock")).toHaveCount(0);
    expect(await page.evaluate(() => document.getElementById("app").inert)).toBe(false);
    await page.reload();
    await expect(page.locator("#lockNowBtn")).toBeVisible();
    await expect(page.locator(".idle-lock")).toHaveCount(0);

    // an account with a password, checked with the server away, then expired
    const lockAs = (patch) => page.evaluate((o) => {
      const S = window.TheraStore, u = S.currentUser();
      S.SEEDED_DEMO_USER_IDS.splice(0); // stand in for a real clinic account
      Object.assign(u, o);
      document.getElementById("lockNowBtn").click();
    }, patch);
    await context.setOffline(true);
    await lockAs({ hasPassword: true });
    await page.locator("#idleLockPw").fill("the right password");
    await page.locator("#idleUnlockBtn").click();
    await expect(page.locator("#idleLockErr")).toContainText("can't reach the clinic server");
    await expect(page.locator("#idleLockErr")).not.toContainText("Incorrect");
    await context.setOffline(false);
    await expect.poll(() => page.evaluate(() => window.TheraSync.mode), { timeout: 15_000 }).toBe("server");
    await page.route("**/api/verify-password", (r) => r.fulfill({ status: 401, contentType: "application/json", body: "{}" }));
    await page.locator("#idleUnlockBtn").click();
    await expect(page.locator("#idleLockErr")).toContainText("session has expired");
    await page.locator("#idleSignOutBtn").click();
    await expect(page.locator(".idle-lock")).toHaveCount(0);
    await expect(page.locator("#logoutBtn")).toHaveCount(0);
  });

  test("a Google account can't resume a locked screen with one click", async ({ page }) => {
    await signIn(page, "maria@therachart.demo");
    await page.goto("/#/profile");
    await expect(page.locator("#lockNowBtn")).toBeVisible();
    await page.evaluate(() => {
      const S = window.TheraStore;
      S.SEEDED_DEMO_USER_IDS.splice(0);
      Object.assign(S.currentUser(), { authProvider: "google", hasPassword: false });
      window.TheraSync.googleClientId = ""; // not loaded yet
      window.TheraSync.verifyGoogle = async () => ({ ok: true });
      window.google = { accounts: { id: {
        initialize: (o) => { window.gCallback = o.callback; },
        renderButton: (el) => { el.textContent = "Google button"; },
      } } };
      document.getElementById("lockNowBtn").click();
    });
    await page.locator("#idleUnlockBtn").click();
    await expect(page.locator(".idle-lock")).toBeVisible();
    await expect(page.locator("#idleLockErr")).toContainText("Couldn't load Google");
    await page.evaluate(() => { window.TheraSync.googleClientId = "test-client"; });
    await page.locator("#idleUnlockBtn").click(); // and it can be tried again
    await expect(page.locator("#idleGoogle")).toContainText("Google button");
    await page.evaluate(() => window.gCallback({ credential: "x" }));
    await expect(page.locator(".idle-lock")).toHaveCount(0);
  });

  test("another device's changes redrawing the screen don't postpone the auto-lock", async ({ page }) => {
    await signIn(page, "maria@therachart.demo");
    await waitForSync(page);
    await page.clock.install();
    await page.goto("/#/profile");
    await page.locator("#idleLockSel").selectOption("5");
    await page.clock.runFor(4 * 60_000);
    await page.evaluate(() => window.TheraRender());
    await expect(page.locator(".idle-lock")).toHaveCount(0);
    await page.clock.runFor(2 * 60_000);
    await expect(page.locator(".idle-lock")).toBeVisible();
  });

  test("Copy from last visit adds to today's note and never replaces it", async ({ page }) => {
    await signIn(page, "maria@therachart.demo");
    const { doc } = await noteWithHistory(page);
    const data = () => page.evaluate((id) => window.TheraStore.getDoc(id).data, doc);
    await page.locator("#carryForwardBtn").click();
    await expect(page.locator("[data-carry='summary']")).not.toBeChecked();
    await expect(page.locator("[data-carry='plan']")).toBeChecked();
    await page.locator("#cfApply").click();
    let d = await data();
    expect(d.summary).toBe("Typed today");
    expect(d.plan).toBe("Earlier plan");
    expect(d.hep).toHaveLength(1);

    await page.locator("#carryForwardBtn").click();
    for (const k of ["summary", "plan", "hep"]) await page.locator(`[data-carry='${k}']`).check();
    await page.locator("#cfApply").click();
    d = await data();
    expect(d.summary).toBe("Typed today\nEarlier summary");
    expect(d.plan).toBe("Earlier plan"); // already there: not doubled
    expect(d.hep).toHaveLength(1);
  });

  test("the findings editor closes when you leave the note, and its button keeps its label", async ({ page }) => {
    await signIn(page, "maria@therachart.demo");
    await page.goto("/#/patients");
    await noteWithHistory(page);
    await page.locator("#typedDictationExpand").click();
    const submit = page.locator("#feSubmit");
    await page.locator(".fe-row-ta").fill("Left knee pain 6/10");
    await submit.click(); // the pointer stays on it, as a phone's hover does
    await expect(submit).toBeDisabled();
    await page.waitForTimeout(300); // colour transition
    const color = await submit.evaluate((el) => getComputedStyle(el).color);
    expect(color).not.toBe("rgb(255, 255, 255)");
    await page.evaluate(() => { location.hash = "#/patients"; }); // Back only closes it: see phone-basics.spec.js
    await expect(page.locator("#focusEdBackdrop")).toHaveCount(0);
    expect(await page.evaluate(() => document.body.classList.contains("focus-ed-open"))).toBe(false);
  });

  test("restored scan pages rotate once, and discarded ones stay gone", async ({ page }) => {
    page.on("dialog", (d) => d.accept());
    await signIn(page, "maria@therachart.demo");
    await waitForSync(page);
    await page.goto("/#/scan");
    const png = await page.evaluate(() => {
      const c = document.createElement("canvas"); c.width = 600; c.height = 300;
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, 600, 300); x.fillStyle = "#000"; x.fillText("chart", 40, 40);
      return c.toDataURL("image/png").split(",")[1];
    });
    const file = { name: "page.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") };
    const savedCount = () => page.evaluate(() => new Promise((res) => {
      const q = indexedDB.open("therachart-scans", 1);
      q.onupgradeneeded = () => q.result.createObjectStore("pages", { keyPath: "id" });
      q.onsuccess = () => {
        const g = q.result.transaction("pages").objectStore("pages").getAll();
        g.onsuccess = () => { q.result.close(); res(g.result.length); };
      };
    }));
    const tall = () => page.evaluate(async () => {
      const im = document.querySelector("[data-scan-rot]") && document.querySelector(".scan-page img, #scanGrid img, .scan-grid img");
      if (!im) return null;
      await im.decode().catch(() => {});
      return im.naturalHeight > im.naturalWidth;
    });
    await page.locator("#scanPick").setInputFiles(file);
    await expect.poll(tall).toBe(false);
    await page.locator("[data-scan-rot]").click();
    await expect.poll(tall).toBe(true);
    await expect.poll(savedCount).toBe(1);
    await page.waitForTimeout(300);
    await page.reload();
    await expect.poll(tall).toBe(true);
    await page.locator("[data-scan-rot]").click();
    await expect.poll(tall).toBe(false); // one more quarter turn, not two

    // Start over while a page is still being cleaned up
    await page.evaluate(() => {
      const T = window.TheraScan, real = T.enhancePage;
      T.enhancePage = async (...a) => { const out = await real(...a); await new Promise((r) => { window.finishPage = r; }); return out; };
    });
    await page.locator("#scanPick").setInputFiles(file);
    await expect.poll(() => page.evaluate(() => typeof window.finishPage)).toBe("function");
    await page.locator("#scanReset").click();
    await page.locator("#cmOk").click();
    await page.evaluate(() => window.finishPage());
    await page.waitForTimeout(500);
    expect(await savedCount()).toBe(0);
  });

  test("no-shows, imported records and AROM/PROM are counted for what they are", async ({ page }) => {
    await signIn(page, "grace@therachart.demo");
    const pid = await page.evaluate(() => {
      const S = window.TheraStore, u = S.currentUser();
      const p = S.addPatient({ firstName: "Mix", lastName: `Rom${Date.now()}`, dob: "1980-01-01", phone: "+63 917 000 0001" }, u.id);
      const add = (date, rom) => S.addImportedDoc(p.id, { type: "daily", date, data: { rom } }, S.getUser("u-maria"), "old.pdf");
      add("2024-02-01", [{ joint: "knee", motion: "flexion", side: "left", degrees: 120, quality: "passive" }]);
      add("2024-02-08", [{ joint: "knee", motion: "flexion", side: "left", degrees: 95, quality: "active" }]);
      add("2024-02-15", [{ joint: "knee", motion: "flexion", side: "left", degrees: 105, quality: "active" }]);
      const d = new Date(); d.setHours(23, 0, 0, 0);
      S.load().appointments.push({ id: "a-noshow", patientId: p.id, therapistId: "u-grace", clinicId: u.clinicId || "clinic-demo", start: d.toISOString(), minutes: 45, status: "no-show", note: "", history: [], createdBy: u.id, createdAt: d.toISOString() });
      S.save();
      return p.id;
    });
    await page.goto(`/#/patient/${pid}`);
    const chart = page.locator(".trend-tile", { hasText: /knee flexion/i });
    await expect(chart).toHaveCount(1);
    await expect(chart).toContainText("(AROM)");
    await expect(chart).toContainText("+10°");

    await page.goto("/#/visit-time?show=unbilled");
    await expect(page.locator(".vt-bar")).toBeVisible();
    await expect(page.locator("#view")).not.toContainText("Rom1"); // the imported visits aren't waiting on billing

    await page.goto("/#/dashboard");
    const row = page.locator("#workQueue .q-row, #workQueue li, #workQueue [data-qkey]").filter({ hasText: "no-show" }).first();
    await expect(row).toContainText("Open chart");
    await expect(row).not.toContainText("no note yet");
  });
});

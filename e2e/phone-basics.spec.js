/* The basics of using TheraChart on a phone: the phone's own Back, pop-ups,
   the top bar, and what sits next to what.

   page.goBack() is Android's Back button and the iPhone's edge swipe: all three
   walk the browser's history. */

const { test, expect } = require("@playwright/test");
const { signIn, waitForSync } = require("./helpers.js");

const PHONE = { width: 375, height: 812 };
const modal = (page) => page.locator("#modalRoot .modal");
const hash = (page) => page.evaluate(() => location.hash);
const heading = (page, name) => expect(page.getByRole("heading", { name }).first()).toBeVisible();

// a patient with a draft daily note, both reachable by address
const seeded = (page) => page.evaluate(() => {
  const S = window.TheraStore;
  const p = S.patients()[0];
  const r = S.createDoc(p.id, "daily", S.currentUser());
  const id = r.id || r.doc.id;
  S.updateDocData(id, { subjective: "Knee feels better" }, S.currentUser());
  return { patient: p.id, doc: id };
});
// go somewhere the way a tapped link does
const open = async (page, to) => {
  await page.evaluate((h) => { location.hash = h; }, to);
  await expect.poll(() => hash(page)).toBe(to);
};

test.describe("phone basics", () => {
  test.use({ viewport: PHONE });
  test.beforeEach(async ({ page }) => { await signIn(page, "maria@therachart.demo"); });
  test.afterEach(async ({ page }) => { await waitForSync(page).catch(() => {}); });

  test("after the app's Back, the phone's Back doesn't reopen the chart", async ({ page }) => {
    const { patient, doc } = await seeded(page);
    await open(page, "#/patients");
    await open(page, `#/patient/${patient}`);
    await open(page, `#/doc/${doc}`);

    await page.locator("#crumbBack").click(); // note → chart
    await expect(page).toHaveURL(new RegExp(`#/patient/${patient}$`));
    await page.locator("#crumbBack").click(); // chart → patients
    await expect(page).toHaveURL(/#\/patients$/);
    await page.goBack();                      // and on to what came before, not back into the chart
    await expect(page).toHaveURL(/#\/dashboard$/);
    await heading(page, /Good day/);
  });

  test("tapping Back twice quickly goes back once", async ({ page }) => {
    const { patient, doc } = await seeded(page);
    await open(page, "#/patients");
    await open(page, `#/patient/${patient}`);
    await open(page, `#/doc/${doc}`);
    await page.locator("#crumbBack").evaluate((b) => { b.click(); b.click(); });
    await expect(page).toHaveURL(new RegExp(`#/patient/${patient}$`));
    await page.waitForTimeout(1000); // past the fallback that would set the address itself
    expect(await hash(page)).toBe(`#/patient/${patient}`);
  });

  test("a note opened by its address: Back shows the chart, and the note is not behind it", async ({ page }) => {
    const { patient, doc } = await seeded(page);
    await waitForSync(page);
    await page.goto("about:blank");
    await page.goto(`/#/doc/${doc}`);
    await page.locator("#crumbBack").click();
    await expect(page).toHaveURL(new RegExp(`#/patient/${patient}$`));
    await expect(page.locator("#signBtn")).toHaveCount(0);
    await page.goBack();
    expect(page.url()).toBe("about:blank");
  });

  test("a reload keeps Back working", async ({ page }) => {
    const { patient } = await seeded(page);
    await open(page, "#/patients");
    await open(page, `#/patient/${patient}`);
    await waitForSync(page);
    await page.reload();
    await page.locator("#crumbBack").click();
    await expect(page).toHaveURL(/#\/patients$/);
    await page.goBack();
    await expect(page).toHaveURL(/#\/dashboard$/);
  });

  test("a link to the page you are on doesn't upset Back", async ({ page }) => {
    const { patient } = await seeded(page);
    await open(page, "#/patients");
    await page.locator('.tabbar a[href="#/patients"]').click();
    await page.locator('.tabbar a[href="#/patients"]').click();
    await open(page, `#/patient/${patient}`);
    await page.locator("#crumbBack").click();
    await expect(page).toHaveURL(/#\/patients$/);
    await page.goBack();
    await expect(page).toHaveURL(/#\/dashboard$/);
  });

  test("a browser that refuses to rewrite history still gets everywhere", async ({ page }) => {
    // Safari allows only so many of these in a row, then throws
    const { patient, doc } = await seeded(page);
    await page.evaluate(() => {
      const refuse = () => { throw new DOMException("too many calls", "SecurityError"); };
      history.replaceState = refuse; history.pushState = refuse;
    });
    await page.evaluate(() => { location.hash = "#/no-such-screen"; });
    await expect(page).toHaveURL(/#\/dashboard$/);
    await heading(page, /Good day/);
    await open(page, `#/doc/${doc}`);
    await page.locator("#quickJumpBtn").click();
    await expect(modal(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(modal(page)).toHaveCount(0);
    await page.locator("#crumbBack").click();
    await expect(page).toHaveURL(/#\/(dashboard|patient\/.+)$/);
    await open(page, `#/patient/${patient}`);
    await expect(page.locator("#editInfoBtn")).toBeVisible();
  });

  test("the phone's Back closes a pop-up and leaves the page alone", async ({ page }) => {
    await open(page, "#/calendar");
    await page.locator("#quickJumpBtn").click();
    await expect(modal(page)).toBeVisible();
    await page.goBack();
    await expect(modal(page)).toHaveCount(0);
    expect(await hash(page)).toBe("#/calendar");
    await page.goBack();
    await expect(page).toHaveURL(/#\/dashboard$/);
  });

  test("a pop-up closed another way costs no extra Back", async ({ page }) => {
    await open(page, "#/calendar");
    for (let i = 0; i < 3; i++) {
      await page.locator("#quickJumpBtn").click();
      await expect(modal(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(modal(page)).toHaveCount(0);
    }
    await page.goBack();
    await expect(page).toHaveURL(/#\/dashboard$/);
    await heading(page, /Good day/);
    // Forward, then Back, still make sense
    await page.goForward();
    await expect(page).toHaveURL(/#\/calendar$/);
    await page.goBack();
    await expect(page).toHaveURL(/#\/dashboard$/);
  });

  test("leaving through a pop-up: Back returns to the page it was opened on, then past it", async ({ page }) => {
    await open(page, "#/calendar");
    await page.locator("#quickJumpBtn").click();
    await page.locator("#qjInput").fill("Villanueva");
    await modal(page).locator('a[href^="#/patient/"]').first().click();
    await expect(page).toHaveURL(/#\/patient\//);
    await page.goBack();
    await expect(page).toHaveURL(/#\/calendar$/);
    await expect(modal(page)).toHaveCount(0);
    await page.waitForTimeout(300); // it steps over the pop-up's own entry, and must stop there
    expect(await hash(page)).toBe("#/calendar");
    await page.goBack();
    await expect(page).toHaveURL(/#\/dashboard$/);
    await heading(page, /Good day/);
  });

  test("Back asks before dropping unsaved patient information", async ({ page }) => {
    const { patient } = await seeded(page);
    await open(page, `#/patient/${patient}`);
    await page.locator("#editInfoBtn").click();
    await page.locator('[data-sec="safety"]').click();
    await page.locator("#pe-ecname").fill("Someone New");
    await page.goBack();
    await expect(page.locator(".unsaved-warn")).toBeVisible();
    await expect(page.locator("#pe-ecname")).toHaveValue("Someone New");
    expect(await hash(page)).toBe(`#/patient/${patient}`);
    // a second Back asks again; it does not leave the page
    await page.goBack();
    await expect(page.locator("#pe-ecname")).toHaveValue("Someone New");
    expect(await hash(page)).toBe(`#/patient/${patient}`);
    // so does a tap outside the form
    await page.locator("#pe-keep").click();
    await page.locator("#modalRoot .modal-backdrop").click({ position: { x: 5, y: 5 } });
    await expect(page.locator(".unsaved-warn")).toBeVisible();
    await page.locator("#pe-discard").click();
    await expect(modal(page)).toHaveCount(0);
  });

  test("Back closes the note editor, the assistant and the problem report", async ({ page }) => {
    const { doc } = await seeded(page);
    await open(page, `#/doc/${doc}`);
    const stays = async () => { expect(await hash(page)).toBe(`#/doc/${doc}`); };

    await page.locator("#typedDictationExpand").click();
    await page.locator(".fe-row-ta").first().fill("Left knee pain 6/10");
    await page.goBack();
    await expect(page.locator("#focusEdBackdrop")).toHaveCount(0);
    await stays();

    await page.locator("#assistantLaunchM").click();
    await expect(page.locator("#assistantDrawer")).toHaveClass(/open/);
    await page.goBack();
    await expect(page.locator("#assistantDrawer")).not.toHaveClass(/open/);
    await stays();

    await page.locator("#acctBtn").click();
    await page.locator("#acctMenu .bug-trigger").click();
    await expect(page.locator("#bugBackdrop")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#bugBackdrop")).toBeHidden();
    await stays();

    await page.goBack();
    await expect(page).toHaveURL(/#\/dashboard$/);
  });

  test("Back can't get at the page behind a locked screen's pop-up", async ({ page }) => {
    await open(page, "#/profile");
    await page.clock.install();
    await page.locator("#idleLockSel").selectOption("5");
    await page.locator("#quickJumpBtn").click();
    await page.clock.runFor(6 * 60_000);
    await expect(page.locator(".idle-lock")).toBeVisible();
    await page.goBack();
    await expect(page.locator(".idle-lock")).toBeVisible();
    await expect(modal(page)).toHaveCount(1);
    expect(await hash(page)).toBe("#/profile");
  });

  test("the note's progress never covers Back, on any phone width", async ({ page }) => {
    const { doc } = await seeded(page);
    await open(page, `#/doc/${doc}`);
    await expect(page.locator("#notePin")).toBeVisible();
    for (const width of [320, 360, 375, 390, 402, 430, 480]) {
      await page.setViewportSize({ width, height: 812 });
      const boxes = await page.evaluate(() => [".nav-back", ".note-pin", ".qj-trigger", ".topbar-sync", ".avatar-btn", ".signout"]
        .map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [s, r.left, r.right]; }));
      boxes.forEach(([s, left, right], i) => {
        if (i) expect(left, `${width}px: ${s} starts before ${boxes[i - 1][0]} ends`).toBeGreaterThanOrEqual(boxes[i - 1][2]);
        expect(right, `${width}px: ${s} runs off the screen`).toBeLessThanOrEqual(width);
      });
      expect(boxes[0][2] - boxes[0][1], `${width}px: Back is a full thumb wide`).toBeGreaterThanOrEqual(44);
      const pill = await page.locator("#notePin").evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(pill, `${width}px: the pill's content fits it`).toBeLessThanOrEqual(0);
    }
  });

  test("the closed assistant leaves no shadow on the page", async ({ page }) => {
    const { doc } = await seeded(page);
    await open(page, `#/doc/${doc}`);
    const drawer = page.locator("#assistantDrawer");
    await expect(drawer).toHaveCSS("box-shadow", "none");
    await expect(drawer).toBeHidden();
    // …and is usable the instant it is asked for: a hidden control can't take focus
    const focused = await page.evaluate(() => {
      document.getElementById("assistantLaunchM").click();
      document.getElementById("asstClose").focus();
      return document.activeElement.id;
    });
    expect(focused).toBe("asstClose");
  });

  // on one page; step by step is covered in note-steps.spec.js
  test("Delete draft is at the end of the note, nowhere near Sign & lock", async ({ page }) => {
    const { doc } = await seeded(page);
    await page.evaluate(() => localStorage.setItem("therachart-note-whole", "1"));
    await open(page, `#/doc/${doc}`);
    await expect(page.locator("#deleteDocBtn")).toBeVisible();
    const [sign, del] = await page.evaluate(() => ["signBtn", "deleteDocBtn"]
      .map((id) => document.getElementById(id).getBoundingClientRect().top + window.scrollY));
    expect(del - sign).toBeGreaterThan(PHONE.height); // never on screen together
    await expect(page.locator(".page-actions #deleteDocBtn")).toHaveCount(0);

    await page.locator("#deleteDocBtn").click();
    await modal(page).getByRole("button", { name: "Delete draft" }).click();
    await expect(page).toHaveURL(/#\/patient\//);
    expect(await page.evaluate((id) => !!window.TheraStore.getDoc(id).deletedAt, doc)).toBe(true);
  });
});

test("signing in shows the app within half a second or so", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await signIn(page, "maria@therachart.demo");
  await page.locator("#logoutBtn").click();
  await page.evaluate(() => {
    new MutationObserver((_, obs) => {
      if (!window.__t0 && document.querySelector(".splash")) window.__t0 = performance.now();
      if (window.__t0 && document.querySelector("#viewBody h1")) { window.__took = performance.now() - window.__t0; obs.disconnect(); }
    }).observe(document.body, { childList: true, subtree: true });
  });
  const entry = page.getByRole("button", { name: /^sign in/i }).first();
  if (await page.locator(".ta-row").count() === 0) await entry.click();
  await page.locator(".ta-row", { hasText: "maria@therachart.demo" }).click();
  await expect(page.locator("#viewBody h1")).toBeVisible();
  expect(await page.evaluate(() => window.__took)).toBeLessThan(900); // was 1,500 by design
  // and Back never returns to the form that was just filled in
  await page.goBack();
  await expect(page.locator("#emailInput")).toHaveCount(0);
});

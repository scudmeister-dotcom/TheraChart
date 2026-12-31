/* A draft note on a phone is written one section at a time: Next and Previous
   where the tab bar was, a list of the steps in the middle, signing at the end.
   Desktop, signed notes and "show the whole note" keep the note on one page. */

const { test, expect } = require("@playwright/test");
const { signIn, waitForSync } = require("./helpers.js");

const PHONE = { width: 375, height: 812 };
const label = (page) => page.locator("#stepBar .step-label");
const next = (page) => page.locator("#stepNext");
const tabbar = (page) => page.locator(".tabbar");
const editor = (page) => page.locator("#focusEdBackdrop");
const field = (page, name) => page.locator(`textarea[data-field="${name}"]`);

// These run before other files on the same server: leave no drafts in Maria's queue.
const tidy = async (page) => {
  await page.evaluate(() => {
    const S = window.TheraStore, u = S.currentUser();
    if (u) S.documents().filter((d) => d.status === "draft" && S.patientName(S.getPatient(d.patientId)) === "Steps, Test").forEach((d) => S.deleteDoc(d.id, u));
  }).catch(() => {});
  await waitForSync(page).catch(() => {});
};
// a draft of `type` for a new patient, opened the way a tapped link opens it
const openNote = async (page, type = "daily", data = {}) => {
  const id = await page.evaluate(([t, d]) => {
    const S = window.TheraStore, u = S.currentUser();
    const p = S.addPatient({ firstName: "Test", lastName: "Steps", dob: "1980-01-01", phone: "+63 917 000 0000" }, u.id);
    const r = S.createDoc(p.id, t, u);
    const doc = r.id || r.doc.id;
    S.updateDocData(doc, d, u);
    location.hash = `#/doc/${doc}`;
    return doc;
  }, [type, data]);
  await expect(page).toHaveURL(new RegExp(`#/doc/${id}$`));
  await expect(page.locator("#docMapCard")).toHaveCount(1);
  return id;
};
const pick = async (page, name) => {
  await page.locator("#stepNow").click();
  await page.locator("#modalRoot .step-row", { hasText: name }).click();
  await expect(label(page)).toHaveText(name);
};
// which parts of the note are on screen
const showing = (page) => page.evaluate(() =>
  [...document.querySelectorAll(".doc-page [data-step]")].filter((e) => e.offsetParent && !e.closest(".doc-head"))
    .map((e) => e.id || e.dataset.group || "end"));

test.describe("a draft note on a phone, step by step", () => {
  test.use({ viewport: PHONE, hasTouch: true });
  test.beforeEach(async ({ page }) => { await signIn(page, "maria@therachart.demo"); });
  test.afterEach(async ({ page }) => { await tidy(page); });

  const STEPS = {
    eval: ["Findings", "Referral & history", "Subjective", "Objective", "Assessment", "Plan & goals", "Finish & sign"],
    daily: ["Findings", "Subjective", "Objective", "Assessment", "Plan", "Finish & sign"],
    progress: ["Findings", "Since the evaluation", "Objective", "Assessment", "Goals & progress", "Finish & sign"],
    discharge: ["Findings", "Summary of care", "Objective", "Outcome", "Recommendations", "Finish & sign"],
  };
  for (const [type, names] of Object.entries(STEPS)) {
    test(`${type}: Next walks every section once, ending at Sign`, async ({ page }) => {
      await openNote(page, type);
      await expect(tabbar(page)).toBeHidden();
      const seen = [];
      for (const [i, name] of names.entries()) {
        await expect(label(page)).toHaveText(name);
        await expect(page.locator("#stepBar .step-count")).toHaveText(`Step ${i + 1} of ${names.length}`);
        const parts = await showing(page);
        expect(parts.length, name).toBeGreaterThan(0);
        if (i < names.length - 1) expect(parts, name).toHaveLength(1);
        seen.push(...parts);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} fits the width`).toBeLessThanOrEqual(0);
        if (i < names.length - 1) await next(page).click();
      }
      // every part of the note belongs to a step, and to only one
      const all = await page.evaluate(() => [...document.querySelectorAll(".doc-page #docMapCard, .doc-page .doc-group, .doc-page #insightsCard")].map((e) => e.id || e.dataset.group));
      for (const part of all) expect(seen.filter((x) => x === part), part).toHaveLength(1);
      await expect(next(page)).toHaveText("Sign");
      await expect(page.locator("#deleteDocBtn")).toBeVisible();
    });
  }

  test("a finding typed in the first step fills a later one, and the bar shows it", async ({ page }) => {
    await openNote(page);
    await page.locator("#typedDictation").fill("Left knee pain 6/10, worse on stairs");
    await page.locator("#typedDictation").press("Enter");
    await expect(page.locator("#stepBar .step-dots i").nth(0)).toHaveClass(/tone-good/);
    await page.locator("#stepNow").click();
    await expect(page.locator("#modalRoot .step-row", { hasText: "Findings" })).toContainText("1 finding");
    await expect(page.locator("#modalRoot .step-row", { hasText: "Subjective" })).toContainText("Done");
    await page.locator("#modalRoot .step-row", { hasText: "Subjective" }).click();
    await expect(field(page, "subjective")).toHaveValue(/stairs/);
  });

  test("the step is kept when the note redraws, reloads, or is left and reopened", async ({ page }) => {
    const id = await openNote(page);
    await pick(page, "Assessment");
    await page.evaluate(() => window.TheraRender());
    await expect(label(page)).toHaveText("Assessment");
    await expect(field(page, "assessment")).toBeVisible();

    await waitForSync(page);
    await page.reload();
    await expect(label(page)).toHaveText("Assessment");

    await page.evaluate(() => { location.hash = "#/patients"; });
    await expect(tabbar(page)).toBeVisible();
    await page.evaluate((h) => { location.hash = h; }, `#/doc/${id}`);
    await expect(label(page)).toHaveText("Assessment");
    // another note starts at its own beginning
    await openNote(page, "progress");
    await expect(label(page)).toHaveText("Findings");
  });

  test("with storage blocked, a redraw still keeps the step", async ({ page }) => {
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) { if (k === "therachart-note-step") throw new Error("blocked"); return set.call(this, k, v); };
    });
    await openNote(page);
    await next(page).click();
    await page.evaluate(() => window.TheraRender());
    await expect(label(page)).toHaveText("Subjective");
  });

  test("the full-screen editor's Next goes box by box, then to the next step", async ({ page }) => {
    const id = await openNote(page, "eval");
    await next(page).click();
    await field(page, "reason").tap();
    await expect(editor(page)).toContainText("Reason for referral");
    await page.locator("#focusEdTa").fill("Low back pain");
    await page.locator("#focusEdAct").click();
    await expect(editor(page)).toContainText("Precautions");
    await expect(page.locator("#focusEdTa")).toBeFocused();
    await page.locator("#focusEdAct").click();
    await expect(editor(page)).toHaveCount(1);
    await page.locator("#focusEdAct").click(); // the last box of the step
    await expect(editor(page)).toHaveCount(0);
    await expect(label(page)).toHaveText("Subjective");
    expect(await page.evaluate((d) => window.TheraStore.getDoc(d).data.reason, id)).toBe("Low back pain");
  });

  test("the phone's Back closes the editor or the list, then leaves the note", async ({ page }) => {
    await page.evaluate(() => { location.hash = "#/patients"; });
    await expect(page).toHaveURL(/#\/patients$/);
    const id = await openNote(page, "eval");
    await next(page).click();
    await field(page, "reason").tap();
    await page.locator("#focusEdAct").click(); // editor → editor: still one thing to close
    await expect(editor(page)).toContainText("Precautions");
    await page.goBack();
    await expect(editor(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${id}$`));
    await expect(label(page)).toHaveText("Referral & history");

    await page.locator("#stepNow").click();
    await expect(page.locator("#modalRoot .modal")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#modalRoot .modal")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${id}$`));

    await page.goBack();
    await expect(page).toHaveURL(/#\/patients$/);
  });

  test("the last step lists what is empty, goes back to it, and signs", async ({ page }) => {
    const id = await openNote(page, "daily", { subjective: "Better", treatment: "Mini-squats" });
    await page.locator("#notePin").click(); // "what's left" is the last step
    await expect(label(page)).toHaveText("Finish & sign");
    const list = page.locator("#stepsReview");
    await expect(list).toContainText("still empty");
    await expect(list.locator(".step-row", { hasText: "Subjective" })).toContainText("Done");
    await list.locator(".step-row", { hasText: "Assessment" }).click();
    await expect(field(page, "assessment")).toBeVisible();
    await field(page, "assessment").evaluate((t) => { t.value = "Progressing"; t.dispatchEvent(new Event("input", { bubbles: true })); });
    await pick(page, "Finish & sign");
    await expect(list.locator(".step-row", { hasText: "Assessment" })).toContainText("Done");

    await page.waitForTimeout(600);
    await next(page).click();
    await page.locator("#sigName").fill("Maria Santos");
    await page.locator("#sigOk").click();
    await expect.poll(() => page.evaluate((d) => window.TheraStore.getDoc(d).status, id)).not.toBe("draft");
    // signed: the whole note, and the tab bar back
    await expect(page.locator("#stepBar")).toHaveCount(0);
    await expect(tabbar(page)).toBeVisible();
    await expect(page.locator("#docMapCard")).toBeVisible();
  });

  test("double-tapping Next into the last step doesn't open signing", async ({ page }) => {
    await openNote(page);
    await pick(page, "Plan");
    await next(page).evaluate((b) => { b.click(); b.click(); });
    await expect(label(page)).toHaveText("Finish & sign");
    await expect(page.locator("#sigName")).toHaveCount(0);
  });

  test("Delete is not above Sign on the last step", async ({ page }) => {
    await openNote(page);
    await pick(page, "Finish & sign");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const del = await page.locator("#deleteDocBtn").boundingBox(), sign = await next(page).boundingBox();
    expect(del.x + del.width).toBeLessThan(sign.x);
    expect(del.y + del.height).toBeLessThan(sign.y);
  });

  test("the whole note on one page, and back; the choice is remembered", async ({ page }) => {
    await openNote(page);
    await page.locator("#stepNow").click();
    await page.locator("#stepsOff").click();
    await expect(page.locator("#stepBar")).toBeHidden();
    await expect(tabbar(page)).toBeVisible();
    await expect(page.locator("#signBtn")).toBeVisible();
    for (const g of await page.locator(".doc-group").all()) await expect(g).toBeVisible();

    // sections folded here stay folded here, and are open step by step
    await page.locator(".doc-group > summary").first().click();
    await openNote(page, "daily");
    await expect(page.locator("#stepBar")).toBeHidden();
    await expect(page.locator(".doc-group").first()).not.toHaveAttribute("open", "");
    await page.locator("#stepsOnBtn").click();
    await next(page).click();
    await expect(field(page, "subjective")).toBeVisible();
    await page.locator("#stepNow").click();
    await page.locator("#stepsOff").click();
    await expect(page.locator(".doc-group").first()).not.toHaveAttribute("open", "");
  });

  test("the bar's buttons are big enough to tap, also on the smallest phone", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openNote(page, "progress");
    await next(page).click(); // the longest name
    for (const id of ["stepPrev", "stepNow", "stepNext"]) {
      const b = await page.locator(`#${id}`).boundingBox();
      expect(b.height, id).toBeGreaterThanOrEqual(44);
      expect(b.width, id).toBeGreaterThanOrEqual(44);
      expect(b.x + b.width, id).toBeLessThanOrEqual(320);
    }
  });
});

test("on a desktop the note is one page, with no steps", async ({ page }) => {
  await signIn(page, "maria@therachart.demo");
  await openNote(page);
  await expect(page.locator("#stepBar")).toBeHidden();
  await expect(page.locator("#stepsReview")).toBeHidden();
  await expect(page.locator("#stepsOnBtn")).toBeHidden();
  await expect(page.locator("#signBtn")).toBeVisible();
  await expect(page.locator("#fieldGuide")).toBeVisible();
  // made narrow, it becomes steps; made wide again, one page
  await page.setViewportSize(PHONE);
  await expect(page.locator("#stepBar")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator("#stepBar")).toBeHidden();
  await expect(page.locator("#signBtn")).toBeVisible();
  await tidy(page);
});

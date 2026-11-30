import assert from "node:assert/strict";
import path from "node:path";
import { eventually } from "./eventually.mjs";

const MANUAL = "独立配置 / 手动填写连接凭据";

export async function testImageApi({ page, reset, captureDir }) {
  const providerSelect = page.getByRole("combobox", { name: "图像供应商" });
  // A setup saved by an earlier visit starts folded away.
  const openConnection = async () => {
    const unfold = page.getByRole("button", { name: "展开连接设置" });
    if (await unfold.count()) await unfold.click();
  };
  const chooseProvider = async name => {
    await openConnection();
    await providerSelect.click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  const model = page.getByPlaceholder("gpt-image-2", { exact: true });
  const size = page.getByRole("combobox", { name: "画幅尺寸", exact: true });
  const offeredModels = async () => {
    await openConnection();
    await page.getByRole("button", { name: "展开模型选项" }).click();
    const names = await page.getByRole("listbox", { name: "可用生图模型" }).getByRole("option").allTextContents();
    await page.getByRole("button", { name: "收起模型选项" }).click();
    return names.map(name => name.trim());
  };

  // Each provider offers its own image models only; manual setup offers the official names.
  await reset("image");
  await chooseProvider("Provider studio");
  assert.equal(await model.inputValue(), "gpt-image-2.5-sunburst");
  assert.deepEqual(await offeredModels(), ["gpt-image-2.5-sunburst", "gpt-image-2.5-flare"]);
  await chooseProvider("Provider image");
  assert.equal(await model.inputValue(), "gpt-image-2");
  assert.deepEqual(await offeredModels(), ["gpt-image-2"]);
  await chooseProvider(MANUAL);
  assert.deepEqual(await offeredModels(), [
    "gpt-image-2.6-sunburst", "gpt-image-2.6-flare", "gpt-image-2.5-sunburst", "gpt-image-2.5-flare", "gpt-image-2",
    "gemini-3.1-flash-image", "gemini-nano-banana-2.1", "gemini-3-pro-image", "gemini-3.1-flash-lite-image", "gemini-2.5-flash-image",
  ]);
  console.log("PASS switching image providers lists only the chosen provider's image models");

  // The chosen provider, model and size are restored on the next visit.
  await chooseProvider("Provider studio");
  await page.getByRole("button", { name: "展开模型选项" }).click();
  await page.getByRole("option", { name: "gpt-image-2.5-flare", exact: true }).click();
  await size.click();
  await page.getByRole("option", { name: "3:2 横卷 (1536x1024)", exact: true }).click();
  await page.getByRole("listbox").waitFor({ state: "hidden" });
  await reset("image");
  await page.waitForFunction(() => document.querySelector('[role="combobox"][aria-label="图像供应商"]')?.textContent.includes("Provider studio"));
  assert.equal(await model.inputValue(), "gpt-image-2.5-flare");
  // The trigger shows the ratio name, then the pixel size in smaller type.
  assert.equal((await size.textContent()).trim(), "3:2 横卷1536×1024");
  console.log("PASS the image provider choice and its parameters survive a reload");

  // A saved setup starts folded to its summary; size and quality stay in the dock.
  const connection = page.locator("[data-image-connection]");
  const unfold = page.getByRole("button", { name: "展开连接设置" });
  assert.equal(await unfold.getAttribute("aria-expanded"), "false");
  await eventually(async () => assert.match(await unfold.textContent(), /Provider studio · gpt-image-2\.5-flare.*已就绪/));
  assert.equal(await providerSelect.isVisible(), false);
  assert.equal(await size.isVisible(), true);
  await unfold.click();
  await providerSelect.waitFor({ state: "visible" });
  await page.getByRole("button", { name: "收起连接设置" }).click();
  await eventually(async () => assert.equal(await connection.evaluate(node => node.querySelector("[inert]") !== null), true));
  console.log("PASS a saved connection folds to a one-line summary and unfolds on request");

  // The generate button stays on screen while the left scroll is taller than the view.
  const scroller = page.locator("[data-page-scroll-container]");
  const generateButton = page.locator("[data-image-generate]");
  const onScreen = async () => {
    const button = await generateButton.boundingBox();
    const view = await scroller.boundingBox();
    return button.y >= view.y && button.y + button.height <= view.y + view.height + 1;
  };
  const frameTaller = await page.evaluate(() => {
    const frame = document.querySelector("[data-image-dock]").parentElement.getBoundingClientRect();
    return frame.height > document.querySelector("[data-page-scroll-container]").getBoundingClientRect().height;
  });
  assert.equal(frameTaller, true, "the check needs a scroll taller than the view");
  for (const top of [0, 400]) {
    await scroller.evaluate((node, value) => { node.scrollTop = value; }, top);
    await eventually(async () => assert.equal(await onScreen(), true));
    if (captureDir) await page.screenshot({ path: path.join(captureDir, `image-dock-${top}.png`), animations: "disabled" });
  }
  console.log("PASS the generate dock stays in view while the scroll is taller than the window");

  // A chosen relay that disappears hands over to the next image relay.
  await page.evaluate(() => {
    // A new object: the cache holds the fixture's state itself, so mutating it changes nothing visible.
    const client = window.review.frontendClient;
    const current = client.getQueryData(["newapi-state"]);
    client.setQueryData(["newapi-state"], {
      ...current, providers: current.providers.filter(provider => provider.id !== "studio"),
    });
  });
  await page.waitForFunction(() => document.querySelector('[role="combobox"][aria-label="图像供应商"]')?.textContent.includes("Provider image"));
  assert.equal(await model.inputValue(), "gpt-image-2");
  console.log("PASS a removed image provider falls back to the next one");

  await reset("image");
  await chooseProvider("Provider studio");
  await model.focus();
  assert.equal(await page.getByRole("option", { name: "gpt-image-2.5", exact: true }).count(), 0);
  await page.getByRole("option", { name: "gpt-image-2.5-flare", exact: true }).waitFor();
  await page.getByRole("option", { name: "gpt-image-2.5-sunburst", exact: true }).click();

  const quality = page.getByRole("combobox", { name: "画质", exact: true });
  await quality.click();
  await page.getByRole("option", { name: /^最高 / }).click();
  await page.getByRole("combobox", { name: "画幅尺寸", exact: true }).click();
  await page.getByRole("option", { name: "16:9 广角 (1536x864)", exact: true }).click();
  await page.getByRole("listbox").waitFor({ state: "hidden" });
  await page.locator('textarea[placeholder^="描述画面主体"]').fill("官方接口参数验证");
  await page.locator("[data-image-generate]").click();
  await page.waitForFunction(() => window.review.imageRequests.length === 1);
  assert.deepEqual(await page.evaluate(() => {
    const { model, size, quality } = window.review.imageRequests[0];
    return { model, size, quality };
  }), { model: "gpt-image-2.5-sunburst", size: "1536x864", quality: "max" });
  await page.evaluate(() => window.review.imageResolvers[0]());
  await page.locator('[data-generation-job-status="completed"]').waitFor();
  console.log("PASS official Sunburst/Flare choices and new quality/size reach image requests");

  await chooseProvider("Provider image");
  assert.equal(await model.inputValue(), "gpt-image-2");
  assert.equal((await quality.textContent()).trim(), "自动");
  await quality.click();
  assert.equal(await page.getByRole("option", { name: /^最高 / }).count(), 0);
  assert.equal(await page.getByRole("option", { name: /^超高 / }).count(), 0);
  await page.keyboard.press("Escape");
  await page.locator("[data-image-generate]").click();
  await page.waitForFunction(() => window.review.imageRequests.length === 2);
  assert.equal(await page.evaluate(() => window.review.imageRequests[1].quality), "auto");
  await page.evaluate(() => window.review.imageResolvers[1]());
  console.log("PASS switching to older models does not send unsupported extended quality");

  // GPT-Image-2.6 adds a planning depth; only it sends one.
  const complexity = page.getByRole("combobox", { name: "构思深度", exact: true });
  assert.equal(await complexity.count(), 0, "older models have no planning depth");
  await model.fill("gpt-image-2.6-flare");
  await model.press("Enter");
  await complexity.click();
  await page.getByRole("option", { name: /^轻构思/ }).click();
  await quality.click();
  await page.getByRole("option", { name: /^最高 / }).click();
  await page.locator("[data-image-generate]").click();
  await page.waitForFunction(() => window.review.imageRequests.length === 3);
  assert.deepEqual(await page.evaluate(() => {
    const { model, quality, complexity } = window.review.imageRequests[2];
    return { model, quality, complexity };
  }), { model: "gpt-image-2.6-flare", quality: "max", complexity: "low" });
  await page.evaluate(() => window.review.imageResolvers[2]());
  console.log("PASS GPT-Image-2.6 offers max quality and sends the chosen planning depth");

  // Gemini frames by ratio and resolution, has no quality, and never sends a planning depth.
  await model.fill("gemini-3.1-flash-image");
  await model.press("Enter");
  const ratio = page.getByRole("combobox", { name: "画面比例", exact: true });
  const resolution = page.getByRole("combobox", { name: "分辨率", exact: true });
  await ratio.waitFor();
  assert.equal(await size.count(), 0, "no pixel sizes for Gemini");
  assert.equal(await quality.count(), 0, "no quality setting for Gemini");
  assert.equal(await complexity.count(), 0);
  assert.equal((await ratio.textContent()).trim(), "1:1");
  await ratio.click();
  await page.getByRole("option", { name: "21:9", exact: true }).waitFor();
  await page.getByRole("option", { name: "1:8", exact: true }).click();
  await resolution.click();
  await page.getByRole("option", { name: /^2K/ }).click();
  await page.locator("[data-image-generate]").click();
  await page.waitForFunction(() => window.review.imageRequests.length === 4);
  assert.deepEqual(await page.evaluate(() => {
    const { model, size, complexity } = window.review.imageRequests[3];
    return { model, size, complexity };
  }), { model: "gemini-3.1-flash-image", size: "1:8@2K", complexity: null });
  await page.evaluate(() => window.review.imageResolvers[3]());
  // A model without 1:8 or a resolution setting keeps what it can.
  await model.fill("gemini-2.5-flash-image");
  await model.press("Enter");
  await eventually(async () => assert.equal((await ratio.textContent()).trim(), "1:1"));
  assert.equal(await resolution.count(), 0, "Gemini 2.5 Flash Image has no resolution setting");
  console.log("PASS Gemini models get their own ratios and resolutions and send them as one size");

  // Marks drawn over 图1 go along as a transparent PNG the picture's size, on 2.5/2.6 alone.
  const strip = page.locator("[data-image-reference]");
  const picture = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 480 });
    const context = canvas.getContext("2d");
    context.fillStyle = "#88aacc";
    context.fillRect(0, 0, 640, 480);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await strip.locator("input[type=file]").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from(picture, "base64") });
  await strip.locator('[data-reference="图1"]').waitFor();
  assert.equal(await strip.locator("[data-markup-open]").count(), 0, "Gemini takes no markup");
  await model.fill("gpt-image-2.6-sunburst");
  await model.press("Enter");
  await strip.locator("[data-markup-open]").click();
  const editor = page.locator("[data-markup-editor]");
  const canvas = editor.locator("[data-markup-canvas]");
  await canvas.waitFor();
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.7, { steps: 6 });
  await page.mouse.up();
  await editor.getByRole("radio", { name: "箭头" }).click();
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.35, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press("Meta+z");
  await page.keyboard.press("Meta+Shift+z");
  await editor.locator("[data-markup-save]").click();
  await editor.waitFor({ state: "hidden" });
  await strip.locator("[data-reference-markup]").waitFor();
  assert.equal((await strip.locator("[data-markup-open]").textContent()).trim(), "改标注");
  await page.locator("[data-image-generate]").click();
  await page.waitForFunction(() => window.review.imageRequests.length === 5);
  const layer = await page.evaluate(async () => {
    const { markup, images } = window.review.imageRequests[4];
    const image = new Image();
    image.src = markup;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const alpha = [[0, 0], [image.width * 0.45, image.height * 0.3]].map(([x, y]) => context.getImageData(x, y, 1, 1).data[3]);
    return { png: markup.startsWith("data:image/png;base64,"), width: image.width, height: image.height, images: images.length, alpha };
  });
  assert.equal(layer.png, true);
  assert.deepEqual([layer.width, layer.height, layer.images], [640, 480, 1]);
  assert.equal(layer.alpha[0], 0, "untouched areas stay transparent");
  assert.ok(layer.alpha[1] > 0, "the circle is drawn where it was dragged");
  await page.evaluate(() => window.review.imageResolvers[4]());
  // On a model without markup the marks stay, dimmed, and are not sent.
  await model.fill("gpt-image-2");
  await model.press("Enter");
  await strip.locator("[data-markup-stray]").waitFor();
  await page.locator("[data-image-generate]").click();
  await page.waitForFunction(() => window.review.imageRequests.length === 6);
  assert.equal(await page.evaluate(() => window.review.imageRequests[5].markup), null);
  await page.evaluate(() => window.review.imageResolvers[5]());
  await strip.getByRole("button", { name: "移除图1" }).click();
  console.log("PASS markup drawn over image 1 is sent as a same-size transparent PNG on 2.5/2.6 only");

  await model.fill("gpt-image-2.5-flare-2026-09-08");
  await model.press("Enter");
  await quality.click();
  await page.getByRole("option", { name: /^超高 / }).click();
  assert.equal((await quality.textContent()).trim(), "超高");
  await page.getByRole("combobox", { name: "画幅尺寸", exact: true }).click();
  await page.getByRole("option", { name: "9:16 宣幅 (864x1536)", exact: true }).click();
  await page.getByRole("listbox").waitFor({ state: "hidden" });
  if (captureDir) {
    const viewport = page.viewportSize();
    await page.screenshot({ path: path.join(captureDir, "image-api-desktop.png"), fullPage: true, animations: "disabled" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(captureDir, "image-api-mobile.png"), fullPage: true, animations: "disabled" });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.setViewportSize(viewport);
  }
  console.log("PASS dated GPT Image 2.5 snapshots expose extended quality and portrait dimensions");
}

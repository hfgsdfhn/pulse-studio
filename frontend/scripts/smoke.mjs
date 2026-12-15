import { chromium } from "playwright";
import assert from "node:assert/strict";
import { resolve } from "node:path";

const base = process.env.PULSE_URL ?? "http://127.0.0.1:8765";
const root = resolve(import.meta.dirname, "..", "..");

async function api(path, options) {
  const response = await fetch(`${base}${path}`, options);
  const text = await response.text();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

await api("/api/disconnect", { method: "POST" }).catch(() => null);
await api("/api/demo", { method: "POST" });

const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const errors = [];
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
page.on("pageerror", (error) => errors.push(error.message));

await page.goto(`${base}/?demo=1`, { waitUntil: "networkidle" });
await page.waitForSelector(".uplot");
await page.waitForFunction(() => document.querySelectorAll(".watch-row").length === 4);
await page.waitForTimeout(1600);

assert.equal(await page.locator(".watch-row").count(), 4, "four default demo curves");
assert.ok((await page.locator("body").innerText()).includes("电机与 IMU 信号"), "demo dashboard");
assert.equal(errors.length, 0, `console errors: ${errors.join("; ")}`);

// Variable update frequency.
await page.getByLabel("变量更新频率").selectOption("50");
await page.waitForTimeout(4600);
const rateText = await page.locator(".metric-card").first().locator(".metric-value strong").innerText();
const measured = Number(rateText);
assert.ok(measured > 45, `50 Hz subscription should raise the measured rate, got ${measured}`);

// Pause/resume.
await page.getByRole("button", { name: "暂停", exact: true }).click();
await page.waitForSelector(".live-chip.is-paused");
assert.ok((await page.locator("body").innerText()).includes("采样已暂停"));
await page.getByRole("button", { name: "继续", exact: true }).click();
await page.waitForTimeout(500);

// Add a writable variable.
await page.locator(".watch-panel .icon-button.small").click();
await page.locator(".picker-row", { hasText: "control.target_rpm" }).click();
await page.getByRole("button", { name: /添加 1 个/ }).click();
await page.waitForFunction(() => document.querySelectorAll(".watch-row").length === 5);
const targetRow = page.locator(".watch-row", { hasText: "control.target_rpm" });
assert.equal(await targetRow.count(), 1);

// Write it through the debug-style dialog.
await targetRow.getByTitle("写入变量").click();
await page.locator(".mono-input").fill("2000");
await page.getByRole("button", { name: "写入 RAM" }).click();
await page.waitForSelector(".toast-success");
await page.waitForTimeout(700);
const readBack = await api("/api/read", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ ids: ["demo:control.target_rpm"] }),
});
assert.equal(readBack.values["demo:control.target_rpm"], 2000, "write read-back");

// Frequency and pause work through the UI; flash flow with automatic sync.
await page.getByRole("button", { name: /烧录同步/ }).click();
await page.waitForTimeout(400);
await page.getByRole("button", { name: /模拟烧录/ }).click();
await page.waitForSelector(".state-chip.running", { timeout: 3000 });
await page.waitForSelector(".state-chip.success", { timeout: 12000 });
await page.waitForFunction(
  () => document.querySelector(".progress-panel")?.textContent?.includes("100%"),
  null,
  { timeout: 5000 },
);

// Upload a real ARM ELF. In demo mode the file is parsed but not activated.
const input = page.locator('input[type="file"]');
await input.setInputFiles(resolve(root, "examples", "demo_firmware.elf"));
await page.waitForFunction(
  () => document.querySelector(".firmware-stats > div strong")?.textContent?.trim() === "23",
  null,
  { timeout: 10000 },
);
assert.ok((await page.locator(".firmware-card").innerText()).includes("demo_firmware.elf"));

// Activate the uploaded symbols; this exits demo and clears the connection.
await page.getByRole("button", { name: "仅同步变量" }).click();
await page.waitForTimeout(1300);
const status = await api("/api/status");
assert.equal(status.firmware?.watchCount, 23, "manual sync activates ELF symbols");
assert.equal(status.connected, false, "manual sync exits demo");
const library = await api("/api/variables?limit=50");
assert.equal(library.total, 23);

assert.equal(errors.length, 0, `console errors: ${errors.join("; ")}`);
console.log("PASS", {
  measuredRate: measured,
  demoWrite: 2000,
  flash: "success",
  parsedWatches: 23,
  consoleErrors: errors.length,
});

await browser.close();

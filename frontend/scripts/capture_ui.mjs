import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

const base = process.env.PULSE_URL ?? "http://127.0.0.1:8765";
const outDir = resolve(process.argv[2] ?? "artifacts");
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});

const errors = [];
page.on("console", (message) => {
  if (message.type() === "error") errors.push(`console: ${message.text()}`);
});
page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));

await page.goto(`${base}/?demo=1`, { waitUntil: "networkidle" });
await page.waitForTimeout(7200);

await page.screenshot({ path: resolve(outDir, "01-monitor.png") });

await page.getByRole("button", { name: /烧录同步/ }).click();
await page.waitForTimeout(800);
await page.screenshot({ path: resolve(outDir, "02-flash.png") });

// Simulate a flash and capture the progress state.
await page.getByRole("button", { name: /模拟烧录/ }).click();
await page.waitForSelector(".state-chip.running", { timeout: 3000 });
await page.waitForTimeout(500);
await page.screenshot({ path: resolve(outDir, "02b-flashing.png") });
await page.waitForSelector(".state-chip.success", { timeout: 12000 });
await page.evaluate(() => {
  document.querySelectorAll(".toast-close").forEach((button) => button.click());
});
await page.waitForTimeout(500);
await page.screenshot({ path: resolve(outDir, "02c-flash-done.png") });

await page.getByRole("button", { name: /变量库/ }).click();
await page.waitForTimeout(1200);
await page.screenshot({ path: resolve(outDir, "03-variables.png") });

await page.getByRole("button", { name: /监视台/ }).click();
await page.waitForTimeout(500);
await page.getByRole("button", { name: "添加变量" }).first().click();
await page.waitForTimeout(500);
await page.screenshot({ path: resolve(outDir, "04-add-variable.png") });

// Add a writable variable, then open the write dialog.
await page.locator(".picker-row", { hasText: "control.target_rpm" }).click();
await page.getByRole("button", { name: /添加 1 个/ }).click();
await page.waitForTimeout(500);
await page.getByTitle("写入变量").last().click();
await page.waitForTimeout(500);
await page.screenshot({ path: resolve(outDir, "05-write.png") });
await page.keyboard.press("Escape");

// Connection panel while in demo.
await page.getByRole("button", { name: /演示模式/ }).click();
await page.waitForTimeout(800);
await page.screenshot({ path: resolve(outDir, "06-connect.png") });
await page.keyboard.press("Escape");

// Idle hero (disconnect and reload without demo).
await page.evaluate(async () => {
  await fetch("/api/disconnect", { method: "POST" });
});
await page.goto(`${base}/`, { waitUntil: "networkidle" });
await page.waitForTimeout(1200);
await page.screenshot({ path: resolve(outDir, "07-idle.png") });

console.log("title:", await page.title());
console.log("errors:", errors.length ? errors : "none");
console.log(
  "body-preview:",
  (await page.locator("body").innerText()).slice(0, 500).replace(/\n/g, " | "),
);

await browser.close();

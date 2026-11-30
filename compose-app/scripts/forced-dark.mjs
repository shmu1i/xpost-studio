// Screenshots of the app under Chromium's forced dark mode ("Auto Dark Mode for Web Contents", also Brave night mode)
// for every OS scheme x app theme. Usage: BASE_URL=... OUT=dir node scripts/forced-dark.mjs <tag>
import { chromium } from "playwright-core";
import { findChrome, markTestExports, PHONE } from "./app-test.mjs";
const BASE = process.env.BASE_URL; const OUT = process.env.OUT; const tag = process.argv[2];
const b = await chromium.launch({ executablePath: findChrome(), headless: true, args: ["--blink-settings=forceDarkModeEnabled=true", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
for (const scheme of ["dark", "light"]) for (const theme of ["system", "light", "dark"]) {
  const ctx = await b.newContext({ ...PHONE, colorScheme: scheme });
  await markTestExports(ctx);
  const page = await ctx.newPage();
  await page.addInitScript((t) => { localStorage.setItem("xps:prefs:v1", JSON.stringify({ appTheme: t })); }, theme);
  await page.goto(BASE + "/");
  await page.waitForFunction(() => window.__xps && window.__xps.appReadyMs, null, { timeout: 90000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/fd-${tag}-os${scheme}-app${theme}.png` });
  await ctx.close();
}
await b.close();

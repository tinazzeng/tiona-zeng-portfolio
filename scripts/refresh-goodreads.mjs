import { readFile, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright-core";

const profileUrl = "https://www.goodreads.com/user/show/34056305-tz";
const output = new URL("../data/current-reading.json", import.meta.url);
const limit = 8;

export async function readShelf(page) {
  // The initial 2xx response can be a JavaScript verification page.
  const response = await page.goto(profileUrl, { waitUntil: "domcontentloaded" });
  if (!response?.ok()) throw new Error(`Goodreads returned HTTP ${response?.status()}`);

  const shelf = page.locator('a.userShowPageShelfListItem[href*="shelf=currently-reading"]');
  try {
    await shelf.waitFor({ state: "attached", timeout: 20000 });
  } catch (error) {
    if (error.name !== "TimeoutError") throw error;
    const html = await page.content();
    const reason = /verify that you.re not a robot|captcha|awsWafIntegration/i.test(html)
      ? "verification page" : "shelf missing or markup changed";
    throw new Error(`Goodreads ${reason} (initial HTTP ${response.status()}). Keeping saved list.`);
  }

  await page.waitForLoadState("domcontentloaded");
  const label = await shelf.textContent();
  const books = await page.locator("#currentlyReadingReviews .Updates").evaluateAll(
    (cards, max) => cards.slice(0, max).map(card => {
      const title = card.querySelector("a.bookTitle");
      return {
        title: title?.textContent.trim(),
        author: card.querySelector("a.authorName")?.textContent.trim(),
        url: title?.href
      };
    }), limit
  );
  return { label, books };
}

export async function saveShelf({ label, books }, file = output) {
  // Only an explicit zero count can clear the last good list.
  const match = label?.match(/\((\d+(?:,\d{3})*)\)/);
  if (!match) throw new Error("Goodreads shelf count missing. Keeping saved list.");
  const expected = Math.min(Number(match[1].replaceAll(",", "")), limit);
  if (books.length !== expected || books.some(book =>
    !book.title || !book.author || !/^https:\/\/www\.goodreads\.com\/book\/show\/\d+/.test(book.url)
  )) {
    throw new Error(`Incomplete Goodreads shelf (expected ${expected}, found ${books.length} cards). Keeping saved list.`);
  }

  const previous = await readFile(file, "utf8").then(JSON.parse).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (previous?.source === profileUrl && isDeepStrictEqual(previous.books, books)) {
    console.log(`Verified ${books.length} Goodreads book(s). Reading list unchanged.`);
    return;
  }
  const data = { updatedAt: new Date().toISOString(), source: profileUrl, books };
  await writeFile(file, JSON.stringify(data, null, 2) + "\n");
  console.log(`Saved ${books.length} Goodreads book(s).`);
}

if (import.meta.main) {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    const shelf = await readShelf(page);
    await saveShelf(shelf);
  } finally {
    await browser.close();
  }
}

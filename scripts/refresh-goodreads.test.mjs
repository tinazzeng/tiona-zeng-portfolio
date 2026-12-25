import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readShelf, saveShelf } from "./refresh-goodreads.mjs";

const book = { title: "Abundance", author: "Ezra Klein", url: "https://www.goodreads.com/book/show/176444106-abundance" };
const shelf = { label: "currently-reading\u200e\n (1)", books: [book] };

async function savedList(t) {
  const dir = await mkdtemp(join(tmpdir(), "goodreads-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "current-reading.json");
  await saveShelf(shelf, file);
  return file;
}

test("a 2xx verification page never counts as an empty shelf", async () => {
  const page = {
    goto: async () => ({ ok: () => true, status: () => 202 }),
    locator: () => ({ waitFor: async () => { throw new DOMException("timeout", "TimeoutError"); } }),
    content: async () => "<p>We need to verify that you're not a robot.</p>"
  };
  await assert.rejects(readShelf(page), /verification page.*202/);
});

test("the rendered shelf supplies the title, author and book link", async () => {
  const card = {
    querySelector: selector => ({
      "a.bookTitle": { textContent: "  Abundance ", href: book.url },
      "a.authorName": { textContent: "Ezra Klein" }
    })[selector]
  };
  const page = {
    goto: async () => ({ ok: () => true, status: () => 202 }),
    waitForLoadState: async () => {},
    locator: selector => selector === "#currentlyReadingReviews .Updates"
      ? { evaluateAll: (extract, limit) => extract([card], limit) }
      : { waitFor: async () => {}, textContent: async () => shelf.label }
  };
  assert.deepEqual(await readShelf(page), shelf);
});

test("a repeated result leaves the timestamp and file unchanged", async t => {
  const file = await savedList(t);
  const original = await readFile(file, "utf8");
  assert.deepEqual(JSON.parse(original).books, [book]);
  await saveShelf(shelf, file);
  assert.equal(await readFile(file, "utf8"), original);
});

test("missing, partial and invalid data preserve the previous list", async t => {
  const file = await savedList(t);
  const original = await readFile(file, "utf8");
  for (const invalid of [
    { label: null, books: [] },
    { label: "currently-reading (2)", books: [book] },
    { ...shelf, books: [] },
    { ...shelf, books: [{ ...book, author: "" }] },
    { ...shelf, books: [{ ...book, url: "https://example.org/book/show/1" }] }
  ]) {
    await assert.rejects(saveShelf(invalid, file), /Keeping saved list/);
    assert.equal(await readFile(file, "utf8"), original);
  }
});

test("an explicitly empty shelf clears old books", async t => {
  const file = await savedList(t);
  await saveShelf({ label: "currently-reading (0)", books: [] }, file);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")).books, []);
});

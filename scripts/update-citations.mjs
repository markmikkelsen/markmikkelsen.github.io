// Looks up publications whose citations lack a volume and pages (papers published online ahead of
// an issue) in Crossref, and fills in the issue details once they are available.
//
// Usage: node scripts/update-citations.mjs [--summary <file>]
//
// Rewrites assets/publications.json when citations change, and writes a Markdown summary of the
// changes to the --summary file. In GitHub Actions, sets the step output changed=true|false.
// Set CROSSREF_MAILTO to a contact address to use Crossref's faster "polite" pool.
import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const bibliographyPath = path.join(root, "assets/publications.json");
// Crossref asks API clients to identify themselves.
const userAgent =
  "publication-citation-updater/1.0" +
  (process.env.CROSSREF_MAILTO ? ` (mailto:${process.env.CROSSREF_MAILTO})` : "");

// A complete citation: "Journal. YEAR;VOLUME(ISSUE):PAGES", with the issue optional.
const completeCitation = /^.+\. \d{4};\d+(?:\([^)]*\))?:\S+$/;
export const isComplete = (citation) => completeCitation.test(citation);

// The first year in a Crossref date field, if it has one.
const yearOf = (date) => date?.["date-parts"]?.[0]?.[0];

// The citation for a publication from its Crossref record, or null while the record has no
// volume and pages. Keeps the journal abbreviation already used in the citation.
export const citationFromCrossref = (publication, work) => {
  const volume = work.volume?.trim();
  // Use the page range, or the article number for journals without page numbers.
  const pages = (work.page ?? work["article-number"])?.trim().replace(/[–—]/g, "-");
  if (!volume || !pages) return null;
  // Cite the issue's year, which can differ from the year it was published online.
  const year =
    yearOf(work["published-print"]) ??
    yearOf(work["journal-issue"]?.["published-print"]) ??
    yearOf(work["journal-issue"]?.["published-online"]) ??
    yearOf(work.issued);
  if (!Number.isInteger(year)) return null;
  const journal =
    publication.citation.match(/^(.+?)\.\s/)?.[1] ??
    work["short-container-title"]?.[0]?.replaceAll(".", "") ??
    work["container-title"]?.[0];
  if (!journal) return null;
  const issue = work.issue?.trim() ? `(${work.issue.trim()})` : "";
  return { year, citation: `${journal}. ${year};${volume}${issue}:${pages}` };
};

const fetchWork = async (doi) => {
  const url =
    "https://api.crossref.org/works/" + doi.split("/").map(encodeURIComponent).join("/");
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { headers: { "User-Agent": userAgent } });
    if (response.ok) return (await response.json()).message;
    if (response.status === 404) throw new Error("not found in Crossref");
    // Retry rate limits and server errors a few times, waiting longer each time.
    if (attempt < 3 && (response.status === 429 || response.status >= 500)) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
      continue;
    }
    throw new Error(`Crossref returned HTTP ${response.status}`);
  }
};

const main = async () => {
  const summaryIndex = process.argv.indexOf("--summary");
  const summaryPath = summaryIndex > 0 ? process.argv[summaryIndex + 1] : undefined;
  const bibliography = JSON.parse(await readFile(bibliographyPath, "utf8"));
  const pending = bibliography.filter(
    (publication) => publication.type !== "Preprint" && !isComplete(publication.citation),
  );
  const changes = [];
  const failures = [];
  for (const publication of pending) {
    try {
      const update = citationFromCrossref(publication, await fetchWork(publication.doi));
      if (!update) {
        console.log(`${publication.doi}: not yet in an issue`);
        continue;
      }
      changes.push({ publication, before: { ...publication }, ...update });
      Object.assign(publication, update);
      console.log(`${publication.doi}: ${update.citation}`);
    } catch (error) {
      failures.push(`${publication.doi}: ${error.message}`);
      console.warn(`${publication.doi}: ${error.message}`);
    }
  }
  if (changes.length)
    await writeFile(bibliographyPath, JSON.stringify(bibliography, null, 2) + "\n");

  if (summaryPath) {
    const rows = changes.map(({ publication, before, year, citation }) => {
      const yearNote = before.year === year ? "" : ` (year ${before.year} → ${year})`;
      return (
        `| [${publication.title}](https://doi.org/${publication.doi}) | ` +
        `${before.citation} | ${citation}${yearNote} |`
      );
    });
    const lines = [
      "Crossref has issue details for these publications, which were published online " +
        "ahead of an issue. Check each citation before merging.",
      "",
      "| Publication | Before | After |",
      "| --- | --- | --- |",
      ...rows,
    ];
    if (changes.some(({ before, year }) => before.year !== year))
      lines.push(
        "",
        "A changed year moves the publication to that year's section on the " +
          "publications page.",
      );
    if (failures.length)
      lines.push(
        "",
        "These lookups failed and will be retried next time:",
        "",
        ...failures.map((failure) => `- ${failure}`),
      );
    await writeFile(summaryPath, lines.join("\n") + "\n");
  }
  if (process.env.GITHUB_OUTPUT)
    await appendFile(process.env.GITHUB_OUTPUT, `changed=${changes.length > 0}\n`);
  console.log(
    `Checked ${pending.length} incomplete citations: ${changes.length} updated, ` +
      `${failures.length} failed.`,
  );
  // Fail only if Crossref could not be reached at all, so a single bad DOI does not block
  // updates to the others.
  if (pending.length && failures.length === pending.length) process.exitCode = 1;
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();

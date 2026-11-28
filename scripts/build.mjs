import {
  access,
  copyFile,
  cp,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const output = path.join(root, "dist");
const pages = [
  "index.html",
  "research.html",
  "publications.html",
  "software.html",
  "talks.html",
  "people.html",
  "about.html",
  "contact.html",
  "404.html",
];
const rootFiles = ["LICENSE", "LICENSE-CC.txt", "robots.txt"];
// Extra source files whose changes count as changes to a page, for sitemap dates.
const pageSources = { "publications.html": ["assets/publications.json"] };
const siteUrl = "https://markmikkelsen.github.io/";
// Time zone used to show the footer's "Last updated" date.
const siteTimeZone = "America/New_York";
const readPartial = async (name) =>
  (await readFile(path.join(root, "partials", `${name}.html`), "utf8")).trim();
// Partials are expanded in this order, so a partial may include ones listed
// after it (head includes theme-init).
const partials = {
  head: await readPartial("head"),
  "theme-init": await readPartial("theme-init"),
  header: await readPartial("header"),
  footer: await readPartial("footer"),
};
// The footer shows when the site last changed: the latest commit, or the build
// time outside a git checkout.
const lastUpdated = (() => {
  try {
    const seconds = execFileSync("git", ["log", "-1", "--format=%ct"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (/^\d+$/.test(seconds)) return new Date(Number(seconds) * 1000);
  } catch {}
  return new Date();
})();
const lastUpdatedIso = new Intl.DateTimeFormat("en-CA", {
  timeZone: siteTimeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(lastUpdated);
const lastUpdatedText = new Intl.DateTimeFormat("en-US", {
  timeZone: siteTimeZone,
  year: "numeric",
  month: "long",
  day: "numeric",
}).format(lastUpdated);
partials.footer = partials.footer
  .replaceAll("{{lastUpdatedIso}}", lastUpdatedIso)
  .replaceAll("{{lastUpdated}}", lastUpdatedText);
// Canonical, Open Graph, and Twitter card tags, added to every indexable page.
const headSocial = await readPartial("head-social");
// Social preview image for each page; pages not listed use the default.
const defaultSocialImage = {
  src: "assets/brain-spectrum.jpg",
  width: 1024,
  height: 1024,
  alt: "Illustration of a sagittal view of the human brain",
};
const socialImages = {
  "about.html": {
    src: "assets/mark-mikkelsen.jpg",
    width: 640,
    height: 640,
    alt: "Portrait of Mark Mikkelsen",
  },
  "software.html": {
    src: "assets/gannet-logo-2026.png",
    width: 1200,
    height: 362,
    alt: "Gannet logo: open-source software for in vivo MRS",
  },
};
// Problems found while building; reported together at the end.
const missing = [];
const bibliography = JSON.parse(
  await readFile(path.join(root, "assets/publications.json"), "utf8"),
);
const knownRoles = ["First author", "Senior author"];
const textFields = ["title", "authors", "citation", "doi", "type"];
const publicationsByDoi = new Map();
// Entries with missing fields; already reported, so they are not rendered.
const invalidPublications = new Set();
for (const [index, publication] of bibliography.entries()) {
  const label = `publications.json[${index}]`;
  const problemCount = missing.length;
  if (!Number.isInteger(publication.year))
    missing.push(`${label}: year must be an integer`);
  for (const field of textFields)
    if (typeof publication[field] !== "string" || !publication[field].trim())
      missing.push(`${label}: missing ${field}`);
  if (missing.length > problemCount) invalidPublications.add(publication);
  if (publication.role !== undefined && !knownRoles.includes(publication.role))
    missing.push(`${label}: unknown role "${publication.role}"`);
  if (publicationsByDoi.has(publication.doi))
    missing.push(`${label}: duplicate DOI ${publication.doi}`);
  else publicationsByDoi.set(publication.doi, publication);
}
const decodeHtml = (value) =>
  value.replace(
    /&(amp|lt|gt|quot|#39|nbsp);/g,
    (_, entity) =>
      ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " })[
        entity
      ],
  );
// The visible text of an HTML fragment, with whitespace collapsed.
const plainText = (html) =>
  decodeHtml(html.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
// The value of an attribute in a single HTML tag, quoted either way.
const attribute = (tag, name) => {
  const match = tag.match(
    new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"),
  );
  return match ? (match[1] ?? match[2]) : undefined;
};
// Differences between a publication as written on the publications page and
// its entry in publications.json.
const publicationMismatches = (article, publication) => {
  const problems = [];
  const heading = article.match(/<h[34]>([\s\S]*?)<\/h[34]>/)?.[1] ?? "";
  if (plainText(heading) !== publication.title) problems.push("title");
  const [authors = "", citation = ""] = [
    ...article.matchAll(/<p>([\s\S]*?)<\/p>/g),
  ].map(([, text]) => text);
  // My name is bold on the page and capitalized in the JSON.
  const ownName = publication.authors.includes("MIKKELSEN M");
  if (
    plainText(authors) !==
      publication.authors.replace("MIKKELSEN M", "Mikkelsen M") ||
    ownName !== authors.includes("<strong>Mikkelsen M</strong>")
  )
    problems.push("authors");
  if (plainText(citation) !== publication.citation) problems.push("citation");
  if (attribute(article, "data-year") !== String(publication.year))
    problems.push("year");
  const label = attribute(
    article.match(/<a\b[^>]*href="https:\/\/doi\.org\/[^>]*>/)?.[0] ?? "",
    "aria-label",
  );
  if (decodeHtml(label ?? "") !== `DOI for ${publication.title}`)
    problems.push("DOI link label");
  if (
    article.includes('<span class="tag">Preprint</span>') !==
    (publication.type === "Preprint")
  )
    problems.push("Preprint tag");
  return problems;
};
const escapeHtml = (value) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
const publicationRoles = knownRoles.filter((role) =>
  bibliography.some((publication) => publication.role === role),
);
const roleFilters =
  '<div class="filters pub-role-filters" role="group" aria-label="Filter by my author role">' +
  '<button class="filter" data-role="all" aria-pressed="true">All roles</button>' +
  publicationRoles
    .map(
      (role) =>
        `<button class="filter" data-role="${escapeHtml(role)}" aria-pressed="false">${escapeHtml(role)}</button>`,
    )
    .join("") +
  "</div>";
const publicationTypes = [
  ...new Set(bibliography.map((publication) => publication.type)),
].filter((type) => typeof type === "string");
const typeFilters =
  '<div class="filters pub-type-filters" role="group" aria-label="Filter by publication type">' +
  '<button class="filter" data-type="all" aria-pressed="true">All types</button>' +
  publicationTypes
    .map(
      (type) =>
        `<button class="filter" data-type="${escapeHtml(type)}" aria-pressed="false">${escapeHtml(type)}</button>`,
    )
    .join("") +
  "</div>";

await rm(output, { recursive: true, force: true });
await mkdir(path.join(output, "assets"), { recursive: true });
await writeFile(path.join(output, ".nojekyll"), "\n");

for (const file of rootFiles)
  await copyFile(path.join(root, file), path.join(output, file));
// Copy assets, including any subfolders, but not hidden files such as
// .DS_Store.
await cp(path.join(root, "assets"), path.join(output, "assets"), {
  recursive: true,
  filter: (source) => !path.basename(source).startsWith("."),
});
// A page left out of the list above would silently never be published.
for (const file of await readdir(root))
  if (file.endsWith(".html") && !pages.includes(file))
    missing.push(`${file}: not in the build's page list`);

for (const page of pages) {
  const source = await readFile(path.join(root, page), "utf8");
  const currentPage = source.match(/<body\b[^>]*\bdata-page="([^"]+)"/)?.[1];
  if (!currentPage && page !== "404.html")
    missing.push(`${page}: missing data-page on <body>`);
  let html = source;
  for (const [name, partial] of Object.entries(partials)) {
    const marker = `<!-- include:${name} -->`;
    if (html.split(marker).length !== 2) {
      throw new Error(`${page}: expected exactly one shared ${name} marker`);
    }
    let content = partial;
    // The footer omits its link to the page being viewed.
    if (name === "footer" && currentPage) {
      content = content.replace(
        new RegExp(
          `\\s*<a\\b[^>]*\\bdata-nav="${currentPage}"[^>]*>[\\s\\S]*?</a\\s*>`,
          "g",
        ),
        "",
      );
    }
    html = html.replace(marker, () => content);
  }
  if (!/<meta\b[^>]*\bname="robots"[^>]*\bnoindex\b/.test(html)) {
    const url = siteUrl + (page === "index.html" ? "" : page);
    const image = socialImages[page] ?? defaultSocialImage;
    const social = headSocial
      .replaceAll("{{url}}", url)
      .replaceAll("{{image}}", siteUrl + image.src)
      .replaceAll("{{imageWidth}}", String(image.width))
      .replaceAll("{{imageHeight}}", String(image.height))
      .replaceAll("{{imageAlt}}", escapeHtml(image.alt));
    html = html.replace(
      /\n(\s*)<\/head>/,
      (_, indent) => `\n${social}\n${indent}</head>`,
    );
  }
  // GitHub Pages serves 404.html at whatever URL was requested, including
  // nested paths, so its local links must be root-absolute to resolve.
  if (page === "404.html") {
    html = html.replace(
      /\b(href|src)="(?!https?:|mailto:|#|\/)([^"]+)"/g,
      (_, attribute, target) => `${attribute}="/${target}"`,
    );
  }
  if (page === "publications.html") {
    const marker = "<!-- include:publication-types -->";
    if (html.split(marker).length !== 2)
      throw new Error("Expected one publication type filter marker");
    html = html.replace(marker, () => typeFilters);
    const roleMarker = "<!-- include:publication-roles -->";
    if (html.split(roleMarker).length !== 2)
      throw new Error("Expected one publication role filter marker");
    html = html.replace(roleMarker, () => roleFilters);
    // The hand-written year filters must match the year sections.
    const sectionYears = [
      ...html.matchAll(/<section\b[^>]*\bdata-pub-year="(\d+)"/g),
    ].map(([, year]) => year);
    const filterYears = [
      ...html.matchAll(/<button\b[^>]*\bdata-year="(\d+)"/g),
    ].map(([, year]) => year);
    if (sectionYears.join() !== filterYears.join())
      missing.push(
        `${page}: year filters (${filterYears.join(", ")}) do not match ` +
          `year sections (${sectionYears.join(", ")})`,
      );
    // Each year's section may hold only that year's publications.
    for (const [section, year] of html.matchAll(
      /<section\b[^>]*\bdata-pub-year="(\d+)"[\s\S]*?<\/section>/g,
    ))
      for (const [, articleYear] of section.matchAll(
        /<article\b[^>]*\bdata-year="(\d+)"/g,
      ))
        if (articleYear !== year)
          missing.push(
            `${page}: a ${articleYear} publication is in the ${year} section`,
          );
    const listedDois = new Set();
    html = html.replace(
      /<article\b[^>]*class="pub"[^>]*>[\s\S]*?<\/article>/g,
      (article) => {
        const doi = article.match(/href="https:\/\/doi\.org\/([^"#]+)"/)?.[1];
        if (!doi) {
          const title = plainText(
            article.match(/<h[34]>([\s\S]*?)<\/h[34]>/)?.[1] ?? "",
          );
          missing.push(`${page}: no DOI link for "${title}"`);
          return article;
        }
        if (listedDois.has(doi)) missing.push(`${page}: ${doi} is listed twice`);
        listedDois.add(doi);
        const publication = publicationsByDoi.get(doi);
        if (!publication) {
          missing.push(`${page}: ${doi} is not in publications.json`);
          return article;
        }
        if (invalidPublications.has(publication)) return article;
        const mismatches = publicationMismatches(article, publication);
        if (mismatches.length)
          missing.push(
            `${page}: ${doi} differs from publications.json in ` +
              mismatches.join(", "),
          );
        const role = publication.role ? escapeHtml(publication.role) : "";
        let tagged = article.replace(
          "<article ",
          () =>
            `<article data-type="${escapeHtml(publication.type)}"` +
            (role ? ` data-role="${role}" ` : " "),
        );
        // Label papers on which I am first or senior author.
        if (role)
          tagged = tagged.replace(
            /(<h[34]>)/,
            (heading) =>
              `<span class="tag role-tag">${role}</span>\n${heading}`,
          );
        return tagged;
      },
    );
    for (const doi of publicationsByDoi.keys())
      if (!listedDois.has(doi))
        missing.push(`publications.json: ${doi} is not on ${page}`);
  }
  await writeFile(path.join(output, page), html);
}

// The date (YYYY-MM-DD) of the latest commit touching a page's source files, or
// null outside a git checkout. The deploy workflow fetches the full history.
const lastModified = (page) => {
  try {
    const date = execFileSync(
      "git",
      ["log", "-1", "--format=%cs", "--", page, ...(pageSources[page] ?? [])],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
  } catch {
    return null;
  }
};
const indexedPages = [];
for (const page of pages) {
  const html = await readFile(path.join(output, page), "utf8");
  if (/<meta\b[^>]*\bname="robots"[^>]*\bnoindex\b/.test(html)) continue;
  indexedPages.push(page);
}
const sitemapEntries = indexedPages.map((page) => {
  const url = siteUrl + (page === "index.html" ? "" : page);
  const date = lastModified(page);
  return `  <url><loc>${url}</loc>${date ? `<lastmod>${date}</lastmod>` : ""}</url>`;
});
await writeFile(
  path.join(output, "sitemap.xml"),
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    sitemapEntries.join("\n") +
    "\n</urlset>\n",
);

const builtPages = new Map();
for (const page of pages) {
  const html = await readFile(path.join(output, page), "utf8");
  const ids = new Set(
    [...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id),
  );
  builtPages.set(page, { html, ids });
}
for (const [page, { html }] of builtPages) {
  if (!/<title>[^<]+<\/title>/.test(html))
    missing.push(`${page}: missing title`);
  if (
    page !== "404.html" &&
    ![...html.matchAll(/<meta\b[^>]*>/gi)].some(
      ([tag]) =>
        attribute(tag, "name")?.toLowerCase() === "description" &&
        attribute(tag, "content")?.trim(),
    )
  )
    missing.push(`${page}: missing description`);
  // A misspelled include marker or placeholder would otherwise be published.
  for (const [leftover] of html.matchAll(
    /<!--\s*include:[^>]*-->|\{\{\s*[\w.-]+\s*\}\}/g,
  ))
    missing.push(`${page}: unexpanded ${leftover}`);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i)))
    missing.push(`${page}: duplicate id "${id}"`);
  for (const [image] of html.matchAll(/<img\b[^>]*>/gi))
    if (attribute(image, "alt") === undefined)
      missing.push(`${page}: image without alt text: ${image}`);
  if (page !== "404.html" && !/<link rel="canonical" href="https:/.test(html))
    missing.push(`${page}: missing canonical URL`);
  const ogImage = html.match(
    /<meta property="og:image" content="([^"]+)"/,
  )?.[1];
  if (ogImage?.startsWith(siteUrl)) {
    try {
      await access(path.join(output, ogImage.slice(siteUrl.length)));
    } catch {
      missing.push(`${page}: missing social image ${ogImage}`);
    }
  }
  for (const match of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const target = match[1];
    if (/^(?:https?:|mailto:)/.test(target)) continue;
    const [file, fragment] = target.split("#");
    if (file) {
      try {
        await access(path.join(output, file));
      } catch {
        missing.push(`${page}: missing ${target}`);
        continue;
      }
    }
    if (fragment) {
      const targetPage = file ? path.normalize(file).replace(/^\//, "") : page;
      const ids = builtPages.get(targetPage)?.ids;
      if (ids && !ids.has(decodeURIComponent(fragment)))
        missing.push(`${page}: missing anchor ${target}`);
    }
  }
}

if (missing.length) {
  console.error(missing.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Built ${pages.length} pages in ${output}`);
  console.log("Local link, anchor, and metadata checks passed.");
}

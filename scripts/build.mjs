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
const publicationDois = new Set();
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
  if (publicationDois.has(publication.doi))
    missing.push(`${label}: duplicate DOI ${publication.doi}`);
  publicationDois.add(publication.doi);
}
// The value of an attribute in a single HTML tag, quoted either way.
const attribute = (tag, name) => {
  const match = tag.match(
    new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"),
  );
  return match ? (match[1] ?? match[2]) : undefined;
};
const escapeHtml = (value) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
// Entries that failed validation are reported above and left off the page.
const publications = bibliography.filter(
  (publication) => !invalidPublications.has(publication),
);
const publicationRoles = knownRoles.filter((role) =>
  publications.some((publication) => publication.role === role),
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
  ...new Set(publications.map((publication) => publication.type)),
];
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
const publicationYears = [
  ...new Set(publications.map((publication) => publication.year)),
].sort((a, b) => b - a);
const yearFilters =
  '<div class="filters" role="group" aria-label="Filter by year">' +
  '<button class="filter" data-year="all" aria-pressed="true">All</button>' +
  publicationYears
    .map(
      (year) =>
        `<button class="filter" data-year="${year}" aria-pressed="false">${year}</button>`,
    )
    .join("") +
  "</div>";
// Publication types other than this one are labeled with a tag.
const untaggedType = "Original research";
const publicationArticle = (publication) => {
  const { year, role } = publication;
  const type = escapeHtml(publication.type);
  const title = escapeHtml(publication.title);
  // My name is capitalized in the JSON and bold on the page.
  const authors = escapeHtml(publication.authors).replace(
    "MIKKELSEN M",
    "<strong>Mikkelsen M</strong>",
  );
  return [
    `<article class="pub" data-year="${year}" data-type="${type}"` +
      (role ? ` data-role="${escapeHtml(role)}"` : "") +
      ">",
    `  <span class="year">${year}</span>`,
    "  <div>",
    ...(publication.type === untaggedType
      ? []
      : [`    <span class="tag">${type}</span>`]),
    // Label papers on which I am first or senior author.
    ...(role ? [`    <span class="tag role-tag">${escapeHtml(role)}</span>`] : []),
    `    <h4>${title}</h4>`,
    `    <p>${authors}</p>`,
    `    <p><em>${escapeHtml(publication.citation)}</em></p>`,
    "  </div>",
    `  <a href="https://doi.org/${escapeHtml(publication.doi)}" target="_blank"` +
      ` rel="noopener noreferrer" aria-label="DOI for ${title}">DOI ↗</a>`,
    "</article>",
  ];
};
// Publications grouped by year, newest first, in JSON order within a year.
const publicationList = publicationYears.flatMap((year) => [
  `<section class="pub-year" data-pub-year="${year}"` +
    ` aria-labelledby="year-${year}">`,
  `  <h3 class="serif" id="year-${year}">${year}</h3>`,
  '  <div class="pub-list">',
  ...publications
    .filter((publication) => publication.year === year)
    .flatMap((publication) =>
      publicationArticle(publication).map((line) => `    ${line}`),
    ),
  "  </div>",
  "</section>",
]);
// Generated blocks for the publications page, as lines of HTML.
const publicationIncludes = {
  "publication-years": [yearFilters],
  "publication-types": [typeFilters],
  "publication-roles": [roleFilters],
  "publication-list": publicationList,
};
// Replace a page's one <!-- include:name --> line with the given lines,
// indented to match the marker.
const expandInclude = (page, html, name, lines) => {
  const marker = new RegExp(`^([ \\t]*)<!-- include:${name} -->$`, "gm");
  const matches = [...html.matchAll(marker)];
  if (matches.length !== 1)
    throw new Error(`${page}: expected exactly one ${name} marker`);
  const indent = matches[0][1];
  return html.replace(marker, () =>
    lines.map((line) => indent + line).join("\n"),
  );
};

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
  if (page === "publications.html")
    for (const [name, lines] of Object.entries(publicationIncludes))
      html = expandInclude(page, html, name, lines);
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

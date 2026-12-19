import { readFile, writeFile } from 'node:fs/promises';

const USERNAME = 'pranshugupta01';
const MEDIUM_FEED = `https://medium.com/feed/@${USERNAME}`;
const MAX_POSTS = 3;
const MAX_RELEASES = 3;

function decodeXml(str) {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .trim();
}

function escapeMdLinkText(str) {
  return str.replace(/\s+/g, ' ').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
}

function replaceSection(content, marker, body) {
  const start = `<!-- ${marker}:START -->`;
  const end = `<!-- ${marker}:END -->`;
  const startIdx = content.indexOf(start);
  const endIdx = content.indexOf(end);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return content;
  }
  return `${content.slice(0, startIdx + start.length)}\n${body}\n${content.slice(endIdx)}`;
}

async function fetchMediumPosts() {
  const res = await fetch(MEDIUM_FEED, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Medium RSS returned HTTP ${res.status}`);
  const xml = await res.text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, MAX_POSTS);
  const lines = [];
  for (const match of items) {
    const block = match[1];
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
    const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/);
    if (!titleMatch || !linkMatch) continue;
    const title = escapeMdLinkText(decodeXml(titleMatch[1]));
    const url = decodeXml(linkMatch[1]).split('?')[0];
    if (url.startsWith('https://')) {
      lines.push(`- [${title}](${url})`);
    }
  }
  return lines;
}

async function fetchLatestReleases() {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': `${USERNAME}-readme-updater`,
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const reposRes = await fetch(
    `https://api.github.com/users/${USERNAME}/repos?type=owner&sort=pushed&per_page=15`,
    { headers, signal: AbortSignal.timeout(15000) },
  );
  if (!reposRes.ok) throw new Error(`GitHub repos API returned HTTP ${reposRes.status}`);
  const repos = await reposRes.json();

  const releases = [];
  for (const repo of repos) {
    if (repo.fork || repo.archived) continue;
    const relRes = await fetch(
      `https://api.github.com/repos/${USERNAME}/${repo.name}/releases/latest`,
      { headers, signal: AbortSignal.timeout(15000) },
    );
    if (relRes.status === 404) continue;
    if (!relRes.ok) continue;
    const rel = await relRes.json();
    if (rel.draft || rel.prerelease) continue;
    releases.push({
      repo: repo.name,
      tag: rel.tag_name,
      url: rel.html_url,
      publishedAt: rel.published_at || '',
    });
  }

  releases.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  return releases
    .slice(0, MAX_RELEASES)
    .map((r) => {
      const date = r.publishedAt ? ` (${r.publishedAt.slice(0, 10)})` : '';
      return `- [\`${r.repo} ${r.tag}\`](${r.url})${date}`;
    });
}

let readme = await readFile('README.md', 'utf8');
const original = readme;

try {
  const posts = await fetchMediumPosts();
  if (posts.length > 0) {
    readme = replaceSection(readme, 'MEDIUM', posts.join('\n'));
  }
} catch (err) {
  console.warn(`Skipping Medium update: ${err.message}`);
}

try {
  const releases = await fetchLatestReleases();
  if (releases.length > 0) {
    readme = replaceSection(readme, 'RELEASES', releases.join('\n'));
  }
} catch (err) {
  console.warn(`Skipping Releases update: ${err.message}`);
}

if (readme !== original) {
  await writeFile('README.md', readme, 'utf8');
  console.log('README.md updated.');
} else {
  console.log('README.md already up to date.');
}

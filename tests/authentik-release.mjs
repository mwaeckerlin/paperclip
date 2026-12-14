// Prints the version of the newest release of Authentik, such as 2026.11.2.
//
// The image of Authentik carries a tag per release and no tag latest, so the
// end-to-end tests take the newest release from GitHub and build the test image
// of Authentik from it. Where the environment holds GITHUB_TOKEN, as in CI, the
// request carries it, and GitHub's limit for requests without a token does not
// apply.
//
// Usage: node tests/authentik-release.mjs

const RELEASES = "https://api.github.com/repos/goauthentik/authentik/releases/latest";

const headers = { Accept: "application/vnd.github+json", "User-Agent": "paperclip-e2e" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

let tag;
try {
  const response = await fetch(RELEASES, { headers, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
  tag = (await response.json()).tag_name;
} catch (error) {
  console.error(`GitHub does not name the newest release of Authentik at ${RELEASES}: ${error.message}`);
  process.exit(1);
}
// The releases are tagged version/<version>.
const version = String(tag).split("/").pop();
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`the newest release of Authentik carries the tag ${tag}, which names no version`);
  process.exit(1);
}
console.log(version);

import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import { nativeBasename } from "../platform/native-path";

const markdown = new MarkdownIt("commonmark", {
  html: false,
  linkify: true,
}).enable(["table", "strikethrough", "linkify"]);

type MarkdownRenderOptions = {
  decorateGithubLinks?: boolean;
};

type MarkdownEnvironment = MarkdownRenderOptions;

const githubIssueOrPull = /^https?:\/\/github\.com\/[^/?#]+\/[^/?#]+\/(?:issues|pull)\/\d+\/?(?:[?#].*)?$/i;

markdown.renderer.rules.link_open = (tokens, index, options, env: MarkdownEnvironment, self) => {
  const token = tokens[index];
  const href = token.attrGet("href") ?? "";
  if (env.decorateGithubLinks && githubIssueOrPull.test(href)) {
    token.attrJoin("class", "markdown-github-link");
  }
  return self.renderToken(tokens, index, options);
};

markdown.renderer.rules.image = (tokens, index) => {
  const token = tokens[index];
  const src = token.attrGet("src") ?? "";
  const alt = token.content.trim() || imageName(src);
  const href = markdown.utils.escapeHtml(src);
  const label = markdown.utils.escapeHtml(alt);
  return `<a class="markdown-image-link" href="${href}">${label}</a>`;
};

function imageName(src: string): string {
  try {
    const path = new URL(src).pathname;
    return path.split("/").filter(Boolean).at(-1) || "image";
  } catch {
    const withoutQuery = src.split(/[?#]/, 1)[0] ?? src;
    return nativeBasename(withoutQuery) || "image";
  }
}

export function renderMarkdown(source: string, options: MarkdownRenderOptions = {}): string {
  return DOMPurify.sanitize(`<div>${markdown.render(source, options)}</div>`, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "script"],
  });
}

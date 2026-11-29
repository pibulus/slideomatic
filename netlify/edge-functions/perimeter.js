// Unified Fleet Bot & Scanner Policy (Arachne + Cryptkeeper) — Netlify Edge
const EXEMPT_PATH_RE = /^\/(?:robots\.txt|sitemap\.xml|\.well-known(?:\/.*)?)$/i;

const EXPLOIT_PATH_RE =
  /^\/(?:wp-admin|wp-login|wp-content|wp-includes|xmlrpc\.php|wp-json|wordpress|phpmyadmin|pma|adminer|cgi-bin|boaform|vendor\/phpunit|actuator|solr|telescope|elfinder|fckeditor|netlify\/|netlify\.toml$|\.netlifyignore$|package(?:-lock)?\.json$|sovereign-passport-2026\.json$|scripts\/|tests\/|docs\/|\.(?:env|git|svn|hg|aws|ssh|htaccess|htpasswd|ds_store))|\.(?:php|phtml|asp|aspx|jsp|jspx|cgi|sql|bak|old|orig|swp|md)$/i;

const GOLD_BOT_RE =
  /googlebot|google-inspectiontool|storebot-google|bingbot|msnbot|applebot(?!-extended)|duckduckbot|kagi|teclis|marginalia|qwant|mojeek|seznam|naver|yeti|brave|yandexbot|facebookexternalhit|facebot|meta-externalfetcher|twitterbot|discordbot|slackbot|telegrambot|whatsapp|linkedinbot|pinterest|redditbot|bluesky|cardyb|mastodon|pleroma|misskey|signal|embedly|iframely|oembed|skypeuripreview|snapchat|bingpreview|vkshare|oai-searchbot|chatgpt-user|perplexitybot|perplexity-user|claude-searchbot|claude-user|duckassistbot|mistralai-user|indexnow|chrome-lighthouse|pagespeed|playwright|curl/i;

const BAD_BOT_RE =
  /gptbot|claudebot|anthropic-ai|claude-web|ccbot|bytespider|google-extended|applebot-extended|meta-externalagent|facebookbot|amazonbot|amzn-searchbot|diffbot|omgili|cohere-ai|cohere-training-data-crawler|mistralai-training|youbot|ai2bot|imagesiftbot|webzio|timpibot|kangaroo bot|pangubot|img2dataset|kimibot|awariobot|awariosmartbot|awariorssbot|velenpublicwebcrawler|turnitinbot|magpie-crawler|ahrefsbot|ahrefssiteaudit|semrushbot|mj12bot|dotbot|blexbot|dataforseobot|serpstatbot|barkrowler|seekportbot|zoominfobot|mauibot|megaindex|petalbot|baiduspider|sogou|yisouspider|rogerbot|seobilitybot|httrack|webcopier|sitesnagger|teleport|webzip|webstripper|scrapy|zgrab|masscan|nuclei|nikto|sqlmap|wpscan|dirbuster|gobuster|feroxbuster|ffuf|acunetix|nessus|openvas|nmap|censys|shodan|l9explore|l9tcpid/i;

const BLOCK_HEADERS = {
  "content-type": "text/plain; charset=utf-8",
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
};

export default (request, context) => {
  const { pathname } = new URL(request.url);

  if (EXPLOIT_PATH_RE.test(pathname)) {
    return new Response("Not Found\n", { status: 404, headers: BLOCK_HEADERS });
  }

  if (EXEMPT_PATH_RE.test(pathname)) {
    return context.next();
  }

  const ua = request.headers.get("user-agent") || "";
  if (ua && !GOLD_BOT_RE.test(ua) && BAD_BOT_RE.test(ua)) {
    return new Response("Forbidden\n", { status: 403, headers: BLOCK_HEADERS });
  }

  return context.next();
};

export const config = {
  path: "/*",
  excludedPath: [
    "/robots.txt",
    "/sitemap.xml",
    "/.well-known/*",
    "/.netlify/functions/*",
    "/*.png",
    "/*.jpg",
    "/*.jpeg",
    "/*.webp",
    "/*.svg",
    "/*.ico",
    "/*.css",
    "/*.js",
    "/*.woff2",
  ],
};
